import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  type CardsView,
  type CashArrivedRequest,
  type CashGroupRequest,
  type CashPurpose,
  formatMoney,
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
import { Queue, Worker } from 'bullmq';
import { and, eq, gt, inArray, isNotNull, isNull } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from '../../db/db.module';
import { badRequest } from '../../common/errors';
import { AccessService } from '../access/access.service';
import { NotifyService } from '../notify/notify.service';
import type { AuthContext } from '../auth/auth.decorators';
import { SERVER_DEVICE, SyncService } from '../sync/sync.service';
import { DaysService } from './days.service';
import { moneyAccounts, moneyDays, moneyGroups, moneyTransactions } from './money.schema';
import { StandingService } from './standing.service';

const DAY = 86_400_000;
const QUEUE = 'money-cards';
/** the removed repeating-entries and bills jobs: [queue, scheduler] */
const OLD_JOBS = [
  ['money', 'money-recurring'],
  ['money-bills', 'money-bills-tick'],
] as const;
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
export class CardsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(CardsService.name);
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly sync: SyncService,
    private readonly standing: StandingService,
    private readonly days: DaysService,
    private readonly access: AccessService,
    private readonly notify: NotifyService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.env.PROCESS_ROLE === 'api') return;
    const connection = { url: this.env.REDIS_URL };
    this.queue = new Queue(QUEUE, {
      connection,
      defaultJobOptions: { removeOnComplete: 50, removeOnFail: 100 },
    });
    this.worker = new Worker(QUEUE, () => this.remindAll(), { connection, concurrency: 1 });
    this.worker.on('failed', (j, e) => this.log.warn(`job ${j?.id} failed: ${e.message}`));
    // hourly: each person's reminders go out from 9 am their time
    await this.queue
      .upsertJobScheduler('money-cards-tick', { every: 3_600_000 }, { name: 'tick', data: {} })
      .catch((e: Error) => this.log.warn(`scheduler: ${e.message}`));
    // repeating entries and bills are gone (spec 0034 §10): their hourly jobs are stopped and their queues cleared
    for (const [name, scheduler] of OLD_JOBS) {
      const old = new Queue(name, { connection });
      await old
        .removeJobScheduler(scheduler)
        .then(() => old.obliterate({ force: true }))
        .catch((e: Error) => this.log.warn(`old queue ${name}: ${e.message}`))
        .finally(() => old.close());
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }

  // ------------------------------------------------------------------ pay-by reminders

  /** Everyone with a card that asked for a pay-by reminder. */
  async remindAll(): Promise<number> {
    const owners = await this.db
      .selectDistinct({ ownerId: moneyAccounts.ownerId })
      .from(moneyAccounts)
      .where(
        and(
          isNull(moneyAccounts.deletedAt),
          eq(moneyAccounts.kind, 'card'),
          eq(moneyAccounts.remindDue, true),
          isNotNull(moneyAccounts.dueDay),
        ),
      );
    let n = 0;
    for (const o of owners) {
      try {
        n += await this.remind(o.ownerId);
      } catch (e) {
        this.log.warn(`pay-by reminders failed: ${(e as Error).message}`);
      }
    }
    return n;
  }

  /**
   * 3 days before a card's pay-by day and on the day, from 9 am the person's time, when some is left to pay and the
   * person turned the reminder on for that card (spec 0034 §4). Once per card, due date and step.
   */
  async remind(ownerId: string, opts: { anyHour?: boolean } = {}): Promise<number> {
    if (!(await this.auth(ownerId))) return 0;
    const c = await this.days.clockOf(ownerId);
    if (!opts.anyHour && c.hhmm < '09:00') return 0;
    const asked = new Set(
      (await this.accounts(ownerId))
        .filter((a) => a.kind === 'card' && a.remindDue && !a.archived)
        .map((a) => a.id),
    );
    if (!asked.size) return 0;
    const v = await this.cards(ownerId);
    let sent = 0;
    for (const d of v.dues.dues) {
      if (!asked.has(d.id) || d.leftMinor <= 0) continue;
      const days = Math.round((Date.parse(d.dueOn) - Date.parse(c.today)) / DAY);
      const step = days === 3 ? '3' : days === 0 ? '0' : null;
      if (!step) continue;
      const key = `money:due:${d.id}:${d.dueOn}:${step}`;
      if (await this.notify.hasKey(ownerId, key)) continue;
      const amount = `${d.guessed ? 'about ' : ''}${formatMoney(d.leftMinor)}`;
      await this.notify.send({
        userId: ownerId,
        module: 'money',
        kind: 'card.due',
        type: 'money.due',
        title:
          step === '0'
            ? `${d.name}: pay ${amount} today`
            : `${d.name}: pay ${amount} by ${shortDay(d.dueOn)}`,
        body: 'Its pay-by day. ORVYN only reminds you; it never pays.',
        url: '/money?view=cards',
        ref: `money.due:${d.id}`,
        dedupeKey: key,
      });
      sent++;
    }
    return sent;
  }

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
          purpose: (g.purpose as CashPurpose | null) ?? null,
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
          purpose: req.purpose ?? null,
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

  /** What the cash was for (spec 0035 §7): "For IPOs" makes its cost a cost of that month's IPOs. */
  async setPurpose(auth: AuthContext, groupId: string, purpose: CashPurpose | null): Promise<void> {
    const g = await this.group(auth.userId, groupId);
    if (g.state === 'cancelled') throw badRequest('not_found', 'That cash from a card is gone.');
    await this.sync.pushAsServer(auth, [
      { entity: MONEY_GROUP, entityId: g.id, op: 'upsert', fields: { purpose } },
    ]);
  }

  /**
   * Cash taken from a card for IPOs (spec 0035 §7), for IPO to share its cost over the rounds: what was charged, what
   * arrived (or should), the cost (charged − arrived), and when. The principal stays card debt in Money.
   */
  async forIpos(ownerId: string) {
    const groups = (await this.groups(ownerId)).filter((g) => g.purpose === 'ipo' && g.state !== 'cancelled');
    if (!groups.length) return [];
    const txs = await this.owned(
      ownerId,
      groups.flatMap((g) => [...g.chargeIds, ...g.arrivalIds]),
    );
    const sum = (ids: string[]) =>
      ids.reduce((s, id) => s + (txs.find((t) => t.id === id)?.amountMinor ?? 0), 0);
    return groups.map((g) => {
      const chargeMinor = sum(g.chargeIds);
      const cashMinor = g.state === 'arrived' ? sum(g.arrivalIds) : g.expectedMinor;
      return {
        id: g.id,
        state: g.state as 'on_the_way' | 'arrived',
        chargedAt: g.chargedAt.toISOString(),
        payee: g.payee,
        chargeMinor,
        cashMinor,
        costMinor: Math.max(0, chargeMinor - cashMinor),
      };
    });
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
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "25 Nov" */
const shortDay = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MONTHS[Number(ymd.slice(5, 7)) - 1]}`;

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
