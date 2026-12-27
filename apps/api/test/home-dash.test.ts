import { Hlc, type SessionResponse, STARTING_SETTINGS } from '@orvyn/contracts';
import { and, eq } from 'drizzle-orm';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db } from '../src/db/db.module';
import { BriefOutside } from '../src/modules/brief/brief.outside';
import { BriefService } from '../src/modules/brief/brief.service';
import { HomeService } from '../src/modules/brief/home.service';
import { calendarGuests } from '../src/modules/calendar/calendar.schema';
import { ipoIssues } from '../src/modules/ipo/ipo.schema';
import { IpoService } from '../src/modules/ipo/ipo.service';
import { ScreensService } from '../src/modules/ipo/screens.service';
import { DaysService } from '../src/modules/money/days.service';
import { moneyTransactions } from '../src/modules/money/money.schema';
import { todayTasks } from '../src/modules/today/today.schema';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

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

const push = async (who: SessionResponse, entity: string, id: string, fields: Record<string, unknown>) => {
  const r = await call<any>(h, 'POST', '/sync/push', {
    token: who.accessToken,
    body: {
      mutations: [{ mutationId: v7(), entity, entityId: id, op: 'upsert', fields, hlc: clock.tick() }],
    },
  });
  // a rejected fixture must not pass as an empty one
  if (r.status >= 300 || r.body.rejected.length > 0) throw new Error(JSON.stringify(r.body));
};
const api = <T = any>(who: SessionResponse, method: string, path: string, body?: unknown) =>
  call<T>(h, method, path, { token: who.accessToken, body });
const get = async (who: SessionResponse) => {
  home.forget(who.user.id);
  return (await api(who, 'GET', '/home')).body;
};
const need = (v: any, id: string) => v.dash.needs.concat(v.dash.first ?? []).find((n: any) => n.id === id);
const act = (who: SessionResponse, id: string, body: Record<string, unknown>) =>
  api(who, 'POST', `/home/items/${encodeURIComponent(id)}/act`, body);

const card = v7();
const bank = v7();
const food = v7();
const review = v7();
const call1 = v7();
const late = v7();
const doc = v7();
const ids: Record<string, string> = {};
let ipoId = '';
let apps: { id: string; partner: { name: string } }[] = [];
const setNow = (ms: number) => {
  brief.now = () => ms;
  h.app.get(ScreensService).now = () => ms;
  h.app.get(DaysService).now = () => ms;
};

