import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hlc, type SessionResponse, skipFields } from '@orvyn/contracts';
import type { TodayReview } from '@orvyn/today-plan';
import postgres from 'postgres';
import { v7 } from 'uuid';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RecurrenceService } from '../src/modules/today/recurrence.service';
import { RemindersService } from '../src/modules/today/reminders.service';
import { ReviewService } from '../src/modules/today/review.service';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

let h: Harness;
let me: SessionResponse;
let sql: ReturnType<typeof postgres>;
const clock = new Hlc('phone');
const NOW = new Date('2026-12-21T14:24:00+05:30').getTime(); // Monday
const iso = (t: number) => new Date(t).toISOString();
const DAY = 86_400_000;

const push = async (id: string, fields: Record<string, unknown>, s = me, op = 'upsert') => {
  const r = await call<any>(h, 'POST', '/sync/push', {
    token: s.accessToken,
    body: {
      mutations: [{ mutationId: v7(), entity: 'today.task', entityId: id, op, fields, hlc: clock.tick() }],
    },
  });
  expect(r.body.rejected).toEqual([]);
};
const task = async (id: string) =>
  ((await call<any>(h, 'GET', '/sync/pull?cursor=0', { token: me.accessToken })).body.changes as any[])
    .filter((c) => c.entityId === id)
    .at(-1).data;
const review = async (s = me) =>
  (await call<TodayReview>(h, 'GET', '/today/review', { token: s.accessToken })).body;
const week = async (s = me) => (await review(s)).ranges[0]!;

beforeAll(async () => {
  h = await startApp([], { PROCESS_ROLE: 'api' });
  for (const S of [RecurrenceService, RemindersService, ReviewService])
    h.app.get(S as never as any).now = () => NOW;
  me = (await signIn(h, OWNER, { platform: 'android' })).body;
  sql = postgres(h.env.DATABASE_URL, { max: 1 });
});
beforeEach(() => sql`truncate today_outcomes`);
afterAll(async () => {
  await sql.end();
  await h.close();
});

