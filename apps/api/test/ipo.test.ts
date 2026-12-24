import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Hlc, type SessionResponse } from '@orvyn/contracts';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IpoService } from '../src/modules/ipo/ipo.service';
import { MineService } from '../src/modules/ipo/mine.service';
import { PoolService } from '../src/modules/ipo/pool.service';
import { StandingService } from '../src/modules/money/standing.service';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

/** "Now" is 11:00 in Kolkata today. */
const real = new Date();
const ist = new Date(real.getTime() + 330 * 60_000);
const TODAY = ist.toISOString().slice(0, 10);
const NOW = Date.parse(`${TODAY}T05:30:00Z`);
const day = (n: number) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// ------------------------------------------------------------------ a fake IPO Guru
const big = {
  slug: 'mega-power-ipo',
  name: 'Mega Power',
  display_name: 'Mega Power Ltd',
  type: 'Mainboard',
  status: 'Open',
  open_date: TODAY,
  close_date: day(2),
  allotment_date: day(3),
  listing_date: day(5),
  price_band: '140-148',
  price_min: 140,
  price_max: 148,
  issue_size: 1000,
  lot_size: 101,
  min_investment: 14948,
  logo: 'https://www.ipoguru.in/storage/logos/mega-power.webp',
  gmp: { price: '40', updated_at: `${TODAY}T04:00:00Z`, subject_to_sauda: '1400,,19600' },
  subscription_total: 3.1,
  web_url: 'https://www.ipoguru.in/ipo/mega-power',
};
const small = {
  ...big,
  slug: 'tiny-foods-ipo',
  name: 'Tiny Foods',
  display_name: 'Tiny Foods Ltd',
  issue_size: 60,
  gmp: { price: '5', updated_at: `${TODAY}T04:00:00Z` },
};
// an SME IPO: off the desk until SME is switched on (spec 0016 A1)
const sme = {
  ...big,
  slug: 'kiddo-toys-sme-ipo',
  name: 'Kiddo Toys',
  display_name: 'Kiddo Toys',
  type: 'SME',
  issue_size: 40,
  lot_size: 1200,
  price_band: null,
  price_min: null,
  price_max: null,
  issue_price: '95',
  gmp: { price: '12', updated_at: `${TODAY}T04:00:00Z` },
};
let feedCalls: string[] = [];
const retail = 12.5;
let server: Server;
let feedUrl = '';

let h: Harness;
let me: SessionResponse;
let friend: SessionResponse;
let ipo: IpoService;
let pool: PoolService;
const api = <T = any>(who: SessionResponse, method: string, path: string, body?: unknown) =>
  call<T>(h, method, path, { token: who.accessToken, body });
const notes = async (kind?: string) =>
  ((await api(me, 'GET', '/notifications')).body.items as any[]).filter(
    (n) => n.module === 'ipo' && (!kind || n.kind === kind),
  );