beforeAll(async () => {
  h = await startApp();
  db = h.app.get(DB);
  brief = h.app.get(BriefService);
  home = h.app.get(HomeService);
  outside = h.app.get(BriefOutside);
  outside.markets = async () => ({
    kind: 'markets',
    items: [{ name: 'Nifty 50', last: 24_312, changePct: 0.42 }],
    at: null,
  });
  outside.weather = async () => null;
  setNow(MORNING);
  me = (await signIn(h, OWNER)).body;
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'friend@example.test',
    entitlements: ['today'],
  });
  friend = (await signIn(h, 'friend@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
  await push(me, 'today.settings', me.user.id, { ...STARTING_SETTINGS, timeZone: 'Asia/Kolkata' });

  await push(me, 'today.event', review, {
    title: 'Design review',
    start: at(0, '11:00'),
    end: at(0, '12:00'),
    location: 'https://meet.google.com/abc-defg-hij',
    timeZone: 'Asia/Kolkata',
  });
  await db.insert(calendarGuests).values({
    eventId: review,
    ownerId: me.user.id,
    calendarId: v7(),
    names: ['Kabir Shah', 'Neha Joshi'],
  });
  await push(me, 'today.event', v7(), {
    title: 'Lunch',
    start: at(1, '13:00'),
    end: at(1, '14:00'),
    timeZone: 'Asia/Kolkata',
  });
  await push(me, 'today.task', call1, { title: 'Call the bank', dueAt: at(0, '20:30'), durationMin: 45 });
  await push(me, 'today.task', late, { title: 'Renew the lease', dueDate: day(-2) });
  await push(me, 'library.doc', doc, {
    kind: 'note',
    title: 'Passport',
    expiresOn: day(42),
    status: 'ready',
  });

  await push(me, 'money.category', food, { name: 'Food', kind: 'expense' });
  await push(me, 'money.budget', v7(), { categoryId: null, amountMinor: 3_000_000, from: TODAY.slice(0, 7) });
  await push(me, 'money.account', bank, {
    name: 'Blue bank',
    kind: 'bank',
    balanceMinor: 5_000_000,
    balanceAt: at(-9, '08:00'),
  });
  await push(me, 'money.account', card, {
    name: 'Yarra card',
    kind: 'card',
    creditLimitMinor: 10_000_000,
    balanceMinor: 0,
    balanceAt: at(-8, '08:00'),
    dueDay: Number(day(1).slice(8, 10)),
  });
  const pay = (f: Record<string, unknown>) =>
    push(me, 'money.transaction', v7(), { source: 'manual', reviewed: true, direction: 'debit', ...f });
  await pay({
    amountMinor: 184_200,
    occurredAt: at(-3, '10:00'),
    merchant: 'Nila store',
    accountId: card,
    categoryId: food,
  });
  await pay({
    amountMinor: 64_000,
    occurredAt: at(0, '09:00'),
    merchant: 'Kaveri cafe',
    accountId: bank,
    categoryId: food,
  });
  // a transfer is never spending (spec 0037)
  await pay({
    amountMinor: 900_000,
    occurredAt: at(0, '09:30'),
    merchant: 'Self',
    accountId: bank,
    transfer: true,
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
  await db.update(ipoIssues).set({ status: 'open', gmp: 27 }).where(eq(ipoIssues.id, ipoId));
  for (const [name, status] of [
    ['Meera Pillai', 'applied'],
    ['Arjun Rao', 'planned'],
  ] as const)
    ids[name] =
      (await api(me, 'POST', '/ipo/pool/partners', { name, way: 'ready', phone: '9000000001' })).body.id ??
      status;
  const round = (
    await api(me, 'POST', '/ipo/pool/rounds', { issueId: ipoId, partnerIds: Object.values(ids) })
  ).body;
  await api(me, 'PUT', `/ipo/pool/rounds/${round.id}/partners`, {
    partnerIds: [ids['Meera Pillai']],
    status: 'applied',
  });
  apps = (await api(me, 'GET', `/ipo/pool/rounds/${round.id}`)).body.applications;
  await push(friend, 'today.task', v7(), { title: 'Friend secret task', dueDate: TODAY });
});
afterAll(() => h.close());
const app = (name: string) => apps.find((a) => a.partner.name.startsWith(name))!.id;

describe('the dashboard (spec 0038)', () => {
  it('says the day, the money and the IPOs once, in the person’s own minutes', async () => {
    const { dash } = await get(me);
    expect(dash).toMatchObject({ nowMin: 630, hello: 'Good morning', evening: null });
    // what the budget leaves before today, over the days left; 640 went today
    const last = new Date(Date.UTC(D.getUTCFullYear(), D.getUTCMonth() + 1, 0)).getUTCDate();
    expect(dash.safe.spentMinor).toBe(64_000);
    expect(dash.safe.allowMinor).toBe(Math.floor((3_000_000 - 184_200) / (last - 9) / 1000) * 1000);
    expect(dash.next.event).toMatchObject({
      title: 'Design review',
      startMin: 660,
      endMin: 720,
      day: 0,
      people: ['Kabir Shah', 'Neha Joshi'],
      where: '',
    });
    expect(dash.tasks).toMatchObject({ done: 0, total: 2, overdue: 1 });
    expect(dash.tasks.rows.map((t: any) => [t.title, t.atMin, !!t.late])).toEqual([
      ['Call the bank', 1230, false],
      ['Renew the lease', null, true],
    ]);
    expect(dash.ipo).toMatchObject({ name: 'Acme', closesMin: 1020, closes: '17:00', applied: 1, of: 2 });
    expect(dash.ipo.gmpPct).toBeCloseTo(27);
    expect(dash.line).toMatchObject({ fromMin: 420, toMin: 1380 });
    expect(dash.line.meets.map((m: any) => m.title)).toEqual(['Design review']);
    expect(dash.line.focus).toMatchObject([{ title: 'Call the bank', startMin: 1230, endMin: 1275 }]);
    expect(dash.line.pins.map((p: any) => p.title)).toEqual(['Acme closes 17:00', 'Yarra card due tomorrow']);
    expect(dash.money).toMatchObject({
      spentMinor: 248_200,
      underMinor: null,
      usual: [],
      cats: [{ name: 'Food', minor: 248_200 }],
    });
    expect(dash.money.curve.slice(-4)).toEqual([184_200, 184_200, 184_200, 248_200]);
    expect(dash.desk.rows).toMatchObject([
      { name: 'Acme Robotics', state: 'Closes today 17:00', tone: 'bad' },
    ]);
    expect(dash.week.days).toHaveLength(7);
    expect(new Date(`${dash.week.days[0].date}T00:00:00Z`).getUTCDay()).toBe(1);
    expect(dash.glance).toMatchObject({
      market: { name: 'Nifty', changePct: 0.42 },
      doc: { title: 'Passport', days: 42 },
    });
  });

  it('a mandate comes first; Approved and Nudge are for my own people only', async () => {
    let v = await get(me);
    const id = `mandate:${app('Meera')}`;
    expect(v.dash.first).toMatchObject({
      id,
      title: 'Approve Meera’s mandate',
      meta: 'Acme · in your UPI app · closes 17:00',
      upi: true,
    });
    expect(need(v, `ipoapp:${app('Arjun')}`)).toMatchObject({
      title: 'Arjun · ₹15,000 pending',
      tone: 'bad',
      act: { kind: 'nudge' },
    });
    expect((await act(friend, id, { kind: 'approved' })).status).toBe(403);
    await api(me, 'PUT', `/admin/users/${friend.user.id}/entitlements`, {
      entitlements: ['today', 'ipo', 'money'],
    });
    const other = await act(friend, id, { kind: 'approved' });
    expect([403, 404]).toContain(other.status);
    expect([403, 404]).toContain((await act(friend, `ipoapp:${app('Arjun')}`, { kind: 'nudge' })).status);
    expect([403, 404]).toContain(
      (await act(friend, `due:card:${card}:${day(1)}`, { kind: 'mark_paid' })).status,
    );
    expect((await act(me, id, { kind: 'nudge' })).status).toBe(400);

    const nudge = await act(me, `ipoapp:${app('Arjun')}`, { kind: 'nudge' });
    expect(nudge.status).toBe(200);
    expect(nudge.body.href).toMatch(/^https:\/\/wa\.me\//);
    expect((await act(me, id, { kind: 'approved' })).status).toBe(200);
    v = await get(me);
    expect(need(v, id)).toBeUndefined();
    expect(v.dash.ipo).toMatchObject({ applied: 1, of: 2 });
  });

  it('Mark paid puts a due out of the way and makes no payment', async () => {
    const id = `due:card:${card}:${day(1)}`;
    expect(need(await get(me), id)).toMatchObject({
      title: 'Yarra card ₹1,842',
      when: 'Tomorrow',
      tone: 'warn',
      act: { kind: 'mark_paid' },
    });
    const count = async () =>
      (await db.select().from(moneyTransactions).where(eq(moneyTransactions.ownerId, me.user.id))).length;
    const before = await count();
    expect((await act(me, id, { kind: 'mark_paid' })).status).toBe(200);
    expect(await count()).toBe(before);
    const v = await get(me);
    expect(need(v, id)).toBeUndefined();
    // undone by the person whose it is, not by another
    await api(friend, 'POST', `/home/items/${id}/restore`);
    expect(need(await get(me), id)).toBeUndefined();
    expect((await api(me, 'POST', `/home/items/${id}/restore`)).status).toBe(200);
    expect(need(await get(me), id)).toBeDefined();
    await act(me, id, { kind: 'mark_paid' });
    expect(v.dash.line.pins.map((p: any) => p.kind)).toEqual(['ipo']);
  });

  it('the evening: what is left, tomorrow’s three, and closing the day', async () => {
    setNow(NIGHT);
    let v = await get(me);
    const e = v.dash.evening;
    expect(e).toMatchObject({ closed: false, filed: 2, tomorrow: { first: { atMin: 780, title: 'Lunch' } } });
    expect(e.left.map((t: any) => t.title)).toEqual(['Call the bank', 'Renew the lease']);
    expect(v.dash.next.event).toMatchObject({ title: 'Lunch', day: 1 });

    // not theirs, and not another person's
    expect((await api(friend, 'POST', `/home/left/${call1}`, { to: 'let_go' })).status).toBe(404);
    expect((await api(me, 'POST', `/home/left/${late}`, { to: 'let_go' })).status).toBe(200);
    const [gone] = await db.select().from(todayTasks).where(eq(todayTasks.id, late));
    expect(gone).toMatchObject({ skipped: true });

    const picks = (await get(me)).dash.evening.picks;
    expect(picks[0]).toMatchObject({ key: `task:${call1}`, on: true });
    expect((await api(me, 'POST', '/home/close', { picks: [`task:${call1}`, 'task:made-up'] })).body).toEqual(
      {
        ok: true,
        day: day(1),
      },
    );
    const [moved] = await db
      .select()
      .from(todayTasks)
      .where(and(eq(todayTasks.id, call1), eq(todayTasks.ownerId, me.user.id)));
    // tomorrow, at its own hour
    expect(moved!.dueAt!.toISOString()).toBe(at(1, '20:30'));
    v = await get(me);
    expect(v.dash.evening.closed).toBe(true);
    expect(v.dash.evening.left).toEqual([]);
    expect((await get(friend)).dash.evening.closed).toBe(false);
    setNow(MORNING);
    expect((await api(me, 'POST', '/home/close', { picks: [] })).status).toBe(400);
  });

  it('a person with only Today sees their own day and nothing of the rest', async () => {
    await api(me, 'PUT', `/admin/users/${friend.user.id}/entitlements`, { entitlements: ['today'] });
    const { dash } = await get(friend);
    expect(dash).toMatchObject({
      safe: null,
      ipo: null,
      money: null,
      desk: null,
      people: null,
      due: null,
      first: null,
    });
    expect(dash.tasks.rows).toMatchObject([{ title: 'Friend secret task' }]);
    expect(dash.next.event).toBeNull();
    expect(JSON.stringify(dash)).not.toMatch(/Yarra|Acme|Design review|Passport/);
  });
});
