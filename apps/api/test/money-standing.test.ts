import { Hlc, type SessionResponse } from '@orvyn/contracts';
import { eq } from 'drizzle-orm';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db } from '../src/db/db.module';
import { moneyPoints } from '../src/modules/money/money.schema';
import { StandingService } from '../src/modules/money/standing.service';
import { SERVER_DEVICE } from '../src/modules/sync/sync.service';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

/**
 * Money v3 step 2 (spec 0034 §1, §3, §4, §6): shared limits, balance points, stable debt and expected money sync,
 * stay the person's own, and add up on the server as on the devices. Made-up data only.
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
const auth = (who: SessionResponse) =>
  ({
    userId: who.user.id,
    deviceId: SERVER_DEVICE,
    role: 'owner',
    entitlements: new Set(['money']),
  }) as never;
const NOW = new Date('2026-12-20T12:00:00.000Z');

beforeAll(async () => {
  h = await startApp();
  db = h.app.get<Db>(DB);
  me = (await signIn(h, OWNER)).body;
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'friend2@example.test',
    entitlements: ['money'],
  });
  friend = (await signIn(h, 'friend2@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
});
afterAll(async () => {
  await h.close();
});

describe('In hand on the server (spec 0034 §1)', () => {
  let bank: string;
  let card: string;
  let pool: string;
  it('My money + Stable debt − On cards, from points, a shared limit and named parts', async () => {
    bank = await make(me, 'money.account', { name: 'Federal Savings', kind: 'bank', institution: 'Federal' });
    pool = await make(me, 'money.pool', {
      name: 'Union Bank cards',
      institution: 'Union Bank',
      limitMinor: 30000000,
    });
    card = await make(me, 'money.account', { name: 'Union Platinum', kind: 'card', poolId: pool });
    await make(me, 'money.point', {
      accountId: bank,
      at: '2026-12-20T09:00:00.000Z',
      kind: 'balance',
      amountMinor: 6240000,
      source: 'person',
    });
    await make(me, 'money.point', {
      poolId: pool,
      at: '2026-12-20T08:00:00.000Z',
      kind: 'free',
      amountMinor: 5510000,
      source: 'sms',
    });
    await make(me, 'money.transaction', {
      amountMinor: 200000,
      direction: 'debit',
      occurredAt: '2026-12-20T11:00:00.000Z',
      accountId: card,
      reviewed: true,
    });
    const key = v7();
    await make(me, 'money.stable', { key, name: 'My own', amountMinor: 15000000, from: '2026-12-01' });
    await make(me, 'money.expected', { name: 'Bonus', amountMinor: 4000000, by: '2026-12-31' });

    const s = await h.app.get(StandingService).of(me.user.id, NOW);
    expect(s).toMatchObject({
      myMoneyMinor: 6240000,
      onCardsMinor: 24690000,
      stableDebtMinor: 15000000,
      inHandMinor: 6240000 + 15000000 - 24690000,
      expectedMinor: 4000000,
    });
    expect(s.pools[0]).toMatchObject({ id: pool, usedMinor: 24690000, freeMinor: 5310000 });
  });

  it('a figure from a bank mail is kept once, and a card on a shared limit gives its free limit to the pool', async () => {
    const standing = h.app.get(StandingService);
    const at = '2026-12-20T11:30:00.000Z';
    await standing.record(auth(me), card, { kind: 'free', amountMinor: 5000000 }, at, 'mail');
    await standing.record(auth(me), card, { kind: 'free', amountMinor: 5000000 }, at, 'mail');
    await standing.record(auth(me), bank, { kind: 'free', amountMinor: 1 }, at, 'mail'); // a bank has no limit
    const rows = await db.select().from(moneyPoints).where(eq(moneyPoints.source, 'mail'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ poolId: pool, accountId: null, kind: 'free', amountMinor: 5000000 });
    // and it moves the number: the pool's newest figure
    const s = await standing.of(me.user.id, NOW);
    expect(s.pools[0]).toMatchObject({ usedMinor: 25000000, known: { source: 'mail' } });
    // someone else's account is never written to
    await standing.record(auth(friend), bank, { kind: 'balance', amountMinor: 1 }, at, 'mail');
    expect(await db.select().from(moneyPoints).where(eq(moneyPoints.amountMinor, 1))).toHaveLength(0);
  });

  it('a figure belongs to one account or one limit, and only to the person’s own', async () => {
    const both = await push(me, 'money.point', v7(), {
      accountId: bank,
      poolId: pool,
      at: NOW.toISOString(),
      amountMinor: 1,
      source: 'person',
    });
    expect(both.body.rejected).toHaveLength(1);
    const theirs = await push(friend, 'money.point', v7(), {
      accountId: bank,
      at: NOW.toISOString(),
      amountMinor: 1,
      source: 'person',
    });
    expect(theirs.body.rejected).toHaveLength(1);
    const theirPool = await push(friend, 'money.account', v7(), { name: 'Mine', kind: 'card', poolId: pool });
    expect(theirPool.body.rejected).toHaveLength(1);
    // nor read: the friend sees none of it
    const pulled = (await api(friend, 'GET', '/sync/pull?cursor=0')).body.changes as { entity: string }[];
    expect(pulled.filter((c) => /^money\.(pool|point|stable|expected)$/.test(c.entity))).toEqual([]);
    expect((await h.app.get(StandingService).of(friend.user.id, NOW)).anyKnown).toBe(false);
  });
});
