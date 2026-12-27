import { Hlc, type SessionResponse } from '@orvyn/contracts';
import { eq } from 'drizzle-orm';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db } from '../src/db/db.module';
import { ChecksService } from '../src/modules/ipo/checks.service';
import { ipoApplications, ipoIssues } from '../src/modules/ipo/ipo.schema';
import { captchaIn, type Fetch } from '../src/modules/ipo/registrars';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

/** The IPO screens (spec 0035 §12), the captcha and applying for someone else. Every name and PAN is invented. */
const PAN = 'ABCDE1234F';
const DAD = 'FGHIJ5678K';
const ist = new Date(Date.now() + 330 * 60_000);
const TODAY = ist.toISOString().slice(0, 10);
const day = (n: number) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

let h: Harness;
let db: Db;
let me: SessionResponse;
let friend: SessionResponse;
const clock = new Hlc('dev');
const api = <T = any>(who: SessionResponse, method: string, path: string, body?: unknown) =>
  call<T>(h, method, path, { token: who.accessToken, body });
const ids: Record<string, string> = {};
let open: any;
let closed: any;
let round: any;
let done: any;

// ------------------------------------------------------------------ a Skyline that wants its captcha
const page = (n: number) =>
  `<input type="hidden" name="csrf_token" value="t${n}"><img src="/captcha.php?r=${n}" alt="captcha"><input type="text" name="captcha_code">`;
const seen: { url: string; body: string; cookie: string }[] = [];
let pictures = 0;
const skyline: Fetch = async (input, init = {}) => {
  const u = new URL(String(input));
  if (!u.host.includes('skyline')) return new Response('', { status: 503 });
  const body = String(init.body ?? '');
  seen.push({ url: u.pathname, body, cookie: new Headers(init.headers).get('cookie') ?? '' });
  const html = (t: string, headers = {}) =>
    new Response(t, { headers: { 'content-type': 'text/html', ...headers } });
  if (u.pathname.endsWith('/ipo.php'))
    return html('<select><option value="3418">MERIDIAN CABLES LIMITED</option></select>', {
      'set-cookie': 'PHPSESSID=s1; Path=/',
    });
  if (u.pathname.endsWith('/captcha.php')) {
    pictures++;
    return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'content-type': 'image/png' } });
  }
  const b = new URLSearchParams(body);
  if (!b.get('action')) return html(page(1));
  if (b.get('captcha_code') !== '7KP2') return html(page(2));
  return html(
    `<table><tr><td>Shares Applied</td><td>100</td></tr><tr><td>Shares Allotted</td><td>${b.get('pan') === DAD ? 100 : 0}</td></tr></table>`,
  );
};

beforeAll(async () => {
  h = await startApp([], { PROCESS_ROLE: 'api', IPO_CHECKS: 'on' });
  db = h.app.get(DB);
  const checks = h.app.get(ChecksService);
  checks.http = skyline;
  checks.gap = 0;
  me = (await signIn(h, OWNER)).body;
  await api(me, 'POST', '/money/setup');
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'friend@example.test',
    entitlements: ['ipo', 'money'],
  });
  friend = (await signIn(h, 'friend@example.test', { invite: inv.body.link.split('/join/')[1] })).body;

  const issue = async (name: string, f: object) =>
    (
      await api(me, 'POST', '/ipo/issues', {
        name,
        priceMax: 150,
        lotSize: 100,
        issueSizeCr: 900,
        ...f,
      })
    ).body;
  open = await issue('Nexa Mobility', { openDate: day(-1), closeDate: day(1), listingDate: day(6) });
  closed = await issue('Meridian Cables', {
    openDate: day(-5),
    closeDate: day(-3),
    allotmentDate: TODAY,
    listingDate: day(2),
  });
  await db.update(ipoIssues).set({ registrar: 'skyline' }).where(eq(ipoIssues.id, closed.id));
  for (const [name, way, role] of [
    ['Ravi Kumar', 'ready', 'partner'],
    ['Sana Iqbal', 'ready', 'partner'],
    ['Dad', 'ask', 'partner'],
    ['Priya Shah', 'ask', 'partner'],
    ['Neha Joshi', 'ask', 'backer'],
    ['Nani', 'ask', 'checked'],
  ])
    ids[name!.split(' ')[0]!] = (await api(me, 'POST', '/ipo/pool/partners', { name, way, role })).body.id;
  const self = (await api(me, 'GET', '/ipo/pool/sources')).body[0].id;
  for (const k of ['Ravi', 'Sana'])
    await api(me, 'POST', '/ipo/pool/ledger', {
      kind: 'fund',
      amount: 15000,
      sourceId: self,
      partnerId: ids[k],
    });
  // Neha gave me 15,000 to apply for her
  await api(me, 'POST', '/ipo/pool/ledger', { kind: 'return', amount: 15000, partnerId: ids.Neha });
});
afterAll(() => h.close());

