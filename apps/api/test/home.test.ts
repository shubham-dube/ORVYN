import { Hlc, type SessionResponse, STARTING_SETTINGS } from '@orvyn/contracts';
import { eq } from 'drizzle-orm';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db } from '../src/db/db.module';
import { BriefOutside } from '../src/modules/brief/brief.outside';
import { BriefService } from '../src/modules/brief/brief.service';
import { HomeService } from '../src/modules/brief/home.service';
import { dropItems } from '../src/modules/drop/drop.schema';
import { ipoIssues } from '../src/modules/ipo/ipo.schema';
import { IpoService } from '../src/modules/ipo/ipo.service';
import { call, type Harness, OWNER, signIn, sleep, startApp } from './harness';

let h: Harness;
let me: SessionResponse;
let friend: SessionResponse;
let brief: BriefService;
let home: HomeService;
let outside: BriefOutside;
let db: Db;
const clock = new Hlc('dev');

/** "Today" is the 10th of next month; 10:30 in Kolkata unless a test moves the clock. */
const real = new Date();
const D = new Date(Date.UTC(real.getUTCFullYear(), real.getUTCMonth() + 1, 10, 4, 0));
const day = (offset: number) => new Date(D.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
const TODAY = day(0);
const at = (offsetDays: number, hhmmIst: string) => {
  const [hh, mm] = hhmmIst.split(':').map(Number) as [number, number];
  return new Date(
    new Date(`${day(offsetDays)}T00:00:00Z`).getTime() + (hh * 60 + mm - 330) * 60_000,
  ).toISOString();
};
const MORNING = D.getTime() + 3_600_000; // 10:30 IST
const NIGHT = D.getTime() + 11.5 * 3_600_000; // 21:00 IST

const push = (who: SessionResponse, entity: string, id: string, fields: Record<string, unknown>) =>
  call<any>(h, 'POST', '/sync/push', {
    token: who.accessToken,
    body: {
      mutations: [{ mutationId: v7(), entity, entityId: id, op: 'upsert', fields, hlc: clock.tick() }],
    },
  });
const api = <T = any>(who: SessionResponse, method: string, path: string, body?: unknown) =>
  call<T>(h, method, path, { token: who.accessToken, body });
const get = async (who: SessionResponse) => (await api(who, 'GET', '/home')).body;
const item = (v: any, id: string) => [...v.needsYou, ...v.moreItems].find((i: any) => i.id === id);
const act = (who: SessionResponse, id: string, body: Record<string, unknown>) =>
  api(who, 'POST', `/home/items/${encodeURIComponent(id)}/act`, body);

let weatherCalls = 0;
const PUNE = { name: 'Pune, Maharashtra, India', lat: 18.52, lon: 73.86 };
const food = v7();
const airtel = v7();
const power = v7();
const netflix = v7();
const passport = v7();
const doc = v7();
const dropId = v7();
let ipoId = '';

beforeAll(async () => {
  h = await startApp();
  db = h.app.get(DB);
  brief = h.app.get(BriefService);
  brief.now = () => MORNING;
  home = h.app.get(HomeService);
  outside = h.app.get(BriefOutside);
  outside.markets = async () => ({
    kind: 'markets',
    items: [{ name: 'Nifty 50', last: 24_000, changePct: 0.4 }],
    at: null,
  });
  outside.weather = async (place) => {
    weatherCalls++;
    return {
      kind: 'weather',
      place: place.name.split(',')[0]!,
      now: 27,
      feels: 29,
      high: 31,
      low: 21,
      rain: 10,
      code: 1,
      sky: 'Partly cloudy',
      sunrise: '06:50',
      sunset: '18:01',
      advice: null,
      tomorrow: { high: 30, low: 20, rain: 60, code: 61, sky: 'Light rain' },
    };
  };
  me = (await signIn(h, OWNER)).body;
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'friend@example.test',
    entitlements: ['today'],
  });
  friend = (await signIn(h, 'friend@example.test', { invite: inv.body.link.split('/join/')[1] })).body;

  await push(me, 'today.settings', me.user.id, { ...STARTING_SETTINGS, timeZone: 'Asia/Kolkata' });
  await push(me, 'today.task', v7(), { title: 'Ship release notes', dueDate: TODAY, priority: 3 });
  await push(me, 'today.task', v7(), { title: 'Buy milk', dueDate: TODAY });
  await push(me, 'today.task', passport, { title: 'Renew passport', dueDate: day(-3) });
  await push(me, 'today.task', v7(), { title: 'Pack for the trip', dueDate: day(1) });
  await push(me, 'today.event', v7(), {
    title: 'Design review',
    start: at(0, '11:00'),
    end: at(0, '12:00'),
    location: 'https://meet.google.com/abc-defg-hij',
    timeZone: 'Asia/Kolkata',
  });
  await push(me, 'today.event', v7(), {
    title: 'Standup',
    start: at(1, '10:00'),
    end: at(1, '10:15'),
    timeZone: 'Asia/Kolkata',
  });
  await push(me, 'money.category', food, { name: 'Food', kind: 'expense' });
  await push(me, 'money.budget', v7(), { categoryId: null, amountMinor: 5_000_000, from: TODAY.slice(0, 7) });
  await push(me, 'money.transaction', v7(), {
    amountMinor: 45_000,
    occurredAt: at(0, '09:00'),
    merchant: 'Swiggy',
    source: 'sms',
    reviewed: false,
  });
  // what's due on Home: debts with a date (bills and repeating entries are gone, spec 0034 §10)
  await push(me, 'money.iou', airtel, {
    person: 'Meera',
    direction: 'i_owe',
    startedAt: at(0, '08:00'),
    amountMinor: 99_900,
    dueDate: day(1),
  });
  await push(me, 'money.iou', power, {
    person: 'Rohan',
    direction: 'i_owe',
    startedAt: at(0, '08:00'),
    amountMinor: 210_000,
    dueDate: TODAY,
  });
  await push(me, 'money.iou', netflix, {
    person: 'Kiran',
    direction: 'owed_to_me',
    startedAt: at(0, '08:00'),
    amountMinor: 64_900,
    dueDate: day(2),
  });
  await push(me, 'library.doc', doc, {
    kind: 'note',
    title: 'Car insurance',
    expiresOn: day(5),
    status: 'ready',
  });
  await db.insert(dropItems).values({
    id: dropId,
    ownerId: me.user.id,
    text: 'call the plumber tomorrow',
    status: 'proposed',
    proposal: { kind: 'task', title: 'Call the plumber', dueDate: day(1), why: 'You asked to be reminded' },
  });
  const ipo = await h.app.get(IpoService).addIssue({
    name: 'Acme Robotics',
    type: 'mainboard',
    openDate: day(-2),
    closeDate: TODAY,
    allotmentDate: null,
    listingDate: null,
    priceMin: null,
    priceMax: 100,
    lotSize: 150,
    issueSizeCr: 500,
  });
  ipoId = ipo.id;
  await db.update(ipoIssues).set({ status: 'open' }).where(eq(ipoIssues.id, ipoId));
  await push(friend, 'today.task', v7(), { title: 'Friend secret task', dueDate: day(-2) });
  home.reset();
});
afterAll(() => h.close());

