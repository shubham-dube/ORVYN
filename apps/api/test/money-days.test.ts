import { Hlc, type SessionResponse } from '@orvyn/contracts';
import { and, eq } from 'drizzle-orm';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db } from '../src/db/db.module';
import { DaysService } from '../src/modules/money/days.service';
import { moneyDays, moneyPoints } from '../src/modules/money/money.schema';
import { call, type Harness, OWNER, signIn, sleep, startApp } from './harness';

/**
 * Money v3 step 3 (spec 0034 §8): a day is kept at 23:55 the person's time, after figures are told, and when a night
 * was missed; "as known" never changes while "corrected" follows later edits; the old spreadsheet fills the past.
 * Only the server writes days, and they stay the person's own. Made-up data only.
 */

let h: Harness;
let db: Db;
let days: DaysService;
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
const at = (iso: string) => (days.now = () => Date.parse(iso));
const day = async (who: SessionResponse, d: string) =>
  (
    await db
      .select()
      .from(moneyDays)
      .where(and(eq(moneyDays.ownerId, who.user.id), eq(moneyDays.day, d)))
  )[0];
const inHand = (f: unknown) => (f as { inHandMinor: number }).inHandMinor;

beforeAll(async () => {
  h = await startApp();
  db = h.app.get<Db>(DB);
  days = h.app.get(DaysService);
  days.checkDelayMs = 30;
  me = (await signIn(h, OWNER)).body;
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'friend3@example.test',
    entitlements: ['money'],
  });
  friend = (await signIn(h, 'friend3@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
});
afterAll(async () => {
  await h.close();
});

describe('every day, kept (spec 0034 §8)', () => {
  let bank: string;
  it('the night writes the day at 23:55 the person’s time (India here), as known and corrected alike', async () => {
    at('2026-12-20T12:00:00.000Z');
    bank = await make(me, 'money.account', { name: 'Federal Savings', kind: 'bank', institution: 'Federal' });
    await make(me, 'money.point', {
      accountId: bank,
      at: '2026-12-20T04:00:00.000Z',
      kind: 'balance',
      amountMinor: 5000000,
      source: 'person',
    });
    // the figure told writes today too
    for (let i = 0; i < 60 && !(await day(me, '2026-12-20')); i++) await sleep(50);
    expect((await day(me, '2026-12-20'))?.via).toBe('check');
    at('2026-12-20T18:00:00.000Z'); // 23:30: not yet the night
    await days.tick();
    expect((await day(me, '2026-12-20'))?.via).toBe('check');
    at('2026-12-20T18:27:00.000Z'); // 23:57
    await days.tick();
    const d = (await day(me, '2026-12-20'))!;
    expect(d.via).toBe('night');
    expect(inHand(d.known)).toBe(5000000);
    expect(d.corrected).toEqual(d.known);
    expect(d.correctedAt).toBeNull();
    // working it out again with nothing changed corrects nothing
    at('2026-12-21T09:00:00.000Z');
    await days.correct(me.user.id);
    expect((await day(me, '2026-12-20'))!.correctedAt).toBeNull();
  });

  it('the next day counts what came in; a later edit corrects the past, and "as known" stays', async () => {
    at('2026-12-21T09:00:00.000Z');
    await make(me, 'money.transaction', {
      accountId: bank,
      direction: 'credit',
      amountMinor: 1000000,
      currency: 'INR',
      merchant: 'Salary',
      occurredAt: '2026-12-21T06:00:00.000Z',
      source: 'manual',
    });
    at('2026-12-21T18:26:00.000Z');
    await days.tick();
    const d21 = (await day(me, '2026-12-21'))!;
    expect(inHand(d21.known)).toBe(6000000);
    expect((d21.known as { cameInMinor: number }).cameInMinor).toBe(1000000);

    // the person says the 20th really ended lower
    await make(me, 'money.point', {
      accountId: bank,
      at: '2026-12-20T10:00:00.000Z',
      kind: 'balance',
      amountMinor: 4900000,
      source: 'person',
    });
    at('2026-12-22T09:00:00.000Z');
    for (let i = 0; i < 60 && !(await day(me, '2026-12-22')); i++) await sleep(50);
    at('2026-12-22T18:26:00.000Z');
    await days.tick();
    const d20 = (await day(me, '2026-12-20'))!;
    expect(inHand(d20.known)).toBe(5000000);
    expect(inHand(d20.corrected)).toBe(4900000);
    expect(d20.correctedAt?.toISOString()).toBe('2026-12-22T18:26:00.000Z');
    expect(inHand((await day(me, '2026-12-21'))!.corrected)).toBe(5900000);
  });

  it('a missed night is still written: no phone, no internet, no SMS', async () => {
    at('2026-12-24T06:00:00.000Z'); // the server slept through the 23rd's night
    await days.tick();
    const d23 = (await day(me, '2026-12-23'))!;
    expect(d23).toBeTruthy();
    expect(inHand(d23.known)).toBe(5900000);
    expect((d23.known as { accounts: { source: string }[] }).accounts[0]!.source).toBe('person');
  });

  it('only the server writes a day, and days stay the person’s own', async () => {
    const r = await push(me, 'money.day', v7(), {
      day: '2026-12-25',
      known: { day: '2026-12-25', inHandMinor: 1 },
      corrected: { day: '2026-12-25', inHandMinor: 1 },
    });
    expect(r.body.rejected).toHaveLength(1);
    const pulled = (await api(friend, 'GET', '/sync/pull?cursor=0')).body.changes as { entity: string }[];
    expect(pulled.filter((c) => c.entity === 'money.day')).toEqual([]);
    const mine = (await api(me, 'GET', '/sync/pull?cursor=0')).body.changes as { entity: string }[];
    expect(mine.filter((c) => c.entity === 'money.day').length).toBeGreaterThan(0);
  });
});

