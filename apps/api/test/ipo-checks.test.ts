import type { SessionResponse } from '@orvyn/contracts';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db } from '../src/db/db.module';
import { ChecksService } from '../src/modules/ipo/checks.service';
import { ipoChecks, ipoIssues, ipoPartners, ipoPoolSettings } from '../src/modules/ipo/ipo.schema';
import type { Fetch } from '../src/modules/ipo/registrars';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

/** Allotment checks against a fake Bigshare (spec 0035 §5, AC4). Every PAN here is invented. */
const RAVI = 'ABCDE1234F';
const PRIYA = 'FGHIJ5678K';
const AMIT = 'KLMNO2468P';
const MINE = 'ZYXWV9876U';
const ALL = [RAVI, PRIYA, AMIT, MINE];

const ist = new Date(Date.now() + 330 * 60_000);
const TODAY = ist.toISOString().slice(0, 10);
const day = (n: number) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

let h: Harness;
let db: Db;
let checks: ChecksService;
let me: SessionResponse;
let friend: SessionResponse;
const api = <T = any>(who: SessionResponse, method: string, path: string, body?: unknown) =>
  call<T>(h, method, path, { token: who.accessToken, body });

// ------------------------------------------------------------------ a fake Bigshare
const asked: { pan: string; host: string }[] = [];
const results: Record<string, unknown> = {
  [RAVI]: { Status: 'OK', APPLIED: '300', ALLOTED: '150', MatchCount: 1 },
  [PRIYA]: { Status: 'OK', APPLIED: '150', ALLOTED: 'NON-ALLOTTE', MatchCount: 1 },
  [MINE]: { Status: 'OK', APPLIED: '150', ALLOTED: '150', MatchCount: 1 },
};
const fakeBigshare: Fetch = async (input, init = {}) => {
  const u = new URL(String(input));
  if (u.host !== 'ipo.bigshareonline.com') return new Response('', { status: 503 });
  if (u.pathname === '/IPO_Status.html')
    return new Response(
      '<select id="ddlCompany"><option>--Select Company--</option><option value="701">NEXA INDUSTRIES LIMITED</option></select>',
    );
  const b = JSON.parse(String(init.body));
  asked.push({ pan: b.PanNo, host: u.host });
  const d = results[b.PanNo] ?? { Status: 'NOTFOUND', MatchCount: 0 };
  return new Response(JSON.stringify({ d }), { headers: { 'content-type': 'application/json' } });
};

beforeAll(async () => {
  h = await startApp([], { IPO_CHECKS: 'on' });
  db = h.app.get(DB);
  checks = h.app.get(ChecksService);
  checks.http = fakeBigshare;
  checks.gap = 0;
  me = (await signIn(h, OWNER)).body;
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'friend@example.test',
    entitlements: ['ipo'],
  });
  friend = (await signIn(h, 'friend@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
});
afterAll(() => h.close());