describe('Home v2 (spec 0029)', () => {
  it('one living glance with the Brief off: line, live weather, day, money, week (AC2)', async () => {
    // no place yet: no weather; the Brief is off (the default) and Home still has its line
    let v = await get(me);
    expect(v.weather).toBeNull();
    expect(v.line).toMatch(/^In|things? needs? you/);
    expect(v.evening).toBe(false);
    expect(v.tomorrow).toBeNull();
    expect(v.generatedAt).toEqual(expect.any(String));
    expect(v.stale).toEqual([]);

    const saved = await api(me, 'PUT', '/home/settings', {
      cards: [{ id: 'money' }, { id: 'hero' }, { id: 'live', hidden: true }],
      place: PUNE,
    });
    expect(saved.status).toBe(200);
    v = await get(me);
    expect(v.weather).toMatchObject({ place: 'Pune', now: 27, sky: 'Partly cloudy' });
    // kept 30 minutes: built again, not fetched again
    const calls = weatherCalls;
    home.forget(me.user.id);
    await get(me);
    expect(weatherCalls).toBe(calls);

    expect(v.line).toBe(`${v.needsYou.length + v.more} things need you · next: Design review at 11:00`);
    expect(v.brief.line).toBe(v.line); // old clients read the same live line

    expect(v.day).toMatchObject({ tasksLeft: 3, done: 0, streak: 0 });
    expect(v.day.yourThree.map((t: any) => t.title)).toEqual([
      'Ship release notes',
      'Renew passport',
      'Buy milk',
    ]);
    expect(v.day.next).toMatchObject({
      title: 'Design review',
      joinUrl: 'https://meet.google.com/abc-defg-hij',
    });
    expect(v.day.current).toBeNull();
    expect(v.day.freeMin).toBeGreaterThan(400);
    expect(v.week).toHaveLength(7);
    expect(v.week[0]).toMatchObject({ date: TODAY, events: 1, busyMin: 60, tasks: 3 });
    expect(v.week[1]).toMatchObject({ date: day(1), events: 1, tasks: 1 });

    expect(v.money).toMatchObject({
      inHandMinor: null,
      spentTodayMinor: 45_000,
      monthSpentMinor: 45_000,
      budgetMinor: 5_000_000,
      toCheck: 1,
      nextDue: { title: 'Pay back Rohan', amountMinor: 210_000, dueDate: TODAY },
    });
    expect(v.badges).toMatchObject({ today: 3, money: 1, drop: 1, library: 1, ipo: 1 });
    expect(v.markets).toHaveLength(1);
  });

  it('every item has a stable id, a time and actions; nothing shows twice (§B, AC5)', async () => {
    const v = await get(me);
    const all = [...v.needsYou, ...v.moreItems];
    expect(new Set(all.map((i: any) => i.id)).size).toBe(all.length);
    expect(item(v, `due:iou:${power}`)).toMatchObject({
      kind: 'due',
      at: TODAY,
      urgency: 0,
      acts: [{ kind: 'remind_tomorrow' }, { kind: 'open' }],
    });
    expect(item(v, `due:iou:${netflix}`)).toMatchObject({ at: day(2), urgency: 1 });
    const pay = item(v, 'payments');
    expect(pay.acts[0]).toMatchObject({ kind: 'file_payment', txId: expect.any(String) });
    expect(pay.acts[0].suggestions.length).toBeGreaterThan(0);
    expect(item(v, `drop:${dropId}`)).toMatchObject({
      title: 'Call the plumber',
      acts: [{ kind: 'confirm_drop', label: 'Add task', proposal: 'task' }, { kind: 'open' }],
    });
    expect(item(v, `ipo:${ipoId}`)).toMatchObject({ acts: [{ kind: 'apply' }, { kind: 'open' }] });
    expect(item(v, `doc:${doc}`)).toMatchObject({ acts: [{ kind: 'remind' }, { kind: 'open' }] });
    expect(item(v, 'overdue')).toMatchObject({
      at: day(-3),
      acts: [{ kind: 'move_today' }, { kind: 'open' }],
    });
    // the old single action stays one release
    expect(item(v, 'overdue').act).toEqual({ label: 'Open', kind: 'open' });
    expect(item(v, `ipo:${ipoId}`).act).toEqual({ label: 'I’ll apply', kind: 'apply' });
    // an IPO in Needs you is not repeated in Live
    expect(v.ipos.map((i: any) => i.id)).not.toContain(ipoId);
    // urgent first
    const u = v.needsYou.map((i: any) => i.urgency);
    expect([...u].sort()).toEqual(u);
  });

  it('only my own, only my modules', async () => {
    const v = await get(friend);
    expect(v.money).toBeNull();
    expect(JSON.stringify(v)).not.toContain('Ship release notes');
    expect(item(v, 'overdue').line).toContain('Friend secret task');
    expect(v.ipos).toEqual([]);
    // a module they don't have: no acting on it
    expect((await act(friend, 'payments', { kind: 'file_payment', categoryId: food })).status).toBe(403);
    expect((await act(friend, `due:iou:${airtel}`, { kind: 'remind_tomorrow' })).status).toBe(403);
  });

  it('a slow source is answered stale from the last good value, in parallel (AC1)', async () => {
    await get(me); // warm: every source has a last good value
    const slow = () => sleep(3_000);
    const fast = outside.markets;
    const weather = outside.weather;
    outside.markets = async () => {
      await slow();
      return null;
    };
    home.forget(me.user.id);
    const t = Date.now();
    const v = await get(me);
    expect(Date.now() - t).toBeLessThan(600);
    expect(v.stale).toContain('markets');
    expect(v.markets).toEqual([{ name: 'Nifty 50', last: 24_000, changePct: 0.4 }]);

    // cold, with nothing to fall back on: cut at the budget, left out, still marked
    home.reset();
    outside.weather = async (p, tz) => {
      await slow();
      return weather(p, tz);
    };
    home.budgetMs = 300;
    const t2 = Date.now();
    const cold = await get(me);
    expect(Date.now() - t2).toBeLessThan(1_000);
    expect(cold.stale).toEqual(expect.arrayContaining(['markets', 'weather']));
    expect(cold.markets).toEqual([]);
    home.budgetMs = 4_000;
    outside.markets = fast;
    outside.weather = weather;
    home.reset();
  });

  it('a write of mine drops my cached Home at once', async () => {
    const before = await get(me);
    await push(me, 'today.task', v7(), { title: 'Another late one', dueDate: day(-1) });
    const after = await get(me);
    expect(after.generatedAt >= before.generatedAt).toBe(true);
    expect(item(after, 'overdue').title).toBe('2 tasks are overdue');
  });

  it('snooze hides an item until the time; dismiss for good; per person (AC3)', async () => {
    const id = `doc:${doc}`;
    const s = await api(me, 'POST', `/home/items/${encodeURIComponent(id)}/snooze`, {
      until: new Date(MORNING + 3_600_000).toISOString(),
    });
    expect(s.status).toBe(200);
    expect(item(await get(me), id)).toBeUndefined();
    brief.now = () => MORNING + 2 * 3_600_000;
    home.forget(me.user.id);
    expect(item(await get(me), id)).toBeDefined();
    brief.now = () => MORNING;
    home.forget(me.user.id);
    // no time: tomorrow 9:00
    const t = await api(me, 'POST', `/home/items/${encodeURIComponent(id)}/snooze`, {});
    expect(t.body.until).toBe(at(1, '09:00'));
    expect(
      (await api(me, 'POST', '/home/items/doc%3Ax/snooze', { until: new Date(0).toISOString() })).status,
    ).toBe(400);
    expect((await api(me, 'POST', '/home/items/nonsense%20id/dismiss')).status).toBe(400);
    // a count dismissed: gone for the rest of today only
    const d = await api(me, 'POST', '/home/items/overdue/dismiss');
    expect(d.body.until).toBe(at(1, '00:00'));
    expect(item(await get(me), 'overdue')).toBeUndefined();
    expect(item(await get(friend), 'overdue')).toBeDefined(); // their own list is theirs
    const r = await api(me, 'POST', `/home/items/${encodeURIComponent(`ipo:${ipoId}`)}/dismiss`);
    expect(r.body.until).toBeNull();
    expect(item(await get(me), `ipo:${ipoId}`)).toBeUndefined();
    await home.forgetStates([me.user.id]);
    home.forget(me.user.id);
  });

  it('acts in place, through the module that owns the thing', async () => {
    let v = await get(me);
    // payments: a category chip files the top one
    const pay = item(v, 'payments');
    expect((await act(me, 'payments', { kind: 'file_payment' })).status).toBe(400);
    expect((await act(me, 'payments', { kind: 'file_payment', categoryId: food })).status).toBe(200);
    // a debt's date: remind tomorrow (and out of sight till then); there's no Mark paid on Home
    expect((await act(me, `due:iou:${power}`, { kind: 'mark_paid' })).status).toBe(400);
    expect((await act(me, `due:iou:${power}`, { kind: 'remind_tomorrow' })).status).toBe(200);
    expect((await act(me, `due:iou:${airtel}`, { kind: 'remind_tomorrow' })).status).toBe(200);
    // drop: confirm the proposal
    const dr = await act(me, `drop:${dropId}`, { kind: 'confirm_drop' });
    expect(dr.status).toBe(200);
    expect(dr.body.ref).toMatch(/^today\.task:/);
    // ipo: I'll apply, then Applied
    expect((await act(me, `ipo:${ipoId}`, { kind: 'apply' })).body.ref).toEqual(expect.any(String));
    expect(item(await get(me), `ipo:${ipoId}`).acts[0].kind).toBe('applied');
    expect((await act(me, `ipo:${ipoId}`, { kind: 'applied' })).status).toBe(200);
    // expiring: a task to renew it
    const ex = await act(me, `doc:${doc}`, { kind: 'remind' });
    expect(ex.status).toBe(200);
    // overdue: all to today
    expect((await act(me, 'overdue', { kind: 'move_today' })).status).toBe(200);
    // the wrong act for a kind, or a thing that isn't mine
    expect((await act(me, 'overdue', { kind: 'mark_paid' })).status).toBe(400);
    expect((await act(me, `due:iou:${v7()}`, { kind: 'remind_tomorrow' })).status).toBe(404);
    expect((await act(me, `drop:${v7()}`, { kind: 'confirm_drop' })).status).toBe(404);
    // open is the client's own
    expect((await act(me, 'overdue', { kind: 'open' })).status).toBe(200);

    v = await get(me);
    const ids = [...v.needsYou, ...v.moreItems].map((i: any) => i.id);
    for (const gone of [
      'payments',
      `due:iou:${power}`,
      `due:iou:${airtel}`,
      `drop:${dropId}`,
      `ipo:${ipoId}`,
      `doc:${doc}`,
      'overdue',
    ])
      expect(ids).not.toContain(gone);
    expect(pay.acts[0].txId).toEqual(expect.any(String));
    expect(v.money.toCheck).toBe(0);
    // the two due today and the two overdue, now today (the renewal is due 3 days before, the plumber tomorrow)
    expect(v.day.tasksLeft).toBe(4);
    expect(v.week.slice(1, 3).map((d: any) => d.tasks)).toEqual([2, 1]);
    const tasks = (await api(me, 'GET', '/sync/pull?cursor=0')).body.changes.filter(
      (c: any) => c.entity === 'today.task' && c.entityId === passport,
    );
    expect(tasks.at(-1).fields?.dueDate ?? tasks.at(-1).data?.dueDate).toBe(TODAY);
  });

  it('turns to tomorrow after the evening switch (AC2)', async () => {
    brief.now = () => NIGHT;
    home.forget(me.user.id);
    const v = await get(me);
    expect(v.evening).toBe(true);
    expect(v.tomorrow).toMatchObject({
      date: day(1),
      firstEvent: { title: 'Standup' },
      weatherTomorrow: { high: 30, sky: 'Light rain' },
    });
    expect(v.tomorrow.tasksPlanned).toBeGreaterThanOrEqual(1);
    expect(v.line).toMatch(/^Tomorrow starts with Standup at 10:00/);
    // a later switch time: still today at 21:00
    await api(me, 'PUT', '/home/settings', { eveningAt: '22:00' });
    const later = await get(me);
    expect(later.evening).toBe(false);
    expect(later.tomorrow).toBeNull();
    brief.now = () => MORNING;
    home.forget(me.user.id);
  });

  it('settings: card order and hidden cards kept on the server, defaults for everyone else (AC4)', async () => {
    const mine = (await api(me, 'GET', '/home/settings')).body;
    expect(mine.eveningAt).toBe('22:00');
    const put = await api(me, 'PUT', '/home/settings', {
      cards: [
        { id: 'needsYou', hidden: false },
        { id: 'week', hidden: true },
      ],
      place: null,
      eveningAt: '19:30',
    });
    expect(put.status).toBe(200);
    expect((await api(me, 'GET', '/home/settings')).body).toEqual({
      cards: [
        { id: 'needsYou', hidden: false },
        { id: 'week', hidden: true },
      ],
      place: null,
      eveningAt: '19:30',
    });
    expect((await api(me, 'PUT', '/home/settings', { cards: [{ id: 'hero' }, { id: 'hero' }] })).status).toBe(
      400,
    );
    expect((await api(me, 'PUT', '/home/settings', { eveningAt: '25:00' })).status).toBe(400);
    expect((await api(me, 'PUT', '/home/settings', { cards: [{ id: 'nope' }] })).status).toBe(400);
    const theirs = (await api(friend, 'GET', '/home/settings')).body;
    expect(theirs.eveningAt).toBe('18:00');
    expect(theirs.cards).toHaveLength(8);
  });
});