describe('the round and the desk', () => {
  it('Plan it leaves out backers and people only checked', async () => {
    round = (await api(me, 'POST', '/ipo/pool/plan', { issueId: open.id })).body;
    expect(round.applications.map((a: any) => a.partner.name).sort()).toEqual([
      'Dad',
      'Priya Shah',
      'Ravi Kumar',
      'Sana Iqbal',
    ]);
  });

  it('the round card counts me, says what each one needs, and who is not in it', async () => {
    await api(me, 'PUT', `/ipo/issues/${open.id}/decision`, { decision: 'applied' });
    await api(me, 'PUT', `/ipo/pool/rounds/${round.id}/partners`, {
      partnerIds: [ids.Ravi],
      status: 'applied',
    });
    await api(me, 'PUT', `/ipo/pool/rounds/${round.id}/partners`, {
      partnerIds: [ids.Dad],
      status: 'planned',
    });
    const c = (await api(me, 'GET', `/ipo/issues/${open.id}/round`)).body.round;
    expect(c.bar).toMatchObject({ people: 5, applied: 2, willApply: 2, toAsk: 1, out: 0, left: 3 });
    expect(c.bar.send).toMatchObject({ name: 'Dad', amountMinor: 1_500_000 });
    expect(c.rows.map((r: any) => r.name)).toEqual(['Me', 'Ravi Kumar', 'Priya Shah', 'Dad', 'Sana Iqbal']);
    expect(c.rows[1]).toMatchObject({
      chip: { text: 'Applied', tone: 'good' },
      sub: 'Ready · held ₹15,000 of yours',
    });
    expect(c.rows[3]).toMatchObject({ sendMinor: 1_500_000, sub: 'Holds ₹0 · needs ₹15,000' });
    expect(c.notIn).toEqual([{ partnerId: ids.Neha, name: 'Neha Joshi', why: 'backer' }]);
  });

  it('the desk: who holds what, the open IPO with its round, what is after bidding', async () => {
    const d = (await api(me, 'GET', '/ipo/desk')).body;
    expect(d.stats).toMatchObject({ withPeopleMinor: 3_000_000, withPeople: 2 });
    expect(d.iHold).toEqual([{ name: 'Neha Joshi', amountMinor: 1_500_000 }]);
    expect(d.issues[0]).toMatchObject({ name: 'Nexa Mobility', round: { id: round.id, people: 5 } });
    expect(d.issues[0].day).toBeGreaterThanOrEqual(1);
    // nobody applied to Meridian yet: nothing to follow there
    expect(d.after).toEqual([]);
    expect(d.month.days).toHaveLength(30);
    expect(d.month.from).toBe(TODAY);
  });

  it('someone applying on their own needs me once: OK, or someone else instead', async () => {
    const link = (await api(me, 'POST', `/ipo/pool/partners/${ids.Priya}/link`)).body.url.split('/p/')[1];
    const pg = (await call(h, 'GET', `/pool-links/${link}`)).body;
    const item = pg.items.find((x: any) => x.ipo === 'Nexa Mobility') ?? null;
    expect(item).toBeNull(); // not asked yet: nothing on their page
    await api(me, 'PUT', `/ipo/pool/rounds/${round.id}/partners`, {
      partnerIds: [ids.Priya],
      status: 'asked',
    });
    const app = (await call(h, 'GET', `/pool-links/${link}`)).body.items[0];
    await call(h, 'POST', `/pool-links/${link}/applications/${app.id}`, { body: { action: 'own' } });
    const need = (await api(me, 'GET', '/ipo/desk')).body.needs.find((n: any) => n.kind === 'own');
    expect(need).toMatchObject({ title: 'Priya is applying on their own', applicationId: app.id });
    expect((await api(friend, 'POST', `/ipo/pool/applications/${app.id}/own-ok`)).status).toBe(404);
    await api(me, 'POST', `/ipo/pool/applications/${app.id}/own-ok`);
    expect((await api(me, 'GET', '/ipo/desk')).body.needs.some((n: any) => n.kind === 'own')).toBe(false);
  });
});