beforeAll(async () => {
  server = createServer((req, res) => {
    feedCalls.push(req.url!);
    const send = (b: unknown) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(b));
    };
    if (req.headers['x-api-key'] !== 'test-key') {
      res.writeHead(401);
      return res.end();
    }
    const u = new URL(req.url!, 'http://x');
    if (u.pathname === '/ipos') return send({ data: [big, small, sme] });
    const m = /^\/ipos\/([\w-]+)$/.exec(u.pathname);
    if (m) {
      const base = m[1] === big.slug ? big : m[1] === sme.slug ? sme : small;
      return send({
        data: {
          ...base,
          timeline: { open_date: base.open_date, close_date: base.close_date, refund_date: day(4) },
          subscription_summary: {
            total: 3.1,
            qib: 1.2,
            nii: 4.4,
            retail,
            applications: 1_000_000,
            updated_at: `${TODAY}T05:00:00Z`,
          },
        },
      });
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  feedUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  h = await startApp([], {
    IPO_FEED: 'ipoguru',
    IPO_FEED_URL: feedUrl,
    IPO_FEED_KEY: 'test-key',
    IPO_FEED_DAILY_CALLS: '4',
    IPO_FEED_PER_MIN: '100',
  });
  ipo = h.app.get(IpoService);
  pool = h.app.get(PoolService);
  ipo.now = () => NOW;
  pool.now = () => NOW;
  me = (await signIn(h, OWNER)).body;
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'friend@example.test',
    entitlements: ['ipo'],
  });
  friend = (await signIn(h, 'friend@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
});
afterAll(async () => {
  await h.close();
  await new Promise<void>((r) => server.close(() => r()));
});

describe('the IPO desk (spec 0010 A)', () => {
  it('refreshes from the feed within the plan’s daily calls (AC1; spec 0016 AC2)', async () => {
    expect(await ipo.refresh()).toBe(6); // three new IPOs from one calendar call, then each one's details
    // the calendar + 3 details = 4 calls, the day's whole budget; mainboard details first
    expect(feedCalls.map((c) => c.split('?')[0])).toEqual([
      '/ipos',
      expect.stringMatching(/mega-power|tiny-foods/),
      expect.stringMatching(/mega-power|tiny-foods/),
      `/ipos/${sme.slug}`,
    ]);
    expect(feedCalls[0]).toBe('/ipos?months=2&limit=100');
    feedCalls = [];
    expect(await ipo.refresh()).toBe(0);
    expect(feedCalls).toEqual([]); // nothing left today, and the calendar is not due for 3 hours
  });

  it('shows GMP, subscription, odds and a verdict; the source is credited', async () => {
    const r = await api(me, 'GET', '/ipo/issues');
    expect(r.body.feed).toMatchObject({ name: 'IPO Guru', ready: true, credit: 'https://www.ipoguru.in' });
    const m = r.body.issues.find((i: any) => i.slug === big.slug);
    expect(m).toMatchObject({
      name: 'Mega Power Ltd',
      status: 'open',
      priceMax: 148,
      lotSize: 101,
      gmp: 40,
      estListingPrice: 188,
      refundDate: day(4),
      sourceUrl: 'https://www.ipoguru.in',
      // spec 0016: the four card figures and the rest of the calendar's facts
      issueSizeCr: 1000,
      minInvestment: 14948,
      gainPerLot: 4040,
      logo: 'https://www.ipoguru.in/storage/logos/mega-power.webp',
      sauda: 1400,
      decision: null,
    });
    // mainboard only, unless asked (spec 0016 AC1)
    expect(r.body.show).toBe('mainboard');
    expect(r.body.issues.some((i: any) => i.slug === sme.slug)).toBe(false);
    const all = (await api(me, 'GET', '/ipo/issues?type=all')).body.issues;
    expect(all.find((i: any) => i.slug === sme.slug)).toMatchObject({ type: 'sme', priceMax: 95 });
    expect(m.gmpPct).toBeCloseTo(27.03, 1);
    expect(m.subscription).toMatchObject({ retail: 12.5, qib: 1.2 });
    const odds = m.odds.find((o: any) => o.category === 'retail');
    expect(odds).toMatchObject({ minLots: 1, minAmount: 14948, basis: 'estimate', lotsOnOffer: 234_145 });
    expect(odds.chance).toBeCloseTo(0.08, 6);
    expect(m.verdict).toBe('GMP 27% · retail odds ~8%.');
  });

  it('figures typed by hand stay through refreshes and leave a history', async () => {
    const m = (await api(me, 'GET', '/ipo/issues')).body.issues.find((i: any) => i.slug === big.slug);
    await api(me, 'PUT', `/ipo/issues/${m.id}/figures`, {
      gmp: 52,
      subscription: { retail: 20, retailApplications: 2_341_450 },
    });
    await ipo.upsert({ ...(await import('../src/modules/ipo/feed')).IpoGuruFeed.issue(big as any) });
    const d = (await api(me, 'GET', `/ipo/issues/${m.id}`)).body;
    expect(d.gmp).toBe(52);
    expect(d.manual.sort()).toEqual(['gmp', 'subscription']);
    expect(d.odds[0]).toMatchObject({ basis: 'exact' });
    expect(d.odds[0].chance).toBeCloseTo(0.1, 6);
    expect(d.history.map((x: any) => [x.gmp, x.retail])).toEqual([
      [40, null],
      [40, 12.5],
      [52, 20],
    ]);
    await api(me, 'DELETE', `/ipo/issues/${m.id}/figures`);
  });

  it('notifies only what the settings let through, each once (AC3)', async () => {
    await api(me, 'PUT', '/ipo/settings', { minIssueSizeCr: 1000, types: ['mainboard'] });
    expect(await ipo.alert(me.user.id)).toBe(2); // the first GMP reading only sets the baseline
    const titles = (await notes('ipo')).map((n) => n.title).sort();
    expect(titles).toEqual(['Mega Power Ltd opens today', 'Mega Power Ltd: retail over 10×']);
    expect(titles.some((t) => t.includes('Tiny Foods'))).toBe(false); // ₹60 cr is below the ₹1,000 cr line
    expect(await ipo.alert(me.user.id)).toBe(0);
  });

  it('a starred IPO always passes; GMP moves ping past the threshold', async () => {
    const tiny = (await api(me, 'GET', '/ipo/issues')).body.issues.find((i: any) => i.slug === small.slug);
    await api(me, 'PUT', `/ipo/issues/${tiny.id}/star`, { on: true });
    await ipo.alert(me.user.id);
    expect((await notes('ipo')).some((n) => n.title === 'Tiny Foods Ltd opens today')).toBe(true);
    await api(me, 'PUT', `/ipo/issues/${tiny.id}/figures`, { gmp: 20 }); // 3% → 14%
    await ipo.alert(me.user.id);
    expect((await notes('ipo')).some((n) => n.title === 'Tiny Foods Ltd: GMP up to 14%')).toBe(true);
  });
});

describe('will you apply? (spec 0016 A5, AC3)', () => {
  const at = (d: string, hhmmIst: string) => {
    const [hh, mm] = hhmmIst.split(':').map(Number) as [number, number];
    return Date.parse(`${d}T00:00:00Z`) + (hh * 60 + mm - 330) * 60_000;
  };
  const taskRows = async () => {
    const latest = new Map<string, any>();
    for (const c of (await api(me, 'GET', '/sync/pull?cursor=0')).body.changes as any[])
      if (c.entity === 'today.task') latest.set(c.entityId, c);
    return [...latest.values()];
  };
  let mega: any;

  it('the desk remembers SME being switched on, on every device', async () => {
    const s = (await api(me, 'GET', '/ipo/settings')).body;
    expect(s).toMatchObject({ showSme: false, applyBy: '14:00' });
    expect(s.events).toContain('decide');
    await api(me, 'PUT', '/ipo/settings', { ...s, showSme: true });
    expect((await api(me, 'GET', '/ipo/issues')).body.show).toBe('all');
    await api(me, 'PUT', '/ipo/settings', { ...s, showSme: false });
  });

  it('“opens today” asks; I’ll apply makes one task, due on the close day at 2 pm, reminded that morning', async () => {
    const n = (await notes('ipo')).find((x) => x.title === 'Mega Power Ltd opens today');
    expect(n.actions.map((a: any) => a.id)).toEqual(['apply', 'skip']);
    expect(n.body).toContain('1 lot ₹14,948');
    expect((await api(me, 'POST', `/notifications/${n.id}/actions/apply`, {})).status).toBe(200);
    mega = (await api(me, 'GET', '/ipo/issues')).body.issues.find((i: any) => i.slug === big.slug);
    expect(mega.decision).toBe('applying');
    const t = (await taskRows()).find((c) => c.entityId === mega.taskId);
    expect(t.data).toMatchObject({
      title: 'Apply for Mega Power Ltd IPO',
      dueAt: new Date(at(day(2), '14:00')).toISOString(),
      tags: ['ipo'],
      priority: 3,
      reminders: [
        { kind: 'at', at: new Date(at(day(2), '09:30')).toISOString() },
        { kind: 'before', minutes: 30 },
      ],
    });
    // saying it again doesn't make a second task
    await api(me, 'PUT', `/ipo/issues/${mega.id}/decision`, { decision: 'applying' });
    expect((await taskRows()).filter((c) => c.data?.title === 'Apply for Mega Power Ltd IPO')).toHaveLength(
      1,
    );
  });

  it('the last day asks “applied?”; Applied ticks the task', async () => {
    ipo.now = () => at(day(2), '10:05');
    await ipo.alert(me.user.id);
    const n = (await notes('ipo')).find((x) => x.title === 'Last day for Mega Power Ltd — applied?');
    expect(n).toMatchObject({ priority: 'high' });
    expect(n.actions.map((a: any) => a.id)).toEqual(['applied', 'skip']);
    await api(me, 'POST', `/notifications/${n.id}/actions/applied`, {});
    const t = (await taskRows()).find((c) => c.entityId === mega.taskId);
    expect(t.data.completedAt).toEqual(expect.any(String));
  });

  it('allotment evening asks “did you get it?”; listing morning says what the lot may make', async () => {
    ipo.now = () => at(day(3), '18:10');
    await ipo.alert(me.user.id);
    const n = (await notes('ipo')).find(
      (x) => x.title === 'Mega Power Ltd: allotment is out — did you get it?',
    );
    expect(n.actions.map((a: any) => a.id)).toEqual(['allotted', 'missed']);
    await api(me, 'POST', `/notifications/${n.id}/actions/allotted`, {});
    ipo.now = () => at(day(5), '09:20');
    await ipo.alert(me.user.id);
    const l = (await notes('ipo')).find((x) => x.title === 'Mega Power Ltd lists today at 10 am');
    expect(l.body).toContain('+₹5,252 on your lot'); // GMP ₹52 (typed in earlier) × 101 shares
    expect((await api(me, 'GET', `/ipo/issues/${mega.id}`)).body.decision).toBe('allotted');
    ipo.now = () => NOW;
  });

  it('Skip removes the task; someone else can’t decide for me', async () => {
    const tiny = (await api(me, 'GET', '/ipo/issues')).body.issues.find((i: any) => i.slug === small.slug);
    const r = await api(me, 'PUT', `/ipo/issues/${tiny.id}/decision`, { decision: 'applying' });
    await api(me, 'PUT', `/ipo/issues/${tiny.id}/decision`, { decision: 'skipped' });
    const t = (await taskRows()).find((c) => c.entityId === r.body.taskId);
    expect(t.op === 'delete' || t.deleted === true || t.data === null).toBe(true);
    // the friend's own decision is theirs alone
    await api(friend, 'PUT', `/ipo/issues/${tiny.id}/decision`, { decision: 'applying' });
    expect((await api(me, 'GET', `/ipo/issues/${tiny.id}`)).body.decision).toBe('skipped');
  });
});

describe('the IPO Pool (spec 0010 B)', () => {
  let ravi: string, priya: string, amit: string;
  let meSrc: string, brother: string, card: string;
  let mega: any;
  let roundId: string;

  it('partners and sources; your own money is there from the start', async () => {
    const s = (await api(me, 'GET', '/ipo/pool/sources')).body;
    expect(s.map((x: any) => x.name)).toEqual(['Me']);
    meSrc = s[0].id;
    brother = (await api(me, 'POST', '/ipo/pool/sources', { name: 'Brother', kind: 'family', repay: true }))
      .body.id;
    card = (await api(me, 'POST', '/ipo/pool/sources', { name: 'HDFC card cash', kind: 'card', feePct: 2.5 }))
      .body.id;
    ravi = (
      await api(me, 'POST', '/ipo/pool/partners', { name: 'Ravi', share: { kind: 'percent', value: 25 } })
    ).body.id;
    priya = (
      await api(me, 'POST', '/ipo/pool/partners', { name: 'Priya', share: { kind: 'fixed', value: 500 } })
    ).body.id;
    amit = (await api(me, 'POST', '/ipo/pool/partners', { name: 'Amit', relation: 'cousin' })).body.id;
    expect((await api(me, 'GET', '/ipo/pool/partners')).body).toHaveLength(3);
  });

  it('money sent earlier stays as float; a card transfer records its fee (AC4, AC5)', async () => {
    // Ravi still holds ₹15,000 from an earlier IPO; Priya got ₹10,000 from Brother
    await api(me, 'POST', '/ipo/pool/ledger', {
      kind: 'fund',
      amount: 15000,
      sourceId: meSrc,
      partnerId: ravi,
    });
    await api(me, 'POST', '/ipo/pool/ledger', {
      kind: 'fund',
      amount: 10000,
      sourceId: brother,
      partnerId: priya,
    });
    mega = (await api(me, 'GET', '/ipo/issues')).body.issues.find((i: any) => i.slug === big.slug);
    expect(mega.pool).toMatchObject({ accounts: 3 });
    expect(mega.pool.cardCost).toBe(0); // the cheapest source is your own money

    const r = await api(me, 'POST', '/ipo/pool/rounds', {
      issueId: mega.id,
      partnerIds: [ravi, priya, amit],
    });
    roundId = r.body.id;
    const byName = (n: string) => r.body.applications.find((a: any) => a.partner.name === n);
    expect(byName('Ravi')).toMatchObject({ amountMinor: 1_494_800, holdsMinor: 1_500_000, needMinor: 0 });
    expect(byName('Priya')).toMatchObject({ holdsMinor: 1_000_000, needMinor: 494_800 });
    expect(byName('Amit')).toMatchObject({ holdsMinor: 0, needMinor: 1_494_800 });
    expect(r.body.toSendMinor).toBe(494_800 + 1_494_800);

    // Priya's top-up from you; Amit's from the card (2.5% = ₹373.70)
    await api(me, 'POST', '/ipo/pool/ledger', {
      kind: 'fund',
      amount: 4948,
      sourceId: meSrc,
      partnerId: priya,
      roundId,
    });
    const f = await api(me, 'POST', '/ipo/pool/ledger', {
      kind: 'fund',
      amount: 14948,
      sourceId: card,
      partnerId: amit,
      roundId,
    });
    expect(f.body.map((e: any) => [e.kind, e.amountMinor])).toEqual([
      ['fund', 1_494_800],
      ['cost', 37_370],
    ]);
    const after = (await api(me, 'GET', `/ipo/pool/rounds/${roundId}`)).body;
    expect(after.applications.every((a: any) => a.needMinor === 0)).toBe(true);
    expect(after.costsMinor).toBe(37_370);
  });

  it('partners confirm by their private link, and only see their own (AC6)', async () => {
    const link = (await api(me, 'POST', `/ipo/pool/partners/${ravi}/link`)).body;
    const token = link.url.split('/p/')[1];
    const page = (await call<any>(h, 'GET', `/pool-links/${token}`)).body;
    expect(page).toMatchObject({ partner: 'Ravi', holds: 15000, shareRule: { kind: 'percent', value: 25 } });
    expect(page.items).toHaveLength(1);
    expect(JSON.stringify(page)).not.toMatch(/Priya|Amit|Brother/);
    const appId = page.items[0].id;

    const priyaApp = (await api(me, 'GET', `/ipo/pool/rounds/${roundId}`)).body.applications.find(
      (a: any) => a.partner.name === 'Priya',
    );
    expect(
      (
        await call(h, 'POST', `/pool-links/${token}/applications/${priyaApp.id}`, {
          body: { action: 'applied' },
        })
      ).status,
    ).toBe(404);

    await call(h, 'POST', `/pool-links/${token}/applications/${appId}`, { body: { action: 'applied' } });
    expect((await notes('pool')).map((n) => n.title)).toContain('Ravi applied');
    const round = (await api(me, 'GET', `/ipo/pool/rounds/${roundId}`)).body;
    expect(round.applications.find((a: any) => a.partner.name === 'Ravi')).toMatchObject({
      status: 'applied',
      reportedBy: 'partner',
    });

    await api(me, 'DELETE', `/ipo/pool/partners/${ravi}/link`);
    expect((await call(h, 'GET', `/pool-links/${token}`)).status).toBe(404);
    expect((await call(h, 'GET', `/pool-links/not-a-real-token-at-all-xyz`)).status).toBe(404);
  });

  it('closing day: a nudge for accounts that haven’t applied', async () => {
    const at = ipo.now;
    ipo.now = () => Date.parse(`${day(2)}T05:30:00Z`);
    await ipo.alert(me.user.id);
    ipo.now = at;
    // Priya and Amit have money but no bid yet; Ravi applied, and his mandate is still to approve
    expect((await notes('pool')).map((n) => n.title)).toContain(
      '2 accounts haven’t applied · 1 mandate pending — Mega Power Ltd closes today',
    );
  });

  it('allotment, sale, shares by rule, settlement — and where the profit went (AC5)', async () => {
    const apps = (await api(me, 'GET', `/ipo/pool/rounds/${roundId}`)).body.applications;
    const app = (n: string) => apps.find((a: any) => a.partner.name === n);
    await api(me, 'PUT', `/ipo/pool/applications/${app('Priya').id}`, { status: 'applied' });
    await api(me, 'PUT', `/ipo/pool/applications/${app('Amit').id}`, { status: 'applied' });
    // Ravi and Priya get a lot; Amit doesn't (his ₹14,948 stays with him as float)
    await api(me, 'PUT', `/ipo/pool/applications/${app('Ravi').id}`, { allottedLots: 1 });
    await api(me, 'PUT', `/ipo/pool/applications/${app('Priya').id}`, { allottedLots: 1 });
    await api(me, 'PUT', `/ipo/pool/applications/${app('Amit').id}`, { status: 'not_allotted' });
    // sold at ₹180: 101 × ₹32 = ₹3,232 gain, less ₹20 charges = ₹3,212
    await api(me, 'PUT', `/ipo/pool/applications/${app('Ravi').id}`, { soldPrice: 180, saleCosts: 20 });
    await api(me, 'PUT', `/ipo/pool/applications/${app('Priya').id}`, { soldPrice: 180, saleCosts: 20 });
    const sold = (await api(me, 'GET', `/ipo/pool/rounds/${roundId}`)).body.applications;
    const s = (n: string) => sold.find((a: any) => a.partner.name === n);
    expect(s('Ravi')).toMatchObject({
      gainMinor: 321_200,
      shareMinor: 80_300,
      backMinor: 1_494_800 + 321_200 - 80_300,
    });
    expect(s('Priya')).toMatchObject({ gainMinor: 321_200, shareMinor: 50_000 });

    // Ravi sends everything back; Priya keeps the principal as float, sends the profit only
    await api(me, 'POST', `/ipo/pool/applications/${s('Ravi').id}/settle`, {
      returned: (1_494_800 + 321_200 - 80_300) / 100,
    });
    await api(me, 'POST', `/ipo/pool/applications/${s('Priya').id}/settle`, {
      returned: (321_200 - 50_000) / 100,
    });
    // you pay Brother back ₹5,000 of his ₹10,000
    await api(me, 'POST', '/ipo/pool/ledger', { kind: 'repay', amount: 5000, sourceId: brother });

    const sum = (await api(me, 'GET', '/ipo/pool/summary')).body;
    expect(sum).toMatchObject({
      gainMinor: 642_400,
      costsMinor: 37_370,
      sharesMinor: 130_300,
      netMinor: 642_400 - 37_370 - 130_300,
      owedMinor: 500_000,
      inSharesMinor: 0,
      sharesDueMinor: 0,
    });
    const pos = (n: string) => sum.partners.find((p: any) => p.name === n);
    // Ravi: 15,000 in − 17,357 back + 3,212 gain − 803 share = 52 paise short of zero → exactly 0 after rounding
    expect(pos('Ravi').cash).toBe(1_500_000 - 1_735_700 + 321_200 - 80_300);
    expect(pos('Priya').cash).toBe(1_494_800); // her principal, ready for the next IPO
    expect(pos('Amit').cash).toBe(1_494_800);
    expect(sum.sources.find((x: any) => x.name === 'Brother')).toMatchObject({
      given: 1_000_000,
      back: 500_000,
      owed: 500_000,
    });
    expect(sum.sources.find((x: any) => x.name === 'HDFC card cash')).toMatchObject({ fees: 37_370 });
  });

  it('nobody else sees any of it; without the module the server refuses (AC7)', async () => {
    expect((await api(friend, 'GET', '/ipo/pool/partners')).body).toEqual([]);
    expect((await api(friend, 'GET', `/ipo/pool/rounds/${roundId}`)).status).toBe(404);
    expect(
      (
        await api(friend, 'POST', '/ipo/pool/ledger', {
          kind: 'fund',
          amount: 1,
          sourceId: meSrc,
          partnerId: ravi,
        })
      ).status,
    ).toBe(404);
    expect((await api(friend, 'POST', `/ipo/pool/partners/${ravi}/link`)).status).toBe(404);
    const inv = await api(me, 'POST', '/admin/invites', {
      email: 'noipo@example.test',
      entitlements: ['today'],
    });
    const other = (await signIn(h, 'noipo@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
    expect((await api(other, 'GET', '/ipo/issues')).status).toBe(403);
  });
});

describe('the Pool as a roster: ask, track, close (spec 0018)', () => {
  let partners: Record<string, string>;
  let tiny: any;
  let roundId: string;
  const view = async () => (await api(me, 'GET', `/ipo/pool/rounds/${roundId}`)).body;
  const statusOf = (v: any, name: string) => v.roster.find((r: any) => r.partner.name === name)?.status;
  const put = (body: unknown, who = me) => api(who, 'PUT', `/ipo/pool/rounds/${roundId}/partners`, body);

  it('a round starts empty; people come in one by one or all at once, and move both ways with Undo (AC1)', async () => {
    const neha = await api(me, 'POST', '/ipo/pool/partners', {
      name: 'Neha Sharma',
      phone: '98765 43210',
      upi: 'neha@okhdfc',
    });
    partners = Object.fromEntries(
      ((await api(me, 'GET', '/ipo/pool/partners')).body as any[]).map((p) => [p.name, p.id]),
    );
    expect(partners['Neha Sharma']).toBe(neha.body.id);
    tiny = (await api(me, 'GET', '/ipo/issues')).body.issues.find((i: any) => i.slug === small.slug);
    const r = await api(me, 'POST', '/ipo/pool/rounds', { issueId: tiny.id, partnerIds: [] });
    expect(r.status).toBe(201);
    roundId = r.body.id;
    // everyone is on the roster, nobody in the round yet
    expect(r.body.roster.map((x: any) => [x.partner.name, x.status])).toEqual([
      ['Amit', null],
      ['Neha Sharma', null],
      ['Priya', null],
      ['Ravi', null],
    ]);
    expect(r.body.board.stages).toMatchObject({ not_asked: 0, asked: 0, will_apply: 0 });

    // one, then many
    await put({ partnerIds: [partners.Ravi], status: 'to_ask' });
    const many = await put({ partnerIds: [partners.Priya, partners.Amit], status: 'asked' });
    expect(many.body.board.stages).toMatchObject({ not_asked: 1, asked: 2 });
    // forward, forward, and back
    await put({ partnerIds: [partners.Ravi], status: 'planned' });
    let v = (await put({ partnerIds: [partners.Ravi], status: 'applied' })).body;
    const ravi = v.applications.find((a: any) => a.partner.name === 'Ravi');
    expect(ravi.history.map((h: any) => h.status)).toEqual(['to_ask', 'planned', 'applied']);
    expect(ravi.canUndo).toBe(true);
    v = (await api(me, 'POST', `/ipo/pool/applications/${ravi.id}/undo`)).body;
    expect(statusOf(v, 'Ravi')).toBe('planned');
    // straight to "can't this time" works too, and Undo returns from it
    await put({ partnerIds: [partners.Ravi], status: 'declined' });
    v = (await api(me, 'POST', `/ipo/pool/applications/${ravi.id}/undo`)).body;
    expect(statusOf(v, 'Ravi')).toBe('planned');

    // out of the round while nothing is recorded; not once money is
    v = (await api(me, 'DELETE', `/ipo/pool/rounds/${roundId}/partners/${partners.Amit}`)).body;
    expect(statusOf(v, 'Amit')).toBeNull();
    await put({ partnerIds: [partners.Amit], status: 'asked' });
    const meSrc = (await api(me, 'GET', '/ipo/pool/sources')).body[0].id;
    await api(me, 'POST', '/ipo/pool/ledger', {
      kind: 'fund',
      amount: 100,
      sourceId: meSrc,
      partnerId: partners.Priya,
      roundId,
    });
    expect(statusOf(await view(), 'Priya')).toBe('funded'); // money sent is a yes
    const no = await api(me, 'DELETE', `/ipo/pool/rounds/${roundId}/partners/${partners.Priya}`);
    expect(no.status).toBe(400);
    expect(no.body.error.code).toBe('has_money');

    // someone else can't touch it (rule 5)
    expect((await put({ partnerIds: [partners.Ravi], status: 'missed' }, friend)).status).toBe(404);
    expect((await api(friend, 'POST', `/ipo/pool/applications/${ravi.id}/undo`)).status).toBe(404);
  });

  it('WhatsApp in my words: templates with placeholders; asking moves them to Asked (AC3)', async () => {
    const t = (await api(me, 'GET', '/ipo/pool/templates')).body;
    expect(t.custom).toEqual([]);
    expect(t.placeholders).toContain('missedLast');
    const saved = await api(me, 'PUT', '/ipo/pool/templates', {
      ask: 'Hey {name}, {ipo}? {lots} lot(s), {amount}, by {closes}. UPI {upi}',
    });
    expect(saved.body.custom).toEqual(['ask']);
    const out = (
      await api(me, 'POST', `/ipo/pool/rounds/${roundId}/messages`, {
        partnerIds: [partners['Neha Sharma']],
        kind: 'ask',
      })
    ).body;
    expect(out[0].text).toMatch(
      /^Hey Neha, Tiny Foods Ltd\? 1 lot\(s\), ₹14,948(\.00)?, by 5 pm, .+\. UPI neha@okhdfc$/,
    );
    expect(out[0].url).toMatch(/^https:\/\/wa\.me\/919876543210\?text=Hey%20Neha/);
    expect(statusOf(await view(), 'Neha Sharma')).toBe('asked');
    // the apply message carries their private link
    const apply = (
      await api(me, 'POST', `/ipo/pool/rounds/${roundId}/messages`, {
        partnerIds: [partners.Ravi],
        kind: 'apply',
      })
    ).body;
    expect(apply[0].text).toContain('/p/');
    // my templates are mine; my round is mine
    expect((await api(friend, 'GET', '/ipo/pool/templates')).body.custom).toEqual([]);
    expect(
      (
        await api(friend, 'POST', `/ipo/pool/rounds/${roundId}/messages`, {
          partnerIds: [partners.Ravi],
          kind: 'ask',
        })
      ).status,
    ).toBe(404);
    // back to ORVYN's words
    expect((await api(me, 'PUT', '/ipo/pool/templates', { ask: null })).body.custom).toEqual([]);
  });

  it('at the close: yes-but-no-bid is missed, asked is no reply; one summary; next time they show (AC2)', async () => {
    await put({ partnerIds: [partners.Ravi], status: 'applied' });
    expect(await pool.closeDue(day(2), '16:30')).toBe(0); // not yet: bids close at 5 pm
    expect(await pool.closeDue(day(2), '17:05')).toBeGreaterThanOrEqual(1);
    expect(await pool.closeDue(day(2), '18:00')).toBe(0); // once
    const v = await view();
    expect(v.closed).toBe(true);
    expect(v.roster.map((x: any) => [x.partner.name, x.status])).toEqual([
      ['Amit', 'no_reply'],
      ['Neha Sharma', 'no_reply'],
      ['Priya', 'missed'],
      ['Ravi', 'applied'],
    ]);
    expect(v.board).toMatchObject({ applied: 1, mandates: 0, missed: ['Priya'], mandatePending: ['Ravi'] });
    const closed = (await notes('pool')).find((x) => x.title.startsWith('Tiny Foods Ltd closed'));
    expect(closed.title).toBe('Tiny Foods Ltd closed: 1 applied · 0 mandates · 3 missed');
    expect(closed.body).toBe('Missed: Priya. No reply: Amit, Neha Sharma. Mandate pending: Ravi.');

    // the next IPO: who missed last time shows, and the ask says so gently
    const next = (
      await api(me, 'POST', '/ipo/issues', {
        name: 'Next Steel',
        openDate: day(5),
        closeDate: day(7),
        priceMax: 100,
        lotSize: 150,
        issueSizeCr: 900,
      })
    ).body;
    const r2 = (await api(me, 'POST', '/ipo/pool/rounds', { issueId: next.id })).body;
    const rec = (name: string) => r2.roster.find((x: any) => x.partner.name === name).record;
    expect(rec('Priya')).toMatchObject({
      missedLast: true,
      lastMissed: 'Tiny Foods Ltd',
      missed: 1,
      applied: 1,
      of: 2,
    });
    expect(rec('Ravi')).toMatchObject({ missedLast: false, missed: 0, applied: 2, of: 2 });
    const ask = (
      await api(me, 'POST', `/ipo/pool/rounds/${r2.id}/messages`, {
        partnerIds: [partners.Priya],
        kind: 'ask',
      })
    ).body;
    expect(ask[0].text).toContain('Last time Tiny Foods Ltd slipped by');
  });
});

describe('people and ways of working; Plan it and Ask (spec 0035 §2, §9)', () => {
  const ids: Record<string, string> = {};
  const issue = async (name: string, closeDate = day(4)) =>
    (
      await api(me, 'POST', '/ipo/issues', {
        name,
        openDate: TODAY,
        closeDate,
        priceMax: 100,
        lotSize: 150,
        issueSizeCr: 500,
      })
    ).body;

  it('each partner has a way; the list goes Ready, Ask first, Quiet, Archived; old apps archive with active', async () => {
    for (const [name, way] of [
      ['Wren Ready', 'ready'],
      ['Wade Ask', 'ask'],
      ['Wes Quiet', 'quiet'],
      ['Wynn Gone', 'archived'],
    ] as const) {
      const r = await api(me, 'POST', '/ipo/pool/partners', {
        name,
        way,
        upi: `${name.split(' ')[0]!.toLowerCase()}@upi`,
      });
      expect(r.body).toMatchObject({ way, active: way !== 'archived' });
      ids[name] = r.body.id;
    }
    const list = (await api(me, 'GET', '/ipo/pool/partners')).body as any[];
    const ways = list.map((p) => p.way);
    expect(ways).toEqual(
      [...ways].sort(
        (a, b) =>
          ['ready', 'ask', 'quiet', 'archived'].indexOf(a) - ['ready', 'ask', 'quiet', 'archived'].indexOf(b),
      ),
    );
    expect(list.find((p) => p.name === 'Wren Ready').record).toMatchObject({
      asked: 0,
      answered: 0,
      noReplyRun: 0,
    });

    // an older app only knows `active`: false archives, true brings them back to Ask first
    await api(me, 'PUT', `/ipo/pool/partners/${ids['Wade Ask']}`, { name: 'Wade Ask', active: false });
    expect(
      (await api(me, 'GET', '/ipo/pool/partners')).body.find((p: any) => p.name === 'Wade Ask').way,
    ).toBe('archived');
    const back = await api(me, 'PUT', `/ipo/pool/partners/${ids['Wade Ask']}`, {
      name: 'Wade Ask',
      active: true,
    });
    expect(back.body.way).toBe('ask');
    // and an edit without `way` keeps Ready
    const kept = await api(me, 'PUT', `/ipo/pool/partners/${ids['Wren Ready']}`, {
      name: 'Wren Ready',
      upi: 'wren@upi',
    });
    expect(kept.body.way).toBe('ready');
  });

  it('Plan it: Ready at Will apply, Ask first at To ask, Quiet and Archived left out; what to send (AC3)', async () => {
    const lumen = await issue('Lumen Glass');
    // Wren already holds ₹5,000 of mine
    await api(me, 'POST', '/ipo/pool/ledger', { kind: 'adjust', amount: 5000, partnerId: ids['Wren Ready'] });
    const v = (await api(me, 'POST', '/ipo/pool/plan', { issueId: lumen.id })).body;
    const row = (n: string) => v.applications.find((a: any) => a.partner.name === n);
    expect(row('Wren Ready')).toMatchObject({
      status: 'planned',
      amountMinor: 1_500_000,
      holdsMinor: 500_000,
      needMinor: 1_000_000,
    });
    expect(row('Wade Ask').status).toBe('to_ask');
    expect(row('Wes Quiet')).toBeUndefined();
    expect(row('Wynn Gone')).toBeUndefined();
    expect(v.roster.find((r: any) => r.partner.name === 'Wren Ready').partner.way).toBe('ready');

    // planning again leaves whoever moved where they are
    await api(me, 'PUT', `/ipo/pool/rounds/${v.id}/partners`, {
      partnerIds: [ids['Wade Ask']],
      status: 'planned',
    });
    const again = (await api(me, 'POST', '/ipo/pool/plan', { issueId: lumen.id })).body;
    expect(again.id).toBe(v.id);
    expect(again.applications.find((a: any) => a.partner.name === 'Wade Ask').status).toBe('planned');
  });

  it('Ask and tell: one queue, Apply now for whoever will apply, Ask for the rest; asking moves them to Asked', async () => {
    const nova = await issue('Nova Rails');
    const v = (await api(me, 'POST', '/ipo/pool/plan', { issueId: nova.id })).body;
    const q = (await api(me, 'POST', `/ipo/pool/rounds/${v.id}/ask`)).body as any[];
    const of = (n: string) => q.find((m) => m.name === n);
    expect(of('Wren Ready').kind).toBe('apply');
    expect(of('Wade Ask').kind).toBe('ask');
    expect(of('Wes Quiet')).toBeUndefined();
    expect(of('Wade Ask').url).toMatch(/^https:\/\/wa\.me\//);
    const after = (await api(me, 'GET', `/ipo/pool/rounds/${v.id}`)).body;
    expect(after.applications.find((a: any) => a.partner.name === 'Wade Ask').status).toBe('asked');
    expect(after.applications.find((a: any) => a.partner.name === 'Wren Ready').status).toBe('planned');
  });

  it('three asks with no reply in a row: ORVYN suggests Quiet once; one tap agrees', async () => {
    const pid = (await api(me, 'POST', '/ipo/pool/partners', { name: 'Ziggy Silent', way: 'ask' })).body.id;
    for (const n of ['Hush One', 'Hush Two', 'Hush Three']) {
      const i = await issue(n, TODAY);
      const r = (
        await api(me, 'POST', '/ipo/pool/rounds', { issueId: i.id, partnerIds: [pid], status: 'asked' })
      ).body;
      expect(r.id).toBeTruthy();
      await pool.closeDue(TODAY, '17:05');
    }
    const z = (await api(me, 'GET', '/ipo/pool/partners')).body.find((p: any) => p.id === pid);
    expect(z.record).toMatchObject({ asked: 3, answered: 0, noReplyRun: 3 });
    expect(z.suggestQuiet).toBe(true);
    const sent = (await notes('pool')).filter(
      (x) => x.title === "Ziggy Silent hasn't replied to the last 3 asks",
    );
    expect(sent).toHaveLength(1);

    // the friend can't touch my partner
    expect((await api(friend, 'POST', `/ipo/pool/partners/${pid}/quiet`, { agree: true })).status).toBe(404);
    const q = await api(me, 'POST', `/ipo/pool/partners/${pid}/quiet`, { agree: true });
    expect(q.body).toMatchObject({ way: 'quiet', suggestQuiet: false });
  });

  it('“not now” is remembered until another no reply', async () => {
    const pid = (await api(me, 'POST', '/ipo/pool/partners', { name: 'Yara Busy', way: 'ready' })).body.id;
    for (const n of ['Busy One', 'Busy Two', 'Busy Three']) {
      const i = await issue(n, TODAY);
      await api(me, 'POST', '/ipo/pool/rounds', { issueId: i.id, partnerIds: [pid], status: 'asked' });
      await pool.closeDue(TODAY, '17:05');
    }
    const no = await api(me, 'POST', `/ipo/pool/partners/${pid}/quiet`, { agree: false });
    expect(no.body).toMatchObject({ way: 'ready', suggestQuiet: false });
  });

  it('contacts import: several at once, someone already there is skipped; only mine', async () => {
    const r = await api(me, 'POST', '/ipo/pool/partners/import', {
      people: [
        { name: 'Kiran Contact', phone: '+91 90000 11111' },
        { name: 'Kiran Again', phone: '90000-11111' },
        { name: 'Lata Contact', phone: '' },
      ],
    });
    expect(r.body).toEqual({ added: 2, skipped: 1 });
    const mine = (await api(me, 'GET', '/ipo/pool/partners')).body.map((p: any) => p.name);
    expect(mine).toEqual(expect.arrayContaining(['Kiran Contact', 'Lata Contact']));
    expect(mine).not.toContain('Kiran Again');
    const theirs = (await api(friend, 'GET', '/ipo/pool/partners')).body.map((p: any) => p.name);
    expect(theirs).not.toContain('Kiran Contact');
    // each one is a Money person too (spec 0035 §3)
    const people = (await api(me, 'GET', '/money/people')).body;
    expect(JSON.stringify(people)).toContain('Kiran Contact');
  });
});

describe('my application from the bank; cash from a card for IPOs (spec 0035 §6, §7)', () => {
  const clock = new Hlc('dev');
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
  const issue = async (name: string, priceMax = 100, lotSize = 150, who = me) =>
    (
      await api(who, 'POST', '/ipo/issues', {
        name,
        openDate: TODAY,
        closeDate: day(2),
        allotmentDate: day(3),
        priceMax,
        lotSize,
        issueSizeCr: 500,
      })
    ).body;
  const titles = async (who = me) =>
    ((await api(who, 'GET', '/notifications')).body.items as any[])
      .filter((n) => n.module === 'ipo')
      .map((n) => n.title as string);
  let bank = '';
  let hold = '';
  let nexa: any;

  it('an ASBA block SMS makes My application and Blocked for IPO; the release makes it Not allotted (AC5)', async () => {
    nexa = await issue('Nexa Industries');
    bank = await make(me, 'money.account', { name: 'Lumen Savings', kind: 'bank', last4: '1234' });
    hold = v7();
    // the phone read "Rs.15,000.00 has been blocked in your A/c XX1234 towards IPO application NEXA LTD"
    const at = new Date().toISOString();
    const r = await push(me, 'money.hold', hold, {
      accountId: bank,
      amountMinor: 1_500_000,
      label: 'NEXA LTD',
      state: 'blocked',
      at,
    });
    expect(r.body.rejected).toEqual([]);
    let v = (await api(me, 'GET', `/ipo/issues/${nexa.id}`)).body;
    expect(v.decision).toBe('applied');
    expect(v.hold).toMatchObject({ amountMinor: 1_500_000, state: 'blocked', accountName: 'Lumen Savings' });
    expect(await titles()).toContain('Nexa Industries: your application is in');

    // the same SMS read again changes nothing and says nothing twice
    await push(me, 'money.hold', hold, { accountId: bank, amountMinor: 1_500_000, label: 'NEXA LTD', at });
    expect((await titles()).filter((t) => t === 'Nexa Industries: your application is in')).toHaveLength(1);

    // the round shows Me with the blocked money
    const round = (await api(me, 'POST', '/ipo/pool/rounds', { issueId: nexa.id, partnerIds: [] })).body;
    expect(round.me).toMatchObject({
      decision: 'applied',
      hold: { state: 'blocked', amountMinor: 1_500_000 },
    });

    // released after the close: nothing allotted, and the money is free again
    await push(me, 'money.hold', hold, { state: 'released', endedAt: `${day(3)}T12:00:00Z` });
    v = (await api(me, 'GET', `/ipo/issues/${nexa.id}`)).body;
    expect(v.decision).toBe('not_allotted');
    expect(v.hold.state).toBe('released');
    expect(await titles()).toContain('Nexa Industries: not allotted');
  });

  it('the debit on allotment day makes it Allotted; it never goes back to Applied', async () => {
    const i = await issue('Pebble Mills', 200, 75);
    const id = await make(me, 'money.hold', {
      accountId: bank,
      amountMinor: 1_500_000,
      label: 'PEBBLE MILLS LIMITED',
      state: 'used',
      at: new Date().toISOString(),
      endedAt: new Date().toISOString(),
    });
    expect((await api(me, 'GET', `/ipo/issues/${i.id}`)).body.decision).toBe('allotted');
    await push(me, 'money.hold', id, { state: 'blocked' });
    expect((await api(me, 'GET', `/ipo/issues/${i.id}`)).body.decision).toBe('allotted');
  });

  it('with no name, whole lots of the one IPO open that day; otherwise it asks; Not this IPO takes it back', async () => {
    const q = await issue('Quartz Labs', 123, 77);
    const id = await make(me, 'money.hold', {
      accountId: bank,
      amountMinor: 2 * 947_100,
      state: 'blocked',
      at: new Date().toISOString(),
    });
    expect((await api(me, 'GET', `/ipo/issues/${q.id}`)).body.decision).toBe('applied');

    // ₹15,000 fits several IPOs open today: ORVYN can't tell, so it asks
    await make(me, 'money.hold', { amountMinor: 1_500_000, state: 'blocked', at: new Date().toISOString() });
    expect(await titles()).toContain('₹15,000 blocked for an IPO');

    // the friend can't touch my hold
    expect((await api(friend, 'POST', `/ipo/mine/holds/${id}/not-this`)).status).toBe(404);
    expect((await api(me, 'POST', `/ipo/mine/holds/${id}/not-this`)).status).toBe(204);
    const v = (await api(me, 'GET', `/ipo/issues/${q.id}`)).body;
    expect(v.decision).toBeNull();
    expect(v.hold).toBeNull();
    // read again, it is never put on Quartz Labs again
    await push(me, 'money.hold', id, { state: 'blocked' });
    expect((await api(me, 'GET', `/ipo/issues/${q.id}`)).body.decision).toBeNull();
    // the friend sees none of it
    expect((await api(friend, 'GET', `/ipo/issues/${nexa.id}`)).body).toMatchObject({
      decision: null,
      hold: null,
    });
  });

  it('card cash for IPOs: its cost is split over the rounds by what was sent; it stays card debt; idle cash is told (AC6)', async () => {
    const inv = await api(me, 'POST', '/admin/invites', {
      email: 'cashy@example.test',
      entitlements: ['ipo', 'money'],
    });
    const cashy = (await signIn(h, 'cashy@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
    const bankC = await make(cashy, 'money.account', { name: 'Tern Savings', kind: 'bank' });
    const card = await make(cashy, 'money.account', {
      name: 'Heron card',
      kind: 'card',
      creditLimitMinor: 10_000_000,
      balanceMinor: 0,
      balanceAt: ago(10),
      cashChargeBp: 200,
    });
    const tx = (f: Record<string, unknown>) =>
      make(cashy, 'money.transaction', { currency: 'INR', source: 'sms', ...f });
    const standing = h.app.get(StandingService);
    const before = (await standing.of(cashy.user.id)).onCardsMinor;
    const charge = await tx({
      amountMinor: 3_000_000,
      direction: 'debit',
      occurredAt: ago(4),
      accountId: card,
      merchant: 'Quickpay',
    });
    const arrival = await tx({
      amountMinor: 2_940_000,
      direction: 'credit',
      occurredAt: ago(4),
      accountId: bankC,
      merchant: 'Quickpay',
    });
    const g = await api(cashy, 'POST', '/money/cash', {
      chargeIds: [charge],
      arrivalIds: [arrival],
      purpose: 'ipo',
    });
    expect(g.body.costMinor).toBe(60_000);
    // the cash itself is card debt, like any other
    expect((await standing.of(cashy.user.id)).onCardsMinor - before).toBe(3_000_000);

    const [a, b] = [await issue('Alder Cost', 100, 100, cashy), await issue('Birch Cost', 100, 100, cashy)];
    const pa = (await api(cashy, 'POST', '/ipo/pool/partners', { name: 'Pia One', way: 'ready' })).body.id;
    const pb = (await api(cashy, 'POST', '/ipo/pool/partners', { name: 'Pax Two', way: 'ready' })).body.id;
    const ra = (await api(cashy, 'POST', '/ipo/pool/rounds', { issueId: a.id, partnerIds: [pa] })).body;
    const rb = (await api(cashy, 'POST', '/ipo/pool/rounds', { issueId: b.id, partnerIds: [pb] })).body;
    const self = (await api(cashy, 'GET', '/ipo/pool/sources')).body.find((x: any) => x.kind === 'self').id;
    for (const [pid, rid, amount] of [
      [pa, ra.id, 6000],
      [pb, rb.id, 3000],
    ] as const) {
      const f = { kind: 'fund', amount, partnerId: pid, roundId: rid, sourceId: self, at: ago(3) };
      expect((await api(cashy, 'POST', '/ipo/pool/ledger', f)).status).toBe(201);
    }
    const [va, vb] = [
      (await api(cashy, 'GET', `/ipo/pool/rounds/${ra.id}`)).body,
      (await api(cashy, 'GET', `/ipo/pool/rounds/${rb.id}`)).body,
    ];
    expect([va.cardCostMinor, vb.cardCostMinor]).toEqual([40_000, 20_000]);
    expect(va.netMinor).toBe(-40_000);
    const sum = (await api(cashy, 'GET', '/ipo/pool/summary')).body;
    expect(sum).toMatchObject({ cardCostMinor: 60_000, cardCostUnsplitMinor: 0 });

    // ₹29,400 arrived, ₹9,000 sent: ₹20,400 idle for 4 days
    const mine = h.app.get(MineService);
    mine.now = () => Date.now();
    expect(await mine.idle(cashy.user.id)).toBe(1);
    expect(await mine.idle(cashy.user.id)).toBe(0); // once
    expect(await titles(cashy)).toContain('₹20,400 is idle. Pay it back and save ₹408?');
    // only the owner can say what it was for
    expect((await api(me, 'POST', `/money/cash/${g.body.id}/purpose`, { purpose: null })).status).toBe(400);
    expect((await api(cashy, 'POST', `/money/cash/${g.body.id}/purpose`, { purpose: null })).status).toBe(
      204,
    );
    expect((await api(cashy, 'GET', `/ipo/pool/rounds/${ra.id}`)).body.cardCostMinor).toBe(0);
  });
});
