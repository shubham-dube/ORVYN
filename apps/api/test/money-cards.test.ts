import { type CardsView, Hlc, type SessionResponse } from '@orvyn/contracts';
import { and, eq, isNull } from 'drizzle-orm';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db } from '../src/db/db.module';
import { moneyAccounts, moneyGroups, moneyTransactions } from '../src/modules/money/money.schema';
import { CardsService } from '../src/modules/money/cards.service';
import { DaysService } from '../src/modules/money/days.service';
import { StandingService } from '../src/modules/money/standing.service';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

/**
 * Money v3 step 5 (spec 0034 §4, §5): cash taken from a card is one group (charge, arrival, cost), said yes to by the
 * person; only its cost leaves In hand. Cost of debt by month, dues for 30 days. Made-up names and amounts only.
 */

let h: Harness;
let db: Db;
let me: SessionResponse;
let friend: SessionResponse;
const clock = new Hlc('dev');
const api = <T = any>(who: SessionResponse, method: string, path: string, body?: unknown) =>
  call<T>(h, method, path, { token: who.accessToken, body });
const push = (who: SessionResponse, entity: string, id: string, fields: Record<string, unknown>) =>
  api(who, 'POST', '/sync/push', {
    mutations: [{ mutationId: v7(), entity, entityId: id, op: 'upsert', fields, hlc: clock.tick() }],
  });
const make = async (who: SessionResponse, entity: string, fields: Record<string, unknown>) => {
  const id = v7();
  const r = await push(who, entity, id, fields);
  expect(r.body.rejected, entity).toEqual([]);
  return id;
};
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const tx = (who: SessionResponse, fields: Record<string, unknown>) =>
  make(who, 'money.transaction', { currency: 'INR', source: 'sms', ...fields });
const view = async (who: SessionResponse) =>
  (await api<CardsView>(who, 'GET', '/money/cards?loanRateBp=1200')).body;
const row = async (id: string) =>
  (await db.select().from(moneyTransactions).where(eq(moneyTransactions.id, id)))[0]!;

let bank: string;
let card: string;
let charge: string;
let arrival: string;

beforeAll(async () => {
  h = await startApp();
  db = h.app.get<Db>(DB);
  me = (await signIn(h, OWNER)).body;
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'friend5@example.test',
    entitlements: ['money'],
  });
  friend = (await signIn(h, 'friend5@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
  bank = await make(me, 'money.account', {
    name: 'Quill Savings',
    kind: 'bank',
    balanceMinor: 5_000_000,
    balanceAt: ago(10),
  });
  const due = new Date(Date.now() + 5 * 86_400_000).getUTCDate();
  card = await make(me, 'money.account', {
    name: 'Yarra card',
    kind: 'card',
    creditLimitMinor: 10_000_000,
    balanceMinor: 0,
    balanceAt: ago(10),
    cashChargeBp: 200,
    dueDay: Math.min(due, 28),
  });
  charge = await tx(me, {
    amountMinor: 3_000_000,
    direction: 'debit',
    occurredAt: ago(3),
    accountId: card,
    merchant: 'Quickpay Rent',
  });
  arrival = await tx(me, {
    amountMinor: 2_940_000,
    direction: 'credit',
    occurredAt: ago(2),
    accountId: bank,
    merchant: 'Quickpay',
  });
});
afterAll(async () => {
  await h?.close();
});