describe('allotment day and the captcha', () => {
  it('finds a captcha only when its picture is on the same site', () => {
    expect(captchaIn(page(1), 'https://x.test/a')).toEqual({
      src: 'https://x.test/captcha.php?r=1',
      field: 'captcha_code',
    });
    expect(
      captchaIn(page(1).replace('/captcha.php', 'https://y.test/captcha.php'), 'https://x.test/a'),
    ).toBeNull();
    expect(captchaIn('<img src="/logo.png"><input name="pan">', 'https://x.test/a')).toBeNull();
  });

  it('a registrar that wants its captcha shows it to me; what I type brings the result', async () => {
    done = (
      await api(me, 'POST', '/ipo/pool/rounds', {
        issueId: closed.id,
        partnerIds: [ids.Ravi, ids.Dad, ids.Sana],
        status: 'planned',
      })
    ).body;
    await api(me, 'PUT', `/ipo/pool/rounds/${done.id}/partners`, {
      partnerIds: [ids.Ravi, ids.Dad, ids.Sana],
      status: 'applied',
    });
    await api(me, 'PUT', `/ipo/pool/partners/${ids.Ravi}/pan`, { pan: PAN });
    await api(me, 'PUT', `/ipo/pool/partners/${ids.Dad}/pan`, { pan: DAD });
    const a = (await api(me, 'POST', `/ipo/issues/${closed.id}/allotment`)).body;
    expect(a.rows.map((r: any) => [r.name, r.result.text, r.action])).toEqual([
      ['Dad', 'Needs a captcha', 'captcha'],
      ['Ravi Kumar', 'Needs a captcha', 'captcha'],
      ['Sana Iqbal', 'No PAN or number', 'ask'],
    ]);
    expect(a.registrarShort).toBe('Skyline');
    const needs = (await api(me, 'GET', '/ipo/desk')).body.needs;
    expect(needs.find((n: any) => n.kind === 'captcha')).toMatchObject({
      title: '2 allotments need you',
      count: 2,
    });
    expect(needs.find((n: any) => n.kind === 'no_id')).toMatchObject({ name: 'Sana' });

    const dad = a.needs.find((n: any) => n.name === 'Dad').applicationId;
    expect(
      (await api(friend, 'POST', `/ipo/issues/${closed.id}/captcha`, { applicationId: dad })).status,
    ).toBe(404);
    const c = (await api(me, 'POST', `/ipo/issues/${closed.id}/captcha`, { applicationId: dad })).body;
    expect(c.captcha.image).toMatch(/^data:image\/png;base64,/);
    // a wrong reading: the next picture, nothing decided
    const wrong = (
      await api(me, 'POST', `/ipo/issues/${closed.id}/captcha/answer`, { applicationId: dad, text: 'nope' })
    ).body;
    expect(wrong).toMatchObject({ wrong: true, check: null });
    expect(wrong.captcha.image).toMatch(/^data:image/);
    const right = (
      await api(me, 'POST', `/ipo/issues/${closed.id}/captcha/answer`, { applicationId: dad, text: '7KP2' })
    ).body;
    expect(right.check).toMatchObject({ state: 'found', allottedShares: 100 });
    // the same conversation: the site's cookie went with it, and the picture can't be answered twice
    expect(seen.at(-1)!.cookie).toContain('PHPSESSID=s1');
    expect(
      (await api(me, 'POST', `/ipo/issues/${closed.id}/captcha/answer`, { applicationId: dad, text: '7KP2' }))
        .status,
    ).toBe(400);
    expect(pictures).toBeGreaterThan(2);
  });

  it('then the screen says who got it and what happens to the money', async () => {
    const a = (await api(me, 'GET', `/ipo/issues/${closed.id}/allotment`)).body;
    expect(a).toMatchObject({ allotted: 1, of: 3, lots: 1, lotsMinor: 1_500_000, allottedNames: ['Dad'] });
    expect(a.rows[0]).toMatchObject({ checkedWith: 'PAN FGHIJ····K', money: 'Dad’s ₹15,000 is now 1 lot' });
    expect(JSON.stringify(a)).not.toContain(DAD);
    expect(a.money[0]).toMatchObject({ kind: 'shares', title: 'Dad holds 1 lot of yours' });
    // the friend sees the (public) IPO, and nobody of mine
    expect((await api(friend, 'GET', `/ipo/issues/${closed.id}/allotment`)).body.rows).toEqual([]);
    const after = (await api(me, 'GET', '/ipo/desk')).body.after;
    expect(after[0]).toMatchObject({
      name: 'Meridian Cables',
      sub: 'Allotment out today · checked 1 of 3',
      chip: { text: '1 allotted', tone: 'good' },
    });
  });
});

