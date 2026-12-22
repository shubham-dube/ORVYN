import { Hlc, type SessionResponse } from '@orvyn/contracts';
import { and, eq, isNull } from 'drizzle-orm';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db } from '../src/db/db.module';
import { moneyAccounts, moneyTransactions } from '../src/modules/money/money.schema';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

/**
 * Money v3 step 1 (spec 0034 Â§2, ADR-0023): "Which account?" answered once for every waiting payment, and joining
 * the accounts capture split, with undo. Owner-scoped throughout. Made-up data only.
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
const account = async (who: SessionResponse, fields: Record<string, unknown>) => {
  const id = v7();
  const r = await push(who, 'money.account', id, fields);
  expect(r.body.rejected).toEqual([]);
  return id;
};
const payment = async (who: SessionResponse, fields: Record<string, unknown>) => {
  const id = v7();
  const r = await push(who, 'money.transaction', id, { direction: 'debit', reviewed: false, ...fields });
  expect(r.body.rejected).toEqual([]);
  return id;
};
const row = async (id: string) =>
  (await db.select().from(moneyTransactions).where(eq(moneyTransactions.id, id)))[0]!;
const acct = async (id: string) =>
  (await db.select().from(moneyAccounts).where(eq(moneyAccounts.id, id)))[0]!;
const at = (min: number) => new Date(Date.UTC(2026, 11, 20, 10, 0) + min * 60_000).toISOString();

beforeAll(async () => {
  h = await startApp();
  db = h.app.get<Db>(DB);
  me = (await signIn(h, OWNER)).body;
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'friend@example.test',
    entitlements: ['money'],
  });
  friend = (await signIn(h, 'friend@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
});
afterAll(async () => {
  await h.close();
});

describe('"Which account?" (spec 0034 Â§2)', () => {
  it('one answer places every payment waiting on the same bank and digits, and teaches the account', async () => {
    const kotak = await account(me, { name: 'Kotak Savings', kind: 'bank', institution: 'Kotak' });
    const hint = { institution: 'Kotak', last4: '7734', kind: 'bank' };
    const a = await payment(me, { amountMinor: 54000, occurredAt: at(0), source: 'sms', accountHint: hint });
    const b = await payment(me, {
      amountMinor: 12000,
      occurredAt: at(5),
      source: 'sms',
      accountHint: { ...hint, institution: 'Kotak Bank' },
    });
    const other = await payment(me, {
      amountMinor: 999,
      occurredAt: at(6),
      source: 'sms',
      accountHint: { institution: 'Kotak', last4: '1111', kind: 'bank' },
    });
    const r = await api(me, 'POST', '/money/accounts/claim', { hint, accountId: kotak });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ accountId: kotak, moved: 2 });
    for (const id of [a, b]) expect(await row(id)).toMatchObject({ accountId: kotak, accountHint: null });
    expect(await row(other)).toMatchObject({ accountId: null });
    expect((await acct(kotak)).identities).toEqual([{ t: 'digits', v: '7734', by: 'answer' }]);
    // the phone and web see it
    const pulled = (await api(me, 'GET', '/sync/pull?cursor=0')).body.changes as any[];
    expect(pulled.findLast((c) => c.entityId === kotak).data.identities).toHaveLength(1);
  });

  it('a UPI app is learned as a way of paying, on a new account', async () => {
    const hint = { institution: 'GPay', last4: null, kind: 'upi' };
    const p = await payment(me, {
      amountMinor: 30000,
      occurredAt: at(20),
      source: 'notification',
      accountHint: hint,
    });
    const r = await api(me, 'POST', '/money/accounts/claim', {
      hint,
      create: { name: 'Axis Savings', kind: 'bank' },
    });
    expect(r.body.moved).toBe(1);
    expect(await acct(r.body.accountId)).toMatchObject({
      name: 'Axis Savings',
      institution: null,
      identities: [{ t: 'app', v: 'GPay', by: 'answer' }],
    });
    expect((await row(p)).accountId).toBe(r.body.accountId);
  });

  it('asks for an account or a new one, and only the personâ€™s own', async () => {
    const hint = { institution: 'HDFC', last4: '4417', kind: 'bank' };
    const mine = await payment(me, {
      amountMinor: 4200,
      occurredAt: at(30),
      source: 'sms',
      accountHint: hint,
    });
    expect((await api(me, 'POST', '/money/accounts/claim', { hint })).status).toBe(400);
    const theirs = await account(friend, { name: 'Friend HDFC', kind: 'bank' });
    expect((await api(me, 'POST', '/money/accounts/claim', { hint, accountId: theirs })).status).toBe(404);
    // a friend's answer never touches my payments
    const r = await api(friend, 'POST', '/money/accounts/claim', { hint, accountId: theirs });
    expect(r.body.moved).toBe(0);
    expect((await row(mine)).accountId).toBeNull();
  });
});

describe('joining what capture split (spec 0034 Â§2)', () => {
  let keep: string;
  let split: string;
  let gpay: string;
  let first: string;
  let double: string;
  let moved: string;
  let viaApp: string;
  let bill: string;

  beforeAll(async () => {
    keep = await account(me, { name: 'HDFC savings', kind: 'bank', last4: '4417' });
    split = await account(me, { name: 'HDFC Â·Â·417', kind: 'bank', last4: '417', institution: 'HDFC' });
    gpay = await account(me, { name: 'GPay', kind: 'upi', institution: 'GPay' });
    first = await payment(me, {
      amountMinor: 50000,
      occurredAt: at(100),
      source: 'sms',
      accountId: keep,
      refNo: null,
    });
    // the same payment from the mail, filed under the 3-digit account: one payment counted twice
    double = await payment(me, {
      amountMinor: 50000,
      occurredAt: at(101),
      source: 'email',
      accountId: split,
      categoryId: null,
    });
    moved = await payment(me, { amountMinor: 90000, occurredAt: at(200), source: 'sms', accountId: split });
    viaApp = await payment(me, {
      amountMinor: 7000,
      occurredAt: at(300),
      source: 'notification',
      accountId: gpay,
    });
    bill = await payment(me, {
      amountMinor: 20000,
      occurredAt: at(400),
      source: 'manual',
      accountId: keep,
      toAccountId: split,
      transfer: true,
    });
  });

  it('shows what would happen, changing nothing', async () => {
    const r = await api(me, 'POST', '/money/accounts/join/preview', { keep, others: [split, gpay] });
    expect(r.body).toEqual({ moving: 2, doubles: 1, doublesMinor: 50000 });
    expect((await row(double)).deletedAt).toBeNull();
  });

  it('joins: payments move, the double becomes one, the numbers stay, the others go', async () => {
    const r = await api(me, 'POST', '/money/accounts/join', { keep, others: [split, gpay] });
    expect(r.body).toMatchObject({ moving: 2, doubles: 1, doublesMinor: 50000, id: expect.any(String) });
    expect((await row(double)).deletedAt).not.toBeNull();
    expect((await row(first)).seenIn.sort()).toEqual(['email', 'sms']);
    for (const id of [moved, viaApp]) expect((await row(id)).accountId).toBe(keep);
    expect((await row(bill)).toAccountId).toBe(keep);
    expect((await acct(split)).deletedAt).not.toBeNull();
    expect((await acct(gpay)).deletedAt).not.toBeNull();
    expect((await acct(keep)).identities).toEqual([
      { t: 'digits', v: '417', by: 'learned' },
      { t: 'app', v: 'GPay', by: 'learned' },
    ]);
    const joins = (await api(me, 'GET', '/money/accounts/joins')).body;
    expect(joins[0]).toMatchObject({
      keep,
      names: ['HDFC Â·Â·417', 'GPay'],
      moving: 2,
      doubles: 1,
      undone: false,
    });
    // someone else can't see or undo it
    expect((await api(friend, 'GET', '/money/accounts/joins')).body).toEqual([]);
    expect((await api(friend, 'POST', `/money/accounts/joins/${r.body.id}/undo`)).status).toBe(404);
  });

  it('undo puts everything back as it was', async () => {
    const [j] = (await api(me, 'GET', '/money/accounts/joins')).body;
    expect((await api(me, 'POST', `/money/accounts/joins/${j.id}/undo`)).status).toBe(204);
    expect(await row(double)).toMatchObject({ deletedAt: null, accountId: split });
    expect((await row(first)).seenIn).toEqual(['sms']);
    expect((await row(moved)).accountId).toBe(split);
    expect((await row(viaApp)).accountId).toBe(gpay);
    expect((await row(bill)).toAccountId).toBe(split);
    expect(await acct(split)).toMatchObject({ deletedAt: null, name: 'HDFC Â·Â·417' });
    expect((await acct(keep)).identities).toEqual([]);
    expect((await api(me, 'GET', '/money/accounts/joins')).body[0].undone).toBe(true);
    const live = await db
      .select()
      .from(moneyTransactions)
      .where(
        and(
          eq(moneyTransactions.ownerId, me.user.id),
          isNull(moneyTransactions.deletedAt),
          eq(moneyTransactions.amountMinor, 50000),
        ),
      );
    expect(live).toHaveLength(2);
  });

  it('only the personâ€™s own accounts can be joined', async () => {
    const theirs = await account(friend, { name: 'HDFC Â·Â·9', kind: 'bank' });
    expect((await api(me, 'POST', '/money/accounts/join', { keep, others: [theirs] })).status).toBe(404);
    expect(
      (await api(friend, 'POST', '/money/accounts/join/preview', { keep: theirs, others: [split] })).status,
    ).toBe(404);
    expect((await api(me, 'POST', '/money/accounts/join', { keep, others: [keep] })).status).toBe(400);
  });
});