describe('cash from a card (spec 0034 §5)', () => {
  it('a charge followed by a credit 2 % smaller is suggested, not made', async () => {
    const v = await view(me);
    expect(v.suggestions).toEqual([
      expect.objectContaining({
        chargeId: charge,
        arrivalId: arrival,
        chargeMinor: 3_000_000,
        expectedMinor: 2_940_000,
        costMinor: 60_000,
        cardId: card,
        toAccountId: bank,
        reason: 'amount',
      }),
    ]);
    expect(v.groups).toEqual([]);
    expect((await row(charge)).groupId).toBeNull();
  });

  it('yes makes one group: neither side counted, only the cost is cost of debt', async () => {
    const r = await api(me, 'POST', '/money/cash', { chargeIds: [charge], arrivalIds: [arrival] });
    expect(r.status).toBe(200);
    expect(r.body.costMinor).toBe(60_000);
    for (const id of [charge, arrival])
      expect(await row(id)).toMatchObject({ groupId: r.body.id, counted: false });
    const v = await view(me);
    expect(v.suggestions).toEqual([]);
    expect(v.groups).toEqual([
      expect.objectContaining({ id: r.body.id, state: 'arrived', chargeMinor: 3_000_000, costMinor: 60_000 }),
    ]);
    const month = v.costs.find((m) => m.byKind.cash);
    expect(month?.byKind.cash).toBe(60_000);
  });

  it('cash still on its way counts as my money: In hand moves by the cost only', async () => {
    const standing = h.app.get(StandingService);
    const before = await standing.of(me.user.id);
    const c2 = await tx(me, {
      amountMinor: 1_000_000,
      direction: 'debit',
      occurredAt: ago(1),
      accountId: card,
      merchant: 'Nimbus Pay',
    });
    const r = await api(me, 'POST', '/money/cash', { chargeIds: [c2], always: true });
    expect(r.status).toBe(200);
    // the card's usual 2 %
    expect(r.body.costMinor).toBe(20_000);
    const after = await standing.of(me.user.id);
    expect(after.onTheWayMinor).toBe(980_000);
    expect(after.inHandMinor).toBe(before.inHandMinor - 20_000);
    // "always for this payee" is kept on the card
    const [k] = await db.select().from(moneyAccounts).where(eq(moneyAccounts.id, card));
    expect(k!.cashPayees).toEqual(['Nimbus Pay']);

    // the arrival comes in two parts
    const p1 = await tx(me, {
      amountMinor: 500_000,
      direction: 'credit',
      occurredAt: ago(0.5),
      accountId: bank,
    });
    expect((await api(me, 'POST', `/money/cash/${r.body.id}/arrived`, { arrivalIds: [p1] })).status).toBe(
      204,
    );
    let [g] = await db.select().from(moneyGroups).where(eq(moneyGroups.id, r.body.id));
    expect(g!.state).toBe('on_the_way');
    expect((await standing.of(me.user.id)).onTheWayMinor).toBe(480_000);
    const p2 = await tx(me, {
      amountMinor: 480_000,
      direction: 'credit',
      occurredAt: ago(0.4),
      accountId: bank,
    });
    await api(me, 'POST', `/money/cash/${r.body.id}/arrived`, { arrivalIds: [p2] });
    [g] = await db.select().from(moneyGroups).where(eq(moneyGroups.id, r.body.id));
    expect(g!.state).toBe('arrived');
    const done = await standing.of(me.user.id);
    expect(done.onTheWayMinor).toBe(0);
    expect(done.inHandMinor).toBe(before.inHandMinor - 20_000);
  });

  it('a payee said "always" to is grouped without asking', async () => {
    const c3 = await tx(me, {
      amountMinor: 2_000_000,
      direction: 'debit',
      occurredAt: ago(0.2),
      accountId: card,
      merchant: 'NIMBUS PAY',
    });
    let got = await row(c3);
    for (let i = 0; i < 40 && !got.groupId; i++) {
      await new Promise((r) => setTimeout(r, 100));
      got = await row(c3);
    }
    expect(got.groupId).toBeTruthy();
    const [g] = await db.select().from(moneyGroups).where(eq(moneyGroups.id, got.groupId!));
    expect(g).toMatchObject({ auto: true, state: 'on_the_way', expectedMinor: 1_960_000 });
  });

  it('no stops the suggestion and changes nothing else; undo counts the payments again', async () => {
    const c4 = await tx(me, {
      amountMinor: 1_000_000,
      direction: 'debit',
      occurredAt: ago(1),
      accountId: card,
      merchant: 'Orbit Wallet',
    });
    const a4 = await tx(me, {
      amountMinor: 985_000,
      direction: 'credit',
      occurredAt: ago(0.9),
      accountId: bank,
    });
    expect((await view(me)).suggestions.map((s) => s.chargeId)).toContain(c4);
    expect((await api(me, 'POST', `/money/cash/not/${c4}`)).status).toBe(204);
    expect((await view(me)).suggestions.map((s) => s.chargeId)).not.toContain(c4);
    expect(await row(c4)).toMatchObject({ groupId: null, counted: true });

    const first = (await view(me)).groups.find((g) => g.chargeIds.includes(charge))!;
    expect((await api(me, 'POST', `/money/cash/${first.id}/undo`)).status).toBe(204);
    for (const id of [charge, arrival]) expect(await row(id)).toMatchObject({ groupId: null, counted: true });
    // the same pair is suggested again
    expect((await view(me)).suggestions.map((s) => s.chargeId)).toContain(charge);
    expect(a4).toBeTruthy();
  });

  it('refuses what is not a charge on a card or an arrival in my money', async () => {
    const r = await api(me, 'POST', '/money/cash', { chargeIds: [arrival] });
    expect(r.body.error.code).toBe('not_a_charge');
  });
});