describe('applying for someone else (spec 0035 §3)', () => {
  it('the profit is theirs: never in my figures, and I hold it for them', async () => {
    const a = done.applications.find((x: any) => x.partner.id === ids.Sana);
    expect(
      (await api(friend, 'PUT', `/ipo/pool/applications/${a.id}/for`, { forPartnerId: ids.Neha })).status,
    ).toBe(404);
    expect(
      (await api(me, 'PUT', `/ipo/pool/applications/${a.id}/for`, { forPartnerId: ids.Sana })).status,
    ).toBe(400);
    await api(me, 'PUT', `/ipo/pool/applications/${a.id}/for`, { forPartnerId: ids.Neha });
    const s = (await api(me, 'GET', '/ipo/settle')).body;
    expect(s.chains).toEqual([
      expect.objectContaining({ from: 'Sana Iqbal', to: 'Neha Joshi', amountMinor: 1_500_000 }),
    ]);

    await api(me, 'PUT', `/ipo/pool/applications/${a.id}`, { allottedLots: 1 });
    await api(me, 'PUT', `/ipo/pool/applications/${a.id}`, { soldPrice: 180 });
    const r = (await api(me, 'GET', `/ipo/pool/rounds/${done.id}`)).body;
    expect(r.gainMinor).toBe(0);
    const list = (await api(me, 'GET', '/ipo/people')).body;
    // 15,000 of hers and her 3,000 gain; the gain sits with Sana
    expect(list.find((p: any) => p.name === 'Neha Joshi').balanceMinor).toBe(-1_800_000);
    expect(list.find((p: any) => p.name === 'Sana Iqbal').balanceMinor).toBe(1_800_000);
    // the same in Money
    const money = (await api(me, 'GET', '/money/people')).body;
    expect(money.find((p: any) => p.name === 'Neha Joshi').balanceMinor).toBe(-1_800_000);
    const book = (await api(me, 'GET', '/ipo/book')).body;
    expect(book.rows.find((x: any) => x.person === 'Sana Iqbal')).toMatchObject({
      forName: 'Neha Joshi',
      gainMinor: 300_000,
      netMinor: null,
      money: { text: 'To pay Neha' },
    });
    expect(book.totals.netMinor).toBe(0);
  });
});

