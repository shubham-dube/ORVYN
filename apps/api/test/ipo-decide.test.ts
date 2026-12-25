import type { SessionResponse } from '@orvyn/contracts';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db } from '../src/db/db.module';
import { AiService } from '../src/modules/ai/ai.service';
import type { FakeModel } from '../src/modules/ai/fake.model';
import { ipoIssues } from '../src/modules/ipo/ipo.schema';
import type { Fetch } from '../src/modules/ipo/sources';
import { SourcesService } from '../src/modules/ipo/sources.service';
import { call, type Harness, OWNER, signIn, startApp } from './harness';
import { fakeSources } from './ipo-sources.fixtures';

/** Decide (spec 0035 §8, AC7): sources, research, the estimate, Worth it and the month. Everything here is invented. */

const ist = new Date(Date.now() + 330 * 60_000);
const TODAY = ist.toISOString().slice(0, 10);
const MONTH = TODAY.slice(0, 7);
const day = (n: number) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** A one-page PDF with the given text, built by hand (offsets and all), for pdfjs to read. */
function pdf(text: string): Uint8Array {
  const esc = text.replace(/[\\()]/g, (c) => `\\${c}`);
  const stream = `BT /F1 12 Tf 40 760 Td (${esc}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

const asked: string[] = [];
let nseDown = false;
const json = (b: unknown) =>
  new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } });
const fakeFetch: Fetch = async (input) => {
  const u = new URL(String(input));
  asked.push(u.host + u.pathname);
  if (u.host === 'www.nseindia.com') {
    if (nseDown) return new Response('', { status: 403 });
    if (u.pathname === '/api/ipo-current-issue') return json(fakeSources.nseCurrent);
    if (u.pathname === '/api/ipo-active-category') return json(fakeSources.nseCategory);
    if (u.pathname === '/api/ipo-detail') return json(fakeSources.nseDetail);
  }
  if (u.host === 'www.sebi.gov.in' && u.pathname.endsWith('.pdf'))
    return new Response(
      pdf('NEXA INDUSTRIES LIMITED makes pumps. Revenue FY26 Rs 412 crore, profit Rs 38 crore.'),
    );
  if (u.host === 'www.sebi.gov.in') return new Response(fakeSources.sebi);
  if (u.host === 'www.investorgain.com')
    return new Response(
      fakeSources.investorgain([
        { '~ipo_name': 'Nexa Industries', 'Price (₹)': '140', '~gmp_percent_calc': '20.00' },
      ]),
    );
  if (u.host.startsWith('query1.finance.yahoo')) return json(fakeSources.yahoo);
  if (u.host === 'news.google.com') return new Response(fakeSources.rss);
  return new Response('', { status: 404 });
};

let h: Harness;
let db: Db;
let sources: SourcesService;
let fake: FakeModel;
let me: SessionResponse;
let friend: SessionResponse;
const api = <T = any>(who: SessionResponse, method: string, path: string, body?: unknown) =>
  call<T>(h, method, path, { token: who.accessToken, body });

beforeAll(async () => {
  h = await startApp([], { AI_PROVIDER: 'fake' });
  db = h.app.get(DB);
  sources = h.app.get(SourcesService);
  sources.http = fakeFetch;
  fake = h.app.get(AiService).model as FakeModel;
  me = (await signIn(h, OWNER)).body;
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'friend@example.test',
    entitlements: ['ipo'],
  });
  friend = (await signIn(h, 'friend@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
});
afterAll(() => h.close());

describe('decide: sources, research, estimate, worth it, the month (spec 0035 §8, AC7)', () => {
  let issue: any;

  it('without any source or AI, the desk still works on the figures (AC7)', async () => {
    issue = (
      await api(me, 'POST', '/ipo/issues', {
        name: 'Nexa Industries Ltd',
        openDate: day(0),
        closeDate: day(2),
        allotmentDate: day(3),
        priceMax: 140,
        lotSize: 100,
        issueSizeCr: 500,
      })
    ).body;
    await api(me, 'PUT', `/ipo/issues/${issue.id}/figures`, { gmp: 22 });
    for (const [name, way] of [
      ['Ravi', 'ready'],
      ['Priya', 'ready'],
      ['Amit', 'ask'],
    ] as const)
      await api(me, 'POST', '/ipo/pool/partners', { name, way, share: { kind: 'percent', value: 25 } });
    const d = (await api(me, 'GET', `/ipo/issues/${issue.id}`)).body;
    expect(d).toMatchObject({ gmp: 22, gmpSources: null, estimate: null, worth: null, research: null });
    expect(d.pool.accounts).toBe(3);
    expect(d.verdict).toContain('GMP 16%');
  });

  it('a refresh reads NSE, SEBI and a second GMP; the estimate follows; a source that fails is only skipped', async () => {
    nseDown = true;
    await sources.refresh(TODAY);
    let [row] = await db.select().from(ipoIssues).where(eq(ipoIssues.id, issue.id));
    expect(row!.nseSymbol).toBeNull();
    expect(row!.abridgedUrl).toBe('https://www.sebi.gov.in/sebi_data/commondocs/dec-2026/Nexa%20AP_p.pdf');
    nseDown = false;
    await sources.refresh(TODAY);
    [row] = await db.select().from(ipoIssues).where(eq(ipoIssues.id, issue.id));
    expect(row).toMatchObject({
      nseSymbol: 'NEXA',
      registrar: 'bigshare',
      // SEBI's RHP page came first (while NSE was down) and is kept
      rhpUrl: 'https://www.sebi.gov.in/filings/public-issues/dec-2026/nexa-industries-limited-rhp_1.html',
    });
    expect(row!.subscription).toMatchObject({ qib: 12.5, retail: 8.4, snii: 24.75, total: 13.1 });

    const d = (await api(me, 'GET', `/ipo/issues/${issue.id}`)).body;
    // ₹22 typed by me and ₹28 from Investorgain: the median is ₹25, and 6 points of ₹140 apart is flagged
    expect(d.gmpSources).toMatchObject({ median: 25, disagree: false });
    expect(d.gmpSources.sources.map((s: any) => [s.name, s.gmp])).toEqual([
      ['Typed by you', 22],
      ['Investorgain', 28],
    ]);
    expect(d.gmp).toBe(25);
    expect(d.estimate).toMatchObject({
      basis: 'prior',
      n: 0,
      inputs: { gmpPct: 17.9, qib: 12.5, retail: 8.4 },
    });
    expect(d.estimate.gainPct).toBeCloseTo(16.1, 1);
    expect(d.estimate.inputs.market5d).toBeCloseTo(((105 - 101) / 101) * 100, 1);
    // Worth it: me and three who'd be asked, two of them Ready; and what each number of accounts brings
    expect(d.worth.all.accounts).toBe(4);
    expect(d.worth.ready.accounts).toBe(3);
    expect(d.worth.steps.map((x: any) => x.n)).toEqual([1, 2, 3, 4]);
    expect(d.worth.steps[3].allotments).toBeCloseTo(d.worth.all.expectedAllotments, 1);
    expect(['all', 'ready']).toContain(d.worth.verdict);
    expect(d.worth.why).toMatch(/expected after costs|Ready only keeps/);
  });

  it('research: the prospectus and the news go to the AI as data; every line cites a listed source', async () => {
    fake.handlers['ipo.research'] = () => ({
      about: { text: 'Makes pumps.', src: 1 },
      financials: [{ year: 'FY26', revenueCr: 412, profitCr: 38, src: 1 }],
      valuation: { text: 'P/E 24 against peers at 30.', src: 1 },
      offer: { text: 'All fresh issue.', src: 1 },
      // a source that wasn't given: dropped
      anchors: { text: 'Big funds came in.', src: 9 },
      risks: [
        { text: 'One customer is 40% of sales.', src: 1 },
        { text: 'Made up.', src: 7 },
      ],
    });
    const r = await api(me, 'POST', `/ipo/issues/${issue.id}/research`);
    expect(r.status).toBe(200);
    expect(r.body.sources.map((s: any) => s.n)).toEqual([1, 2, 3]);
    expect(r.body.sources[0]).toMatchObject({ label: 'Abridged Prospectus (SEBI)' });
    expect(r.body.anchors).toBeNull();
    expect(r.body.risks).toEqual([{ text: 'One customer is 40% of sales.', src: 1 }]);
    const sent = fake.calls.filter((c) => c.task === 'ipo.research').at(-1)!.text;
    expect(sent).toContain('makes pumps');
    expect(sent).toContain('[2] Nexa Industries IPO opens today');
    const d = (await api(me, 'GET', `/ipo/issues/${issue.id}`)).body;
    expect(d.research.about).toEqual({ text: 'Makes pumps.', src: 1 });
    // the list stays light: no research there
    const list = (await api(me, 'GET', '/ipo/issues')).body.issues.find((i: any) => i.id === issue.id);
    expect(list.research).toBeUndefined();
    expect(list.worth).not.toBeNull();
  });

  it('Plan the month: the peak, the card cash to take before it and its cost, next to the expected profit', async () => {
    const m = (await api(me, 'GET', `/ipo/month?month=${MONTH}`)).body;
    expect(m.month).toBe(MONTH);
    const row = m.issues.find((i: any) => i.id === issue.id);
    expect(row).toMatchObject({ from: 'worth', openDate: day(0) });
    // retail minimum: 100 shares × ₹140 = ₹14,000 per account
    expect(row.needMinor).toBe(row.accounts * 1_400_000);
    expect(m.peakMinor).toBeGreaterThanOrEqual(row.needMinor);
    expect(m.peakDay).toBe(day(0) < `${MONTH}-01` ? `${MONTH}-01` : day(0));
    // nothing in hand yet: the whole peak is card cash, at the default 2 %
    expect(m.feePct).toBe(2);
    expect(m.cardCashMinor).toBe(m.peakMinor - m.haveMinor);
    expect(m.cardCostMinor).toBe(Math.round((m.cardCashMinor * 2) / 100));
    expect(m.cardCashBy).toBe(day(0));
    expect(m.profitMinor).toBe(row.profitMinor);
    expect(m.days.length).toBeGreaterThanOrEqual(28);
  });

  it('a round sets what goes in; someone else sees none of mine', async () => {
    const partners = (await api(me, 'GET', '/ipo/pool/partners')).body;
    await api(me, 'POST', '/ipo/pool/rounds', {
      issueId: issue.id,
      partnerIds: partners.slice(0, 2).map((p: any) => p.id),
      status: 'planned',
    });
    const m = (await api(me, 'GET', `/ipo/month?month=${MONTH}`)).body;
    expect(m.issues.find((i: any) => i.id === issue.id)).toMatchObject({
      from: 'round',
      accounts: 2,
      needMinor: 2_800_000,
    });
    const theirs = (await api(friend, 'GET', `/ipo/month?month=${MONTH}`)).body;
    expect(theirs.issues).toEqual([]);
    expect(theirs.peakMinor).toBe(0);
    // research is the issue's (public), and the friend's desk shows it without my pool
    const d = (await api(friend, 'GET', `/ipo/issues/${issue.id}`)).body;
    expect(d.research.about.text).toBe('Makes pumps.');
    expect(d.worth).toBeNull();
  });

  it('listed: the estimate is frozen, and judged against the listing price', async () => {
    await db
      .update(ipoIssues)
      .set({ status: 'listed', listingDate: TODAY, listingPrice: 165 })
      .where(eq(ipoIssues.id, issue.id));
    await sources.estimates(TODAY);
    const [row] = await db.select().from(ipoIssues).where(eq(ipoIssues.id, issue.id));
    expect(row!.estimate!.frozen).toBe(true);
    const before = row!.estimate!.gainPct;
    await sources.estimates(TODAY);
    const [again] = await db.select().from(ipoIssues).where(eq(ipoIssues.id, issue.id));
    expect(again!.estimate!.gainPct).toBe(before);
  });
});