describe('how tasks ended (spec 0033)', () => {
  it('done any time on its day is on time, a day later is late, skipped is skipped', async () => {
    const [a, b, c] = [v7(), v7(), v7()];
    await push(a, { title: 'A', dueAt: '2026-12-21T09:00:00+05:30' });
    await push(a, { completedAt: iso(NOW) }); // five hours after its time, still its day
    await push(b, { title: 'B', dueDate: '2026-12-20' });
    await push(b, { completedAt: iso(NOW) });
    await push(c, { title: 'C', dueDate: '2026-12-21' });
    await push(c, skipFields(new Date(NOW), 'not_needed'));
    const r = await week();
    expect(r.tally).toEqual({ on_time: 1, late: 1, skipped: 1 });
    expect(r.reasons).toEqual([{ reason: 'not_needed', count: 1 }]);
    expect(await task(c)).toMatchObject({ skipped: true, skipReason: 'not_needed' });
  });

  it('reopening takes it back, also from a device that has never heard of skipping', async () => {
    const id = v7();
    await push(id, { title: 'A', dueDate: '2026-12-21' });
    await push(id, skipFields(new Date(NOW), 'forgot'));
    await push(id, { completedAt: null });
    expect(await task(id)).toMatchObject({ completedAt: null, skipped: false, skipReason: null });
    expect((await week()).total).toBe(0);
    await push(id, { completedAt: iso(NOW) });
    expect((await week()).tally).toEqual({ on_time: 1, late: 0, skipped: 0 });
  });

  it('every occurrence of a repeating task counts; skipping one closes only that one', async () => {
    const id = v7();
    await push(id, { title: 'Walk', dueDate: '2026-12-20', rrule: 'FREQ=DAILY' });
    await push(id, { completedAt: iso(NOW) }); // yesterday's, done today
    expect(await task(id)).toMatchObject({ dueDate: '2026-12-21', lastDoneAt: iso(NOW) });
    await push(id, skipFields(new Date(NOW), 'no_time'));
    const t = await task(id);
    expect(t).toMatchObject({ dueDate: '2026-12-22', completedAt: null, skipped: false, skipReason: null });
    expect((await week()).tally).toEqual({ on_time: 0, late: 1, skipped: 1 });
    // Undo puts the day back: only that occurrence reopens
    await push(id, { dueDate: '2026-12-21', completedAt: null, skipped: false, skipReason: null });
    expect((await week()).tally).toEqual({ on_time: 0, late: 1, skipped: 0 });
  });

  it('a skipped repeat is not "last done"', async () => {
    const id = v7();
    await push(id, { title: 'Walk', dueDate: '2026-12-21', rrule: 'FREQ=DAILY' });
    await push(id, skipFields(new Date(NOW), null));
    expect((await task(id)).lastDoneAt).toBeNull();
  });

  it('counts moves to a later day only, and a client can’t set the count', async () => {
    const id = v7();
    await push(id, { title: 'Renew', dueDate: '2026-12-19', moves: 40 });
    await push(id, { dueDate: '2026-12-21' });
    await push(id, { dueDate: null, dueAt: '2026-12-23T18:00:00+05:30' });
    await push(id, { dueAt: '2026-12-23T20:00:00+05:30' }); // the same day
    await push(id, { dueAt: '2026-12-22T20:00:00+05:30' }); // sooner
    await push(id, { title: 'Renew it', moves: 0 });
    expect((await task(id)).moves).toBe(2);
    // Undo of a move: back to the day before it, and the count with it
    await push(id, { dueAt: '2026-12-25T20:00:00+05:30' });
    await push(id, { dueAt: '2026-12-22T20:00:00+05:30', moves: 2 });
    expect((await task(id)).moves).toBe(2);
    expect((await review()).moved).toContainEqual({ taskId: id, title: 'Renew it', moves: 2 });
    // moving it didn't cost anything
    await push(id, { completedAt: iso(NOW) });
    expect((await week()).tally.on_time).toBe(1);
  });

  it('a deleted task keeps its place in the numbers', async () => {
    const id = v7();
    await push(id, { title: 'Old', dueDate: '2026-12-21' });
    await push(id, { completedAt: iso(NOW) });
    await push(id, {}, me, 'delete');
    expect((await week()).total).toBe(1);
  });

  it('is only ever my own', async () => {
    const id = v7();
    await push(id, { title: 'Mine', dueDate: '2026-12-21' });
    await push(id, { completedAt: iso(NOW) });
    const member = async (email: string, entitlements: string[]) => {
      const inv = await call<any>(h, 'POST', '/admin/invites', {
        token: me.accessToken,
        body: { email, entitlements },
      });
      return (await signIn(h, email, { invite: inv.body.link.split('/join/')[1] })).body as SessionResponse;
    };
    expect((await week(await member('friend@example.test', ['today']))).total).toBe(0);
    // without Today there is no Review
    const guest = await member('guest@example.test', ['chat']);
    expect((await call(h, 'GET', '/today/review', { token: guest.accessToken })).status).toBe(403);
    expect((await call(h, 'GET', '/today/review')).status).toBe(401);
  });

  it('refuses a reason that isn’t one', async () => {
    const r = await call<any>(h, 'POST', '/sync/push', {
      token: me.accessToken,
      body: {
        mutations: [
          {
            mutationId: v7(),
            entity: 'today.task',
            entityId: v7(),
            op: 'upsert',
            fields: { title: 'x', skipReason: 'lazy' },
            hlc: clock.tick(),
          },
        ],
      },
    });
    expect(r.body.rejected).toHaveLength(1);
  });
});

describe('the migration starts the Review with what is already done', () => {
  it('reads the day in the person’s zone, skips repeats and open tasks', async () => {
    const [late, ontime, open, repeat] = [v7(), v7(), v7(), v7()];
    // 00:30 on the 21st in India is still the 20th in UTC
    await push(late, { title: 'late', dueDate: '2026-12-20', timeZone: 'Asia/Kolkata' });
    await push(late, { completedAt: '2026-12-21T00:30:00+05:30' });
    await push(ontime, { title: 'on time', dueAt: '2026-12-20T08:00:00+05:30' });
    await push(ontime, { completedAt: '2026-12-20T23:00:00+05:30' });
    await push(open, { title: 'open', dueDate: '2026-12-20' });
    await push(repeat, { title: 'repeat', dueDate: '2026-12-01', rrule: 'FREQ=DAILY;COUNT=1' });
    await push(repeat, { completedAt: iso(NOW - DAY) });
    await sql`truncate today_outcomes`;
    const file = readFileSync(join(__dirname, '../drizzle/0037_today_review.sql'), 'utf8');
    await sql.unsafe(file.split('--> statement-breakpoint').at(-1)!);
    const rows = await sql`select task_id, outcome, closed_day, due_day, minute from today_outcomes
      where task_id in ${sql([late, ontime, open, repeat])} order by minute`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { task_id: late, outcome: 'late', closed_day: '2026-12-21', due_day: '2026-12-20', minute: 30 },
      { task_id: ontime, outcome: 'on_time', closed_day: '2026-12-20', due_day: '2026-12-20', minute: 480 },
    ]);
  });
});
