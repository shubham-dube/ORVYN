import { Inject, Injectable } from '@nestjs/common';
import {
  type AccountHint,
  AccountFields,
  type ClaimRequest,
  type ClaimResult,
  type JoinPreview,
  type JoinRecord,
  type JoinRequest,
  type JoinResult,
  MONEY_ACCOUNT,
  MONEY_TRANSACTION,
  TransactionFields,
} from '@orvyn/contracts';
import {
  type AccountLike,
  hintKey,
  hintOf,
  identitiesFromJoin,
  identityFromHint,
  matchPayment,
  mergeSighting,
  resolveAccount,
  withIdentity,
} from '@orvyn/money';
import { and, desc, eq, gte, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { DB, type Db } from '../../db/db.module';
import { badRequest, notFound } from '../../common/errors';
import { type AuthContext } from '../auth/auth.decorators';
import { SyncService } from '../sync/sync.service';
import { type JoinBefore, moneyAccounts, moneyJoins, moneyTransactions } from './money.schema';
import { mergeTargetOf, sightingOf, type TxRow } from './sightings';

type AccountRow = typeof moneyAccounts.$inferSelect;
const UNDO_DAYS = 30;

/** A row as the sync engine carries it: the contract's fields, dates as ISO strings. */
function fieldsOf(keys: string[], row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    keys.map((k) => [k, row[k] instanceof Date ? (row[k] as Date).toISOString() : row[k]]),
  );
}
const ACCOUNT_KEYS = Object.keys(AccountFields.shape);
const TX_KEYS = Object.keys(TransactionFields.shape);
const likeOf = (a: AccountRow): AccountLike => ({ ...a, identities: a.identities ?? [] });

/**
 * Which account a payment belongs to, and putting right what capture split (spec 0034 §2, ADR-0023). Every query is
 * owner-scoped; every write goes through the sync engine, so phones and the web see it at once.
 */