describe('my old spreadsheet, brought in once (spec 0034 §8)', () => {
  it('fills the past from its rows, keeps stable parts by their changes, and twice is once', async () => {
    at('2026-12-24T06:00:00.000Z');
    const savings = await make(friend, 'money.account', { name: 'Yarra Savings', kind: 'bank' });
    const key = v7();
    const sheet = {
      points: [
        { accountId: savings, day: '2026-11-01', amountMinor: 2000000 },
        { accountId: savings, day: '2026-11-02', amountMinor: 2100000 },
        { accountId: savings, day: '2026-11-03', amountMinor: 1900000 },
      ],
      stable: [
        { key, name: 'Gold loan', day: '2026-11-01', amountMinor: 500000 },
        { key, name: 'Gold loan', day: '2026-11-02', amountMinor: 500000 },
        { key, name: 'Gold loan', day: '2026-11-03', amountMinor: 400000 },
      ],
    };
    const r = await api(friend, 'POST', '/money/sheet', sheet);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ points: 3, stable: 2 });
    const d1 = (await day(friend, '2026-11-01'))!;
    expect(d1.via).toBe('sheet');
    expect(d1.correctedAt).toBeNull();
    // the days between are worked out, not from the sheet
    expect((await day(friend, '2026-11-20'))!.via).toBe('night');
    expect(inHand(d1.known)).toBe(2500000);
    expect(inHand((await day(friend, '2026-11-03'))!.known)).toBe(2300000);
    // every day after the sheet is kept too, up to yesterday
    expect(await day(friend, '2026-12-23')).toBeTruthy();
    // a sheet's rows don't ask to be explained against each other
    expect((await day(friend, '2026-11-02'))!.known).toMatchObject({ notExplainedMinor: 0 });

    const again = await api(friend, 'POST', '/money/sheet', sheet);
    expect(again.status).toBe(200);
    const pts = await db.select().from(moneyPoints).where(eq(moneyPoints.ownerId, friend.user.id));
    expect(pts).toHaveLength(3);
  });

  it('never writes to someone else’s account', async () => {
    const before = await db.select().from(moneyPoints).where(eq(moneyPoints.ownerId, me.user.id));
    const r = await api(friend, 'POST', '/money/sheet', {
      points: [
        { accountId: (before[0] as { accountId: string }).accountId, day: '2026-11-05', amountMinor: 1 },
      ],
      stable: [],
    });
    expect(r.status).toBe(200);
    expect(await db.select().from(moneyPoints).where(eq(moneyPoints.ownerId, me.user.id))).toHaveLength(
      before.length,
    );
    expect(await day(me, '2026-11-05')).toBeUndefined();
  });
});