describe('people and money with people', () => {
  it('the list says who they are; one page says what they hold and their record', async () => {
    const list = (await api(me, 'GET', '/ipo/people')).body;
    expect(list.find((p: any) => p.name === 'Nani')).toMatchObject({
      role: 'checked',
      sub: 'Application numbers only',
    });
    const p = (await api(me, 'GET', `/ipo/people/${ids.Ravi}`)).body;
    expect(p).toMatchObject({ row: { balanceMinor: 1_500_000 }, pan: 'ABCDE····F', stats: { applied: 2 } });
    expect(p.money[0]).toMatchObject({ title: 'Sent ₹15,000', amountMinor: 1_500_000 });
    expect(p.ipos).toHaveLength(2);
    expect((await api(friend, 'GET', `/ipo/people/${ids.Ravi}`)).status).toBe(404);
    expect((await api(friend, 'GET', '/ipo/people')).body).toEqual([]);
  });

  it('a bank SMS waits for me on the desk and in Money with people; filed, it can be undone', async () => {
    const tx = v7();
    await api(me, 'POST', '/sync/push', {
      mutations: [
        {
          mutationId: v7(),
          entity: 'money.transaction',
          entityId: tx,
          op: 'upsert',
          fields: {
            amountMinor: 1_500_000,
            direction: 'credit',
            occurredAt: new Date(Date.now() - 60_000).toISOString(),
            merchant: 'RAVI K',
            rawMerchant: 'RAVI K',
            source: 'sms',
            reviewed: false,
          },
          hlc: clock.tick(),
        },
      ],
    });
    let s: any;
    for (let i = 0; i < 40; i++) {
      s = (await api(me, 'GET', '/ipo/settle')).body;
      if (s.asks.length) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(s.asks[0]).toMatchObject({ txId: tx, title: '₹15,000 from RAVI K', yes: 'Ravi returned it' });
    expect(s.asks[0].sub).toContain('Ravi held ₹15,000');
    expect((await api(me, 'GET', '/ipo/desk')).body.needs[0]).toMatchObject({ kind: 'sms', txId: tx });
    expect((await api(friend, 'GET', '/ipo/settle')).body).toMatchObject({
      asks: [],
      everyone: [],
      filed: [],
    });

    await api(me, 'POST', '/money/people/answer', { txId: tx, personId: s.asks[0].personId });
    s = (await api(me, 'GET', '/ipo/settle')).body;
    expect(s.asks).toEqual([]);
    expect(s.filed[0]).toMatchObject({ txId: tx, said: 'Filed: back from Ravi' });
    expect(s.everyone.some((e: any) => e.name === 'Ravi Kumar')).toBe(false);
    expect((await api(friend, 'POST', `/money/people/undo/${tx}`)).status).toBe(404);
    expect((await api(me, 'POST', `/money/people/undo/${tx}`)).status).toBe(204);
    s = (await api(me, 'GET', '/ipo/settle')).body;
    expect(s.everyone.find((e: any) => e.name === 'Ravi Kumar').balanceMinor).toBe(1_500_000);
  });

  it('a person only checked joins the results as applying for themselves, outside my figures', async () => {
    await api(me, 'PUT', `/ipo/pool/partners/${ids.Nani}/pan`, { pan: 'KLMNO2468P' });
    await api(me, 'POST', `/ipo/issues/${closed.id}/allotment`);
    const [row] = await db.select().from(ipoApplications).where(eq(ipoApplications.partnerId, ids.Nani!));
    expect(row!.status).toBe('on_own');
    const a = (await api(me, 'GET', `/ipo/issues/${closed.id}/allotment`)).body;
    expect(a.rows.some((r: any) => r.name === 'Nani')).toBe(true);
    const c = (await api(me, 'GET', `/ipo/issues/${closed.id}/round`)).body.round;
    expect(c.rows.some((r: any) => r.name === 'Nani')).toBe(false);
  });
});