describe('dues and cost of debt (spec 0034 §4, §5)', () => {
  it('the card is due within 30 days; nothing is short', async () => {
    const v = await view(me);
    const d = v.dues.dues.find((x) => x.id === card)!;
    expect(d).toBeTruthy();
    expect(d.guessed).toBe(true);
    expect(d.leftMinor).toBeGreaterThan(0);
    expect(v.dues.shortMinor).toBe(0);
    expect(v.dues.plan).toEqual([]);
  });
});

describe('pay-by reminders (spec 0034 §4)', () => {
  const dues = async (who: SessionResponse) =>
    ((await api(who, 'GET', '/notifications')).body.items as any[]).filter((n) => n.kind === 'card.due');
  it('only when turned on: 3 days before and on the day, once each, never to anyone else', async () => {
    const cards = h.app.get(CardsService);
    const days = h.app.get(DaysService);
    const dueOn = (await view(me)).dues.dues.find((x) => x.id === card)!.dueOn;
    const at = (n: number) => Date.parse(`${dueOn}T06:30:00Z`) - n * 86_400_000; // noon in India
    try {
      // off by default: nothing
      days.now = () => at(3);
      expect(await cards.remind(me.user.id)).toBe(0);
      await push(me, 'money.account', card, { remindDue: true });
      // too early in the day, then from 9 am
      days.now = () => Date.parse(`${dueOn}T01:00:00Z`) - 3 * 86_400_000;
      expect(await cards.remind(me.user.id)).toBe(0);
      days.now = () => at(3);
      expect(await cards.remind(me.user.id)).toBe(1);
      expect(await cards.remind(me.user.id)).toBe(0);
      // 2 days before: quiet; on the day: again
      days.now = () => at(2);
      expect(await cards.remind(me.user.id)).toBe(0);
      days.now = () => at(0);
      expect(await cards.remindAll()).toBeGreaterThanOrEqual(1);
      const mine = await dues(me);
      expect(mine.map((n) => n.title)).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^Yarra card: pay about ₹[\d,]+ today$/),
          expect.stringMatching(/^Yarra card: pay about ₹[\d,]+ by \d+ [A-Z][a-z]{2}$/),
        ]),
      );
      expect(await dues(friend)).toEqual([]);
    } finally {
      days.now = Date.now;
      await push(me, 'money.account', card, { remindDue: false });
    }
  });
});

describe('owner scope', () => {
  it('nobody else sees, groups or writes my cash from a card', async () => {
    const v = await view(friend);
    expect(v.suggestions).toEqual([]);
    expect(v.groups).toEqual([]);
    const r = await api(friend, 'POST', '/money/cash', { chargeIds: [charge], arrivalIds: [arrival] });
    expect(r.body.error.code).toBe('not_found');
    const mine = (await view(me)).groups[0]!;
    expect((await api(friend, 'POST', `/money/cash/${mine.id}/undo`)).body.error.code).toBe('not_found');
    // a device can't write a group itself
    const p = await push(friend, 'money.group', v7(), {
      chargeIds: [v7()],
      expectedMinor: 1,
      chargedAt: new Date().toISOString(),
    });
    expect(p.body.rejected).toHaveLength(1);
    const live = await db
      .select()
      .from(moneyGroups)
      .where(and(eq(moneyGroups.ownerId, friend.user.id), isNull(moneyGroups.deletedAt)));
    expect(live).toEqual([]);
  });
});