describe('allotment checks (spec 0035 §5, AC4)', () => {
  let issue: any;
  let round: any;
  const ids: Record<string, string> = {};
  const out: string[] = [];

  it('PANs are kept sealed and shown masked; a bad one is refused; Vault only keeps nothing', async () => {
    issue = (
      await api(me, 'POST', '/ipo/issues', {
        name: 'Nexa Industries Ltd',
        openDate: day(-3),
        closeDate: day(-1),
        allotmentDate: TODAY,
        priceMax: 100,
        lotSize: 150,
        issueSizeCr: 500,
      })
    ).body;
    await db.update(ipoIssues).set({ registrar: 'bigshare' }).where(eq(ipoIssues.id, issue.id));
    for (const name of ['Ravi', 'Priya', 'Amit', 'Neha'])
      ids[name] = (await api(me, 'POST', '/ipo/pool/partners', { name })).body.id;

    const r = await api(me, 'PUT', `/ipo/pool/partners/${ids.Ravi}/pan`, { pan: RAVI.toLowerCase() });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ id: ids.Ravi, pan: 'ABCDE····F', panVaultOnly: false });
    await api(me, 'PUT', `/ipo/pool/partners/${ids.Priya}/pan`, { pan: PRIYA });
    await api(me, 'PUT', `/ipo/pool/partners/${ids.Amit}/pan`, { pan: AMIT });
    expect((await api(me, 'PUT', `/ipo/pool/partners/${ids.Neha}/pan`, { pan: '1234567890' })).status).toBe(
      400,
    );
    // Amit keeps his PAN in the Vault only: the server forgets it
    const amit = await api(me, 'PUT', `/ipo/pool/partners/${ids.Amit}/pan`, { vaultOnly: true });
    expect(amit.body).toEqual({ id: ids.Amit, pan: null, panVaultOnly: true });
    expect((await api(me, 'PUT', '/ipo/pool/me/pan', { pan: MINE })).body).toEqual({
      pan: 'ZYXWV····U',
      panVaultOnly: false,
    });

    // at rest: sealed, never the PAN itself
    const rows = await db.select().from(ipoPartners).where(eq(ipoPartners.ownerId, me.user.id));
    const amitRow = rows.find((p) => p.id === ids.Amit)!;
    expect(amitRow.panEnc).toBeNull();
    for (const p of rows) for (const pan of ALL) expect(JSON.stringify(p)).not.toContain(pan);
    const [st] = await db.select().from(ipoPoolSettings).where(eq(ipoPoolSettings.ownerId, me.user.id));
    expect(st!.panEnc).toMatch(/^v1\./);
    expect(JSON.stringify(st)).not.toContain(MINE);
    // and never back out
    const people = await api(me, 'GET', '/ipo/pool/partners');
    for (const pan of ALL) expect(JSON.stringify(people.body)).not.toContain(pan);
    expect(people.body.find((p: any) => p.id === ids.Ravi)).toMatchObject({ panMask: 'ABCDE····F' });
    expect(JSON.stringify(people.body)).not.toContain('panEnc');
  });

  it('someone else can’t set or read them, or run my checks', async () => {
    expect((await api(friend, 'PUT', `/ipo/pool/partners/${ids.Ravi}/pan`, { pan: PRIYA })).status).toBe(404);
    expect((await api(friend, 'GET', '/ipo/pool/me/pan')).body).toEqual({ pan: null, panVaultOnly: false });
    round = (
      await api(me, 'POST', '/ipo/pool/rounds', {
        issueId: issue.id,
        partnerIds: [ids.Ravi, ids.Priya, ids.Amit, ids.Neha],
        status: 'planned',
      })
    ).body;
    await api(me, 'PUT', `/ipo/pool/rounds/${round.id}/partners`, {
      partnerIds: [ids.Ravi, ids.Priya, ids.Amit, ids.Neha],
      status: 'applied',
    });
    await api(me, 'PUT', `/ipo/issues/${issue.id}/decision`, { decision: 'applied' });
    expect((await api(friend, 'POST', `/ipo/pool/rounds/${round.id}/checks`)).status).toBe(404);
    expect((await api(friend, 'GET', `/ipo/pool/rounds/${round.id}/checks`)).status).toBe(404);
    const appId = round.applications[0].id;
    expect(
      (await api(friend, 'PUT', `/ipo/pool/applications/${appId}/number`, { applicationNo: 'X12345' }))
        .status,
    ).toBe(404);
  });

  it('before the allotment evening nothing is asked; from 18:00 everyone with a PAN is (AC4)', async () => {
    // the clock follows the times asked for, so the run doesn't depend on the real time of day
    checks.now = () => Date.parse(`${TODAY}T18:00:00+05:30`);
    expect(await checks.due(TODAY, '17:30')).toBe(0);
    expect(asked).toEqual([]);

    // PANs never reach the logs
    const write = process.stdout.write.bind(process.stdout);
    const ewrite = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((c: any, ...r: any[]) => (out.push(String(c)), write(c, ...r))) as any;
    process.stderr.write = ((c: any, ...r: any[]) => (out.push(String(c)), ewrite(c, ...r))) as any;
    try {
      expect(await checks.due(TODAY, '18:00')).toBe(1);
    } finally {
      process.stdout.write = write;
      process.stderr.write = ewrite;
    }
    // Ravi, Priya and me; Amit is Vault only, Neha has no PAN; only the registrar was asked
    expect(asked.map((a) => a.pan).sort()).toEqual([PRIYA, RAVI, MINE].sort());
    expect(new Set(asked.map((a) => a.host))).toEqual(new Set(['ipo.bigshareonline.com']));

    const view = (await api(me, 'GET', `/ipo/pool/rounds/${round.id}`)).body;
    const by = (n: string) => view.applications.find((a: any) => a.partner.name === n);
    expect(by('Ravi')).toMatchObject({
      status: 'allotted',
      allottedLots: 1,
      check: { state: 'found', source: 'bigshare', by: 'pan', appliedShares: 300, allottedShares: 150 },
    });
    expect(by('Priya')).toMatchObject({ status: 'not_allotted', allottedLots: 0, check: { state: 'found' } });
    expect(by('Amit')).toMatchObject({ status: 'applied', check: { state: 'vault_only' } });
    expect(by('Neha')).toMatchObject({ status: 'applied', check: { state: 'no_id' } });
    expect(by('Ravi').history.at(-1)).toMatchObject({ status: 'allotted', by: 'auto' });
    for (const pan of ALL) expect(JSON.stringify(view)).not.toContain(pan);

    const c = (await api(me, 'GET', `/ipo/pool/rounds/${round.id}/checks`)).body;
    expect(c).toMatchObject({
      registrar: 'bigshare',
      registrarName: 'Bigshare',
      statusPage: 'https://ipo.bigshareonline.com/IPO_Status.html',
      me: { pan: 'ZYXWV····U', check: { state: 'found', allottedShares: 150 } },
    });
    const mine = (await api(me, 'GET', `/ipo/issues/${issue.id}`)).body;
    expect(mine.decision).toBe('allotted');

    const all = (await api(me, 'GET', '/notifications')).body.items as any[];
    const n = all.find((x) => x.module === 'ipo' && x.title.startsWith('Nexa Industries Ltd:'));
    expect(n.title).toBe('Nexa Industries Ltd: 2 of 3 allotted 🎉');
    expect(n.body).toBe('Ravi 1 lot, You 1 lot');

    // nothing stored about a check holds a PAN, and no log line does
    const rows = await db.select().from(ipoChecks).where(eq(ipoChecks.ownerId, me.user.id));
    expect(rows.length).toBe(5);
    for (const pan of ALL) {
      expect(JSON.stringify(rows)).not.toContain(pan);
      expect(out.join('')).not.toContain(pan);
    }
  });

  it('known results aren’t asked again; an application number lets Neha be checked; by hand stays by hand', async () => {
    asked.length = 0;
    // 21:00 IST on allotment day, whatever the real time (now + 3 h crossed midnight late in the evening)
    const later = Date.parse(`${TODAY}T21:00:00+05:30`);
    checks.now = () => later;
    // nobody left that ORVYN can ask
    expect(await checks.due(TODAY, '21:00')).toBe(0);
    const neha = (await api(me, 'GET', `/ipo/pool/rounds/${round.id}`)).body.applications.find(
      (a: any) => a.partner.name === 'Neha',
    );
    expect(
      (await api(me, 'PUT', `/ipo/pool/applications/${neha.id}/number`, { applicationNo: 'BS0012345' })).body,
    ).toEqual({
      id: neha.id,
      applicationNo: 'BS0012345',
    });
    expect(await checks.due(TODAY, '21:00')).toBe(1);
    // asked by application number: Bigshare has no record
    expect(asked).toEqual([{ pan: '', host: 'ipo.bigshareonline.com' }]);
    const after = (await api(me, 'GET', `/ipo/pool/rounds/${round.id}`)).body.applications;
    expect(after.find((a: any) => a.partner.name === 'Neha')).toMatchObject({
      status: 'applied',
      applicationNo: 'BS0012345',
      check: { state: 'not_found', by: 'application' },
    });
    // within 2 hours: not again
    expect(await checks.due(TODAY, '21:30')).toBe(0);
    checks.now = Date.now;
  });

  it('Check allotment on the round page asks now', async () => {
    asked.length = 0;
    // past the 2-hour gap after the 21:00 check above, whatever the real time of day
    checks.now = () => Date.parse(`${TODAY}T23:30:00+05:30`);
    const r = await api(me, 'POST', `/ipo/pool/rounds/${round.id}/checks`);
    checks.now = Date.now;
    expect(r.status).toBe(200);
    expect(r.body.registrar).toBe('bigshare');
    expect(asked.map((a) => a.pan)).toEqual(['']);
  });
});