@Injectable()
export class AccountsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly sync: SyncService,
  ) {}

  private accounts(ownerId: string): Promise<AccountRow[]> {
    return this.db
      .select()
      .from(moneyAccounts)
      .where(and(eq(moneyAccounts.ownerId, ownerId), isNull(moneyAccounts.deletedAt)));
  }

  /**
   * The account a captured payment goes to, learning digits where the rules say so; null = none chosen (the payment
   * keeps its hint and is asked about). Never makes an account.
   */
  async resolve(auth: AuthContext, hint: AccountHint): Promise<string | null> {
    const accounts = await this.accounts(auth.userId);
    const r = resolveAccount(hint, accounts.map(likeOf));
    if (r.to !== 'account') return null;
    if (r.learn) {
      const a = accounts.find((x) => x.id === r.id)!;
      await this.sync.pushAsServer(auth, [
        {
          entity: MONEY_ACCOUNT,
          entityId: a.id,
          op: 'upsert',
          fields: { identities: withIdentity(a.identities, r.learn) },
        },
      ]);
    }
    return r.id;
  }

  /** "Which account?" answered: the account (or a new one) learns the hint and takes every payment waiting on it. */
  async claim(auth: AuthContext, req: ClaimRequest): Promise<ClaimResult> {
    const ownerId = auth.userId;
    const key = hintKey(req.hint);
    if (!key) throw badRequest('no_hint', 'There is nothing to go on.');
    const learn = identityFromHint(req.hint);
    let accountId = req.accountId;
    if (accountId) {
      const [a] = await this.db
        .select()
        .from(moneyAccounts)
        .where(
          and(
            eq(moneyAccounts.id, accountId),
            eq(moneyAccounts.ownerId, ownerId),
            isNull(moneyAccounts.deletedAt),
          ),
        );
      if (!a) throw notFound();
      const identities = withIdentity(a.identities, learn);
      if (identities.length !== (a.identities ?? []).length)
        await this.sync.pushAsServer(auth, [
          { entity: MONEY_ACCOUNT, entityId: a.id, op: 'upsert', fields: { identities } },
        ]);
    } else {
      const h = hintOf(req.hint);
      accountId = crypto.randomUUID();
      await this.sync.pushAsServer(auth, [
        {
          entity: MONEY_ACCOUNT,
          entityId: accountId,
          op: 'upsert',
          fields: {
            name: req.create!.name,
            kind: req.create!.kind,
            institution: h.bank,
            last4: h.last4,
            identities: h.app ? [{ t: 'app', v: h.app, by: 'answer' }] : [],
          },
        },
      ]);
    }
    const waiting = await this.db
      .select({ id: moneyTransactions.id, hint: moneyTransactions.accountHint })
      .from(moneyTransactions)
      .where(
        and(
          eq(moneyTransactions.ownerId, ownerId),
          isNull(moneyTransactions.deletedAt),
          isNull(moneyTransactions.accountId),
          isNotNull(moneyTransactions.accountHint),
        ),
      );
    const moving = waiting.filter((t) => hintKey(t.hint) === key);
    if (moving.length)
      await this.sync.pushAsServer(
        auth,
        moving.map((t) => ({
          entity: MONEY_TRANSACTION,
          entityId: t.id,
          op: 'upsert' as const,
          fields: { accountId, accountHint: null },
        })),
      );
    return { accountId, moved: moving.length };
  }

  /** What a join would do: the payments moving, and the ones that were one payment counted twice. */
  async preview(ownerId: string, req: JoinRequest): Promise<JoinPreview> {
    const plan = await this.plan(ownerId, req);
    return { moving: plan.moves.length, doubles: plan.doubles.length, doublesMinor: plan.doublesMinor };
  }

  private async plan(ownerId: string, req: JoinRequest) {
    const ids = [req.keep, ...req.others];
    const accounts = await this.db
      .select()
      .from(moneyAccounts)
      .where(
        and(
          eq(moneyAccounts.ownerId, ownerId),
          isNull(moneyAccounts.deletedAt),
          inArray(moneyAccounts.id, ids),
        ),
      );
    const keep = accounts.find((a) => a.id === req.keep);
    const others = accounts.filter((a) => req.others.includes(a.id));
    if (!keep || others.length !== req.others.length) throw notFound();
    const txs = await this.db
      .select()
      .from(moneyTransactions)
      .where(
        and(
          eq(moneyTransactions.ownerId, ownerId),
          isNull(moneyTransactions.deletedAt),
          or(inArray(moneyTransactions.accountId, ids), inArray(moneyTransactions.toAccountId, req.others)),
        ),
      );
    const inOthers = (t: TxRow) => !!t.accountId && req.others.includes(t.accountId);
    // the account's digits are left out: the doubles are exactly the ones whose digits were read differently
    const kept = txs.filter((t) => t.accountId === keep.id).map((t) => sightingOf(t, null));
    const byId = new Map(txs.map((t) => [t.id, t]));
    const doubles: { drop: TxRow; into: TxRow }[] = [];
    const moves: TxRow[] = [];
    for (const t of txs.filter(inOthers).sort((a, b) => +a.occurredAt - +b.occurredAt)) {
      const hit = matchPayment(sightingOf(t, null), kept);
      if (hit) {
        doubles.push({ drop: t, into: byId.get(hit.id)! });
        kept.splice(
          kept.findIndex((k) => k.id === hit.id),
          1,
        );
      } else {
        moves.push(t);
        kept.push(sightingOf(t, null));
      }
    }
    const pointing = txs.filter((t) => t.toAccountId && req.others.includes(t.toAccountId));
    return {
      keep,
      others,
      moves,
      doubles,
      pointing,
      doublesMinor: doubles.reduce((s, d) => s + d.drop.amountMinor, 0),
    };
  }

  /** Joins accounts into one: payments move, doubles become one, numbers are kept, the others go. Undoable 30 days. */
  async join(auth: AuthContext, req: JoinRequest): Promise<JoinResult> {
    const ownerId = auth.userId;
    const p = await this.plan(ownerId, req);
    const touched = new Map<string, TxRow>();
    for (const t of [...p.moves, ...p.pointing, ...p.doubles.flatMap((d) => [d.drop, d.into])])
      touched.set(t.id, t);
    const before: JoinBefore = {
      accounts: [p.keep, ...p.others].map((a) => ({ id: a.id, fields: fieldsOf(ACCOUNT_KEYS, a) })),
      payments: [...touched.values()].map((t) => ({ id: t.id, fields: fieldsOf(TX_KEYS, t) })),
      removed: p.doubles.map((d) => d.drop.id),
    };
    const [rec] = await this.db
      .insert(moneyJoins)
      .values({
        ownerId,
        keepId: p.keep.id,
        names: p.others.map((a) => a.name),
        moving: p.moves.length,
        doubles: p.doubles.length,
        before,
      })
      .returning();
    const keep = p.keep.id;
    await this.sync.pushAsServer(auth, [
      {
        entity: MONEY_ACCOUNT,
        entityId: keep,
        op: 'upsert',
        fields: { identities: identitiesFromJoin(likeOf(p.keep), p.others.map(likeOf)) },
      },
      // the double goes first: its reference and key may move to the row it joins
      ...p.doubles.map((d) => ({
        entity: MONEY_TRANSACTION,
        entityId: d.drop.id,
        op: 'delete' as const,
        fields: {},
      })),
      ...p.doubles.map((d) => ({
        entity: MONEY_TRANSACTION,
        entityId: d.into.id,
        op: 'upsert' as const,
        fields: { ...mergeSighting(mergeTargetOf(d.into), { ...mergeTargetOf(d.drop), accountId: keep }) },
      })),
      ...p.moves.map((t) => ({
        entity: MONEY_TRANSACTION,
        entityId: t.id,
        op: 'upsert' as const,
        fields: { accountId: keep, accountHint: null },
      })),
      ...p.pointing
        .filter((t) => !before.removed.includes(t.id))
        .map((t) => ({
          entity: MONEY_TRANSACTION,
          entityId: t.id,
          op: 'upsert' as const,
          fields: { toAccountId: keep },
        })),
      ...p.others.map((a) => ({ entity: MONEY_ACCOUNT, entityId: a.id, op: 'delete' as const, fields: {} })),
    ]);
    return {
      id: rec!.id,
      moving: p.moves.length,
      doubles: p.doubles.length,
      doublesMinor: p.doublesMinor,
      undoUntil: new Date(rec!.createdAt.getTime() + UNDO_DAYS * 86_400_000).toISOString(),
    };
  }

  /** Puts a join back: the accounts as they were, payments where they were, the removed doubles again. */
  async undo(auth: AuthContext, id: string): Promise<void> {
    const ownerId = auth.userId;
    const [rec] = await this.db
      .select()
      .from(moneyJoins)
      .where(and(eq(moneyJoins.id, id), eq(moneyJoins.ownerId, ownerId)));
    if (!rec) throw notFound();
    if (rec.undoneAt) return;
    if (Date.now() - rec.createdAt.getTime() > UNDO_DAYS * 86_400_000)
      throw badRequest('too_late', 'A join can be undone for 30 days.');
    const removed = new Set(rec.before.removed);
    // rows that stayed are put back before the removed ones return, so their keys are free again
    const order = [
      ...rec.before.payments.filter((x) => !removed.has(x.id)),
      ...rec.before.payments.filter((x) => removed.has(x.id)),
    ];
    await this.sync.pushAsServer(auth, [
      ...rec.before.accounts.map((a) => ({
        entity: MONEY_ACCOUNT,
        entityId: a.id,
        op: 'upsert' as const,
        fields: a.fields,
      })),
      ...order.map((t) => ({
        entity: MONEY_TRANSACTION,
        entityId: t.id,
        op: 'upsert' as const,
        fields: t.fields,
      })),
    ]);
    await this.db.update(moneyJoins).set({ undoneAt: new Date() }).where(eq(moneyJoins.id, rec.id));
  }

  /** Joins of the last 30 days, newest first, for Undo. */
  async joins(ownerId: string): Promise<JoinRecord[]> {
    const rows = await this.db
      .select()
      .from(moneyJoins)
      .where(
        and(
          eq(moneyJoins.ownerId, ownerId),
          gte(moneyJoins.createdAt, new Date(Date.now() - UNDO_DAYS * 86_400_000)),
        ),
      )
      .orderBy(desc(moneyJoins.createdAt));
    return rows.map((r) => ({
      id: r.id,
      keep: r.keepId,
      names: r.names,
      moving: r.moving,
      doubles: r.doubles,
      at: r.createdAt.toISOString(),
      undoUntil: new Date(r.createdAt.getTime() + UNDO_DAYS * 86_400_000).toISOString(),
      undone: !!r.undoneAt,
    }));
  }
}
