import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  type CardsView,
  type CashArrivedRequest,
  type CashGroupRequest,
  MONEY_ACCOUNT,
  MONEY_GROUP,
  MONEY_TRANSACTION,
} from '@orvyn/contracts';
import {
  arrivalFor,
  type CardTx,
  type CashGroupView,
  cashSuggestions,
  type CostItem,
  costKindOf,
  costOfDebt,
  type DueCard,
  duesPlan,
  lateCash,
  payeeKey,
  standing,
} from '@orvyn/money';
import { and, eq, gt, inArray, isNull } from 'drizzle-orm';
import { DB, type Db } from '../../db/db.module';
import { badRequest } from '../../common/errors';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.decorators';
import { SERVER_DEVICE, SyncService } from '../sync/sync.service';
import { DaysService } from './days.service';
import { moneyAccounts, moneyDays, moneyGroups, moneyTransactions } from './money.schema';
import { StandingService } from './standing.service';

const DAY = 86_400_000;
/** how far back suggestions and the cost of debt look */
const LOOK_DAYS = 400;
/** the usual cost when a card has none set: 2 % */
const DEFAULT_CASH_BP = 200;

const idOf = (key: string) => {
  const h = createHash('sha256').update(key).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const mineKinds = new Set(['bank', 'wallet', 'upi', 'cash']);

type Group = typeof moneyGroups.$inferSelect;

/**
 * Cards (spec 0034 §4, §5): cash taken from a card (suggested, said yes to, arrived, undone), what debt costs, and the
 * next 30 days of dues with the cheapest cover. ORVYN records money and plans; it never moves it. Owner-scoped.
 */
@Injectable()
export class CardsService {
  private readonly log = new Logger(CardsService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly sync: SyncService,
    private readonly standing: StandingService,
    private readonly days: DaysService,
    private readonly access: AccessService,
  ) {}

  // ------------------------------------------------------------------ reading

  private async accounts(ownerId: string) {
    return this.db
      .select()
      .from(moneyAccounts)
      .where(and(eq(moneyAccounts.ownerId, ownerId), isNull(moneyAccounts.deletedAt)));
  }

  private async groups(ownerId: string) {
    return this.db
      .select()
      .from(moneyGroups)
      .where(and(eq(moneyGroups.ownerId, ownerId), isNull(moneyGroups.deletedAt)));
  }

  private async recent(ownerId: string, since: Date): Promise<CardTx[]> {
    const rows = await this.db
      .select({
        id: moneyTransactions.id,
        amountMinor: moneyTransactions.amountMinor,
        direction: moneyTransactions.direction,
        occurredAt: moneyTransactions.occurredAt,
        accountId: moneyTransactions.accountId,
        merchant: moneyTransactions.merchant,
        groupId: moneyTransactions.groupId,
        toAccountId: moneyTransactions.toAccountId,
      })
      .from(moneyTransactions)
      .where(
        and(
          eq(moneyTransactions.ownerId, ownerId),
          isNull(moneyTransactions.deletedAt),
          gt(moneyTransactions.occurredAt, since),
        ),
      );
    return rows.map((r) => ({ ...r, occurredAt: r.occurredAt.toISOString() }));
  }

  private view(g: Group): CashGroupView {
    return {
      id: g.id,
      chargeIds: g.chargeIds,
      arrivalIds: g.arrivalIds,
      chargedAt: g.chargedAt.toISOString(),
      expectedMinor: g.expectedMinor,
      state: g.state,
      payee: g.payee,
    };
  }

  /** Everything the Cards screen shows. `loanRateBp`: the loan to compare the cost of debt with. */
  async cards(ownerId: string, loanRateBp: number | null = null): Promise<CardsView> {
    const c = await this.days.clockOf(ownerId);
    const [accounts, groups, txs] = await Promise.all([
      this.accounts(ownerId),
      this.groups(ownerId),
      this.recent(ownerId, new Date(c.now.getTime() - LOOK_DAYS * DAY)),
    ]);
    const live = accounts.filter((a) => !a.archived);
    const cards = live.filter((a) => a.kind === 'card');
    const cardIds = cards.filter((a) => !a.holder).map((a) => a.id);
    const mineIds = live.filter((a) => mineKinds.has(a.kind)).map((a) => a.id);
    const views = groups.map((g) => this.view(g));
    const byId = new Map(txs.map((t) => [t.id, t]));

    // suggestions: only charges of the last 30 days are worth asking about
    const recentFrom = new Date(c.now.getTime() - 30 * DAY).toISOString();
    const suggestions = cashSuggestions({
      txs,
      cardIds,
      mineIds,
      groups: views,
      always: cards.flatMap((a) => a.cashPayees),
    })
      .filter((s) => byId.get(s.chargeId)!.occurredAt >= recentFrom && !s.auto)
      .map((s) => {
        const charge = byId.get(s.chargeId)!;
        const arrival = s.arrivalId ? byId.get(s.arrivalId) : undefined;
        return {
          chargeId: s.chargeId,
          arrivalId: s.arrivalId,
          chargeMinor: s.chargeMinor,
          expectedMinor: s.expectedMinor,
          costMinor: s.costMinor,
          payee: s.payee,
          reason: s.reason,
          cardId: charge.accountId!,
          toAccountId: arrival?.accountId ?? null,
          day: c.dayOf(charge.occurredAt),
        };
      });

    const late = new Set(lateCash(views, c.now.toISOString()).map((g) => g.id));
    const sum = (ids: string[]) => ids.reduce((s, id) => s + (byId.get(id)?.amountMinor ?? 0), 0);
    const shown = groups
      .filter((g) => g.state !== 'cancelled')
      .sort((a, b) => b.chargedAt.getTime() - a.chargedAt.getTime())
      .map((g) => {
        const chargeMinor = sum(g.chargeIds);
        const arrivedMinor = sum(g.arrivalIds);
        const target = g.state === 'arrived' ? arrivedMinor : g.expectedMinor;
        const candidate = g.state === 'on_the_way' ? arrivalFor(this.view(g), txs, mineIds) : null;
        return {
          id: g.id,
          kind: 'cash' as const,
          state: g.state as 'on_the_way' | 'arrived' | 'cancelled',
          chargeIds: g.chargeIds,
          arrivalIds: g.arrivalIds,
          toAccountId: g.toAccountId,
          expectedMinor: g.expectedMinor,
          payee: g.payee,
          chargedAt: g.chargedAt.toISOString(),
          auto: g.auto,
          chargeMinor,
          arrivedMinor,
          costMinor: chargeMinor - target,
          late: late.has(g.id),
          arrivalId: candidate?.id ?? null,
        };
      });

    // dues: what the last statement asked for (the card's figure at the end of its statement day), less what was paid
    const input = await this.standing.inputs(ownerId);
    const now = standing({ ...input, asOf: c.now.toISOString(), day: c.today });
    const dueCards: DueCard[] = [];
    for (const a of cards) {
      const st = now.accounts.find((x) => x.id === a.id);
      let billed: number | null = null;
      let paidFrom = c.now.getTime() - 31 * DAY;
      if (a.statementDay) {
        const last = lastDay(c.today, a.statementDay);
        const at = c.endOf(last);
        const then = standing({ ...input, asOf: at.toISOString(), day: last });
        billed = then.accounts.find((x) => x.id === a.id)?.nowMinor ?? null;
        paidFrom = at.getTime();
      }
      const paid = txs
        .filter(
          (t) =>
            Date.parse(t.occurredAt) > paidFrom &&
            ((t.accountId === a.id && t.direction === 'credit') ||
              (t.toAccountId === a.id && t.direction !== 'credit')),
        )
        .reduce((s, t) => s + t.amountMinor, 0);
      dueCards.push({
        id: a.id,
        name: a.name,
        dueDay: a.dueDay,
        billedMinor: billed === null ? null : Math.max(0, billed),
        usedMinor: st?.nowMinor ?? null,
        paidMinor: paid,
        freeMinor: st?.freeMinor ?? null,
        cashChargeBp: a.cashChargeBp,
        borrowed: a.holder,
      });
    }
    const dues = duesPlan({ cards: dueCards, myMoneyMinor: now.myMoneyMinor, today: c.today });

    // cost of debt: each cash group's cost on its day, and every cost line on a card
    const items: CostItem[] = [];
    for (const g of shown) items.push({ day: c.dayOf(g.chargedAt), amountMinor: g.costMinor, kind: 'cash' });
    const cardSet = new Set(cards.map((a) => a.id));
    for (const t of txs) {
      if (!t.accountId || !cardSet.has(t.accountId) || t.direction === 'credit' || t.groupId) continue;
      const kind = costKindOf(t.merchant ?? '');
      if (kind) items.push({ day: c.dayOf(t.occurredAt), amountMinor: t.amountMinor, kind });
    }
    const dayRows = await this.db
      .select({ day: moneyDays.day, corrected: moneyDays.corrected })
      .from(moneyDays)
      .where(and(eq(moneyDays.ownerId, ownerId), isNull(moneyDays.deletedAt)));
    const onCardsByDay: Record<string, number> = {};
    for (const r of dayRows) {
      const v = (r.corrected as { onCardsMinor?: number }).onCardsMinor;
      if (typeof v === 'number') onCardsByDay[r.day] = v;
    }
    const costs = costOfDebt({ items, onCardsByDay, loanRateBp });
    return { suggestions, groups: shown, dues, costs };
  }

  // ------------------------------------------------------------------ saying yes, no, arrived, undo

  private async owned(ownerId: string, ids: string[]) {
    if (!ids.length) return [];
    return this.db
      .select()
      .from(moneyTransactions)
      .where(
        and(
          eq(moneyTransactions.ownerId, ownerId),
          isNull(moneyTransactions.deletedAt),
          inArray(moneyTransactions.id, ids),
        ),
      );
  }

  private async group(ownerId: string, id: string): Promise<Group> {
    const [g] = await this.db
      .select()
      .from(moneyGroups)
      .where(and(eq(moneyGroups.id, id), eq(moneyGroups.ownerId, ownerId), isNull(moneyGroups.deletedAt)));
    if (!g) throw badRequest('not_found', 'That cash from a card is gone.');
    return g;
  }

  /** "Yes, this was cash from the card": the charge and the arrival (or what should arrive) become one group. */
  async makeCash(
    auth: AuthContext,
    req: CashGroupRequest,
    auto = false,
  ): Promise<{ id: string; costMinor: number }> {
    const accounts = await this.accounts(auth.userId);
    const kindOf = new Map(accounts.map((a) => [a.id, a]));
    const charges = await this.owned(auth.userId, req.chargeIds);
    const arrivals = await this.owned(auth.userId, req.arrivalIds);
    if (charges.length !== req.chargeIds.length || arrivals.length !== req.arrivalIds.length)
      throw badRequest('not_found', 'A payment in it is gone.');
    for (const t of charges)
      if (t.direction === 'credit' || kindOf.get(t.accountId ?? '')?.kind !== 'card')
        throw badRequest('not_a_charge', 'Cash from a card starts with a charge on a card.');
    for (const t of arrivals)
      if (t.direction !== 'credit' || !mineKinds.has(kindOf.get(t.accountId ?? '')?.kind ?? ''))
        throw badRequest('not_an_arrival', 'The money arrives as a credit in one of your accounts.');
    if ([...charges, ...arrivals].some((t) => t.groupId))
      throw badRequest('already_grouped', 'One of these payments is already cash from a card.');
    const chargeMinor = charges.reduce((s, t) => s + t.amountMinor, 0);
    const first = charges.reduce((a, b) => (a.occurredAt <= b.occurredAt ? a : b));
    const card = kindOf.get(first.accountId!)!;
    const arrived = arrivals.reduce((s, t) => s + t.amountMinor, 0);
    const expected = arrivals.length
      ? arrived
      : (req.expectedMinor ??
        chargeMinor - Math.round((chargeMinor * (card.cashChargeBp ?? DEFAULT_CASH_BP)) / 10_000));
    if (expected > chargeMinor)
      throw badRequest('more_than_charged', 'More can’t arrive than the card was charged.');
    const id = auto ? idOf(`${auth.userId}|cash|${first.id}`) : randomUUID();
    const toAccountId = req.toAccountId ?? arrivals[0]?.accountId ?? null;
    const changes = [
      {
        entity: MONEY_GROUP,
        entityId: id,
        op: 'upsert' as const,
        fields: {
          kind: 'cash',
          state: arrivals.length ? 'arrived' : 'on_the_way',
          chargeIds: req.chargeIds,
          arrivalIds: req.arrivalIds,
          toAccountId,
          expectedMinor: expected,
          payee: first.merchant,
          chargedAt: first.occurredAt.toISOString(),
          auto,
        },
      },
      ...[...charges, ...arrivals].map((t) => ({
        entity: MONEY_TRANSACTION,
        entityId: t.id,
        op: 'upsert' as const,
        // neither spending nor income: only the difference is a cost (spec 0034 §5)
        fields: { groupId: id, counted: false },
      })),
    ];
    if (
      req.always &&
      first.merchant &&
      !card.cashPayees.some((p) => payeeKey(p) === payeeKey(first.merchant))
    )
      changes.push({
        entity: MONEY_ACCOUNT,
        entityId: card.id,
        op: 'upsert' as const,
        fields: { cashPayees: [...card.cashPayees, first.merchant].slice(-20) } as never,
      });
    await this.sync.pushAsServer(auth, changes);
    await this.correct(auth.userId, first.occurredAt);
    this.log.log(`cash group ${id}: ${charges.length} charge(s), ${arrivals.length} arrival(s)`);
    return { id, costMinor: chargeMinor - expected };
  }

  /** "No, it wasn't": the suggestion stops, nothing else changes. */
  async notCash(auth: AuthContext, chargeId: string): Promise<void> {
    const [t] = await this.owned(auth.userId, [chargeId]);
    if (!t) throw badRequest('not_found', 'That payment is gone.');
    await this.sync.pushAsServer(auth, [
      {
        entity: MONEY_GROUP,
        entityId: idOf(`${auth.userId}|no|${chargeId}`),
        op: 'upsert',
        fields: {
          kind: 'cash',
          state: 'cancelled',
          chargeIds: [chargeId],
          arrivalIds: [],
          expectedMinor: 0,
          payee: t.merchant,
          chargedAt: t.occurredAt.toISOString(),
        },
      },
    ]);
  }

  /** The money arrived: in one part or more. */
  async arrived(auth: AuthContext, groupId: string, req: CashArrivedRequest): Promise<void> {
    const g = await this.group(auth.userId, groupId);
    const accounts = await this.accounts(auth.userId);
    const arrivals = await this.owned(auth.userId, req.arrivalIds);
    if (arrivals.length !== req.arrivalIds.length) throw badRequest('not_found', 'A payment in it is gone.');
    for (const t of arrivals) {
      const kind = accounts.find((a) => a.id === t.accountId)?.kind ?? '';
      if (t.direction !== 'credit' || !mineKinds.has(kind) || (t.groupId && t.groupId !== g.id))
        throw badRequest('not_an_arrival', 'The money arrives as a credit in one of your accounts.');
    }
    const arrivalIds = [...new Set([...g.arrivalIds, ...req.arrivalIds])];
    const charged = (await this.owned(auth.userId, g.chargeIds)).reduce((s, t) => s + t.amountMinor, 0);
    const got = (await this.owned(auth.userId, arrivalIds)).reduce((s, t) => s + t.amountMinor, 0);
    if (got > charged) throw badRequest('more_than_charged', 'More can’t arrive than the card was charged.');
    // in parts: still on its way until what arrived reaches what was expected
    const done = got >= g.expectedMinor;
    await this.sync.pushAsServer(auth, [
      {
        entity: MONEY_GROUP,
        entityId: g.id,
        op: 'upsert',
        fields: {
          arrivalIds,
          state: done ? 'arrived' : 'on_the_way',
          toAccountId: g.toAccountId ?? arrivals[0]?.accountId ?? null,
        },
      },
      ...arrivals.map((t) => ({
        entity: MONEY_TRANSACTION,
        entityId: t.id,
        op: 'upsert' as const,
        fields: { groupId: g.id, counted: false },
      })),
    ]);
    await this.correct(auth.userId, g.chargedAt);
  }

  /** Taken back: the payments are as they were, and counted again. */
  async undo(auth: AuthContext, groupId: string): Promise<void> {
    const g = await this.group(auth.userId, groupId);
    const txs = await this.owned(auth.userId, [...g.chargeIds, ...g.arrivalIds]);
    await this.sync.pushAsServer(auth, [
      ...txs
        .filter((t) => t.groupId === g.id)
        .map((t) => ({
          entity: MONEY_TRANSACTION,
          entityId: t.id,
          op: 'upsert' as const,
          fields: { groupId: null, counted: true },
        })),
      { entity: MONEY_GROUP, entityId: g.id, op: 'delete', fields: {} },
    ]);
    await this.correct(auth.userId, g.chargedAt);
  }

  private async correct(ownerId: string, from: Date) {
    const c = await this.days.clockOf(ownerId);
    await this.days.correct(ownerId, c.dayOf(from.toISOString()));
  }

  // ------------------------------------------------------------------ "always for this payee"

  /**
   * A new payment arrived. A charge to a payee the person said "always" to becomes cash from the card at once; a credit
   * that fits such a group on its way is its arrival. Anything else waits for a yes.
   */
  @OnEvent('sync.applied', { async: true })
  async onSync(e: { ownerId: string; entity: string; entityId: string; op: string }): Promise<void> {
    if (e.entity !== MONEY_TRANSACTION || e.op !== 'upsert') return;
    try {
      const [t] = await this.owned(e.ownerId, [e.entityId]);
      if (!t || t.groupId) return;
      const accounts = await this.accounts(e.ownerId);
      const acc = accounts.find((a) => a.id === t.accountId);
      if (!acc) return;
      const auth = await this.auth(e.ownerId);
      if (!auth) return;
      if (acc.kind === 'card' && t.direction !== 'credit') {
        if (!acc.cashPayees.some((p) => payeeKey(p) === payeeKey(t.merchant))) return;
        await this.makeCash(auth, { chargeIds: [t.id], arrivalIds: [], always: false }, true);
        return;
      }
      if (t.direction === 'credit' && mineKinds.has(acc.kind)) {
        const waiting = (await this.groups(e.ownerId)).filter((g) => g.auto && g.state === 'on_the_way');
        for (const g of waiting) {
          const fit = arrivalFor(
            this.view(g),
            [{ ...t, occurredAt: t.occurredAt.toISOString() }],
            accounts.filter((a) => mineKinds.has(a.kind)).map((a) => a.id),
          );
          if (fit) {
            await this.arrived(auth, g.id, { arrivalIds: [t.id] });
            return;
          }
        }
      }
    } catch (err) {
      this.log.warn(`cash grouping skipped: ${(err as Error).message}`);
    }
  }

  private async auth(ownerId: string): Promise<AuthContext | null> {
    const p = await this.access.principal(ownerId);
    if (!p || p.disabled || !p.entitlements.has('money')) return null;
    return { userId: ownerId, deviceId: SERVER_DEVICE, role: p.role, entitlements: p.entitlements };
  }
}

/** The last date on or before `today` that falls on a day of the month (clamped to short months). */
export function lastDay(today: string, dayOfMonth: number): string {
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7)) - 1;
  const pad = (n: number) => String(n).padStart(2, '0');
  for (;;) {
    const d = Math.min(dayOfMonth, new Date(Date.UTC(y, m + 1, 0)).getUTCDate());
    const s = `${y}-${pad(m + 1)}-${pad(d)}`;
    if (s <= today) return s;
    m -= 1;
    if (m < 0) {
      m = 11;
      y -= 1;
    }
  }
}
