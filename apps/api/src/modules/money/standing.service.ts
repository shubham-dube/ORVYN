import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { MONEY_POINT } from '@orvyn/contracts';
import {
  anchorOf,
  type BalancePoint,
  type DayTx,
  type Standing,
  standing,
  type StandingInput,
} from '@orvyn/money';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { DB, type Db } from '../../db/db.module';
import type { AuthContext } from '../auth/auth.decorators';
import { SyncService } from '../sync/sync.service';
import {
  moneyAccounts,
  moneyExpected,
  moneyGroups,
  moneyPoints,
  moneyPools,
  moneyStable,
  moneyTransactions,
  moneyPeople,
  moneyPeopleEntries,
} from './money.schema';

/**
 * Where a person's money stands (spec 0034 §1), worked out on the server for Home and the brief with the same pure
 * rules the apps run on the device. Owner-scoped throughout.
 */
@Injectable()
export class StandingService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly sync: SyncService,
  ) {}

  /**
   * A figure a bank message printed, kept as a balance point (spec 0034 §3): only the figure, never the message. A
   * card's free limit on a shared limit belongs to the pool. The same figure seen twice is one point.
   */
  async record(
    auth: AuthContext,
    accountId: string,
    figure: { kind: 'balance' | 'free'; amountMinor: number },
    at: string,
    source: 'sms' | 'mail' | 'statement',
  ): Promise<void> {
    const [a] = await this.db
      .select({ kind: moneyAccounts.kind, poolId: moneyAccounts.poolId, holder: moneyAccounts.holder })
      .from(moneyAccounts)
      .where(and(eq(moneyAccounts.id, accountId), eq(moneyAccounts.ownerId, auth.userId)));
    if (!a || a.holder) return; // a borrowed card: the bank's figure is the owner's whole card
    if (a.kind !== 'card' && figure.kind === 'free') return;
    const target =
      a.kind === 'card' && a.poolId && figure.kind === 'free'
        ? { accountId: null, poolId: a.poolId }
        : { accountId, poolId: null };
    const h = createHash('sha256')
      .update(`${target.accountId ?? target.poolId}|${at}|${figure.kind}|${figure.amountMinor}|${source}`)
      .digest('hex');
    const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
    await this.sync.pushAsServer(auth, [
      { entity: MONEY_POINT, entityId: id, op: 'upsert', fields: { ...target, at, source, ...figure } },
    ]);
  }

  /** `day`: the person's own day now (YYYY-MM-DD), for stable debt */
  async of(ownerId: string, now = new Date(), day?: string): Promise<Standing> {
    return standing({ ...(await this.inputs(ownerId)), asOf: now.toISOString(), day });
  }

  /**
   * Everything the rules need, owner-scoped. Only the payments after the oldest figure in use, unless `allTxs` (the
   * days, spec 0034 §8, which also need payees and who was lent to).
   */
  async inputs(
    ownerId: string,
    opts: { allTxs?: boolean } = {},
  ): Promise<Omit<StandingInput, 'asOf'> & { txs: (DayTx & { id: string })[] }> {
    const live = <T extends { ownerId: unknown; deletedAt: unknown }>(t: T) =>
      and(eq(t.ownerId as never, ownerId), isNull(t.deletedAt as never));
    const [accounts, pools, pointRows, stable, expected, groups, people, entries] = await Promise.all([
      this.db.select().from(moneyAccounts).where(live(moneyAccounts)),
      this.db.select().from(moneyPools).where(live(moneyPools)),
      this.db.select().from(moneyPoints).where(live(moneyPoints)),
      this.db.select().from(moneyStable).where(live(moneyStable)),
      this.db
        .select()
        .from(moneyExpected)
        .where(and(live(moneyExpected), isNull(moneyExpected.doneAt))),
      this.db.select().from(moneyGroups).where(live(moneyGroups)),
      this.db.select().from(moneyPeople).where(live(moneyPeople)),
      this.db
        .select({ personId: moneyPeopleEntries.personId, amountMinor: moneyPeopleEntries.amountMinor })
        .from(moneyPeopleEntries)
        .where(live(moneyPeopleEntries)),
    ]);
    const owed = new Map<string, number>();
    for (const e of entries) owed.set(e.personId, (owed.get(e.personId) ?? 0) + e.amountMinor);
    const points: BalancePoint[] = pointRows.map((p) => ({
      accountId: p.accountId,
      poolId: p.poolId,
      at: p.at.toISOString(),
      kind: p.kind === 'free' ? 'free' : 'balance',
      amountMinor: p.amountMinor,
      source: p.source,
    }));
    // only the payments after the oldest figure in use matter
    const anchors = [
      ...accounts.map((a) =>
        anchorOf([
          ...points.filter((p) => p.accountId === a.id),
          ...(a.balanceMinor !== null
            ? [
                {
                  accountId: a.id,
                  poolId: null,
                  at: a.balanceAt?.toISOString() ?? '1970-01-01T00:00:00.000Z',
                  kind: 'balance' as const,
                  amountMinor: a.balanceMinor,
                  source: 'person',
                },
              ]
            : []),
        ]),
      ),
      ...pools.map((p) => anchorOf(points.filter((x) => x.poolId === p.id))),
    ].filter((p): p is BalancePoint => !!p);
    const since = opts.allTxs
      ? new Date(0)
      : anchors.length
        ? new Date(Math.min(...anchors.map((p) => Date.parse(p.at))))
        : null;
    const txs = since
      ? await this.db
          .select({
            id: moneyTransactions.id,
            merchant: moneyTransactions.merchant,
            iouId: moneyTransactions.iouId,
            amountMinor: moneyTransactions.amountMinor,
            direction: moneyTransactions.direction,
            occurredAt: moneyTransactions.occurredAt,
            accountId: moneyTransactions.accountId,
            toAccountId: moneyTransactions.toAccountId,
          })
          .from(moneyTransactions)
          .where(and(live(moneyTransactions), gt(moneyTransactions.occurredAt, since)))
      : [];
    return {
      accounts: accounts.map((a) => ({
        id: a.id,
        name: a.name,
        kind: a.kind,
        institution: a.institution,
        last4: a.last4,
        poolId: a.poolId,
        holder: a.holder,
        creditLimitMinor: a.creditLimitMinor,
        balanceMinor: a.balanceMinor,
        balanceAt: a.balanceAt?.toISOString() ?? null,
        archived: a.archived,
      })),
      pools: pools.map((p) => ({ id: p.id, name: p.name, limitMinor: p.limitMinor })),
      points,
      txs: txs.map((t) => ({ ...t, occurredAt: t.occurredAt.toISOString() })),
      stable: stable.map((s) => ({ key: s.key, name: s.name, amountMinor: s.amountMinor, from: s.from })),
      expected: expected.map((e) => ({ id: e.id, name: e.name, amountMinor: e.amountMinor, by: e.by })),
      people: people.map((p) => ({ balanceMinor: owed.get(p.id) ?? 0, sure: p.sure, archived: p.archived })),
      cash: groups.map((g) => ({
        id: g.id,
        chargeIds: g.chargeIds,
        arrivalIds: g.arrivalIds,
        chargedAt: g.chargedAt.toISOString(),
        expectedMinor: g.expectedMinor,
        state: g.state,
      })),
    };
  }
}
