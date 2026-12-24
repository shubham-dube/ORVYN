import { describe, expect, it } from 'vitest';
import {
  accuracy,
  change5d,
  combineGmp,
  estimate,
  fit,
  inputsOf,
  MIN_FIT,
  type Past,
  ridge,
} from '../src/modules/ipo/estimate';
import * as src from '../src/modules/ipo/sources';
import { worth } from '../src/modules/ipo/worth';
import { fakeSources } from './ipo-sources.fixtures';

/** The estimate, Worth it and the sources' readers (spec 0035 §8, ADR-0028). Names and figures are invented. */

const at = '2026-12-24T10:00:00Z';
const x = (gmpPct: number, qib = 10, retail = 5, market5d = 0) => ({ gmpPct, qib, retail, market5d });

describe('the estimate', () => {
  it('starts from the stated prior (GMP % × 0.9) and says so', () => {
    const m = fit([]);
    expect(m).toMatchObject({ basis: 'prior', n: 0, sigma: 8 });
    const e = estimate(m, x(30), 100, null, at)!;
    expect(e).toMatchObject({ gainPct: 27, basis: 'prior', listingPrice: 127 });
    // ±1.28 × 8 points
    expect(e.low).toBeCloseTo(16.8, 1);
    expect(e.high).toBeCloseTo(37.2, 1);
    expect(estimate(m, { ...x(0), gmpPct: null }, 100, null, at)).toBeNull();
  });

  it('fits on ORVYN’s own past IPOs once it has enough, and its range narrows with a good fit', () => {
    // listings that followed 0.8 × GMP + 2 × ln(1+QIB) exactly
    const past: Past[] = Array.from({ length: MIN_FIT + 8 }, (_, k) => {
      const inputs = x(k * 3, k + 1, 2, k % 3);
      return { inputs, actualPct: 0.8 * inputs.gmpPct + 2 * Math.log1p(inputs.qib) };
    });
    const m = fit(past);
    expect(m.basis).toBe('fitted');
    expect(m.n).toBe(past.length);
    const e = estimate(m, x(40, 20, 2, 1), 200, null, at)!;
    expect(e.gainPct).toBeCloseTo(0.8 * 40 + 2 * Math.log1p(20), 0);
    // never narrower than ±3 points
    expect(e.high - e.low).toBeGreaterThanOrEqual(6);
  });

  it('solves a small least-squares problem', () => {
    const X = [
      [1, 0],
      [1, 1],
      [1, 2],
    ];
    const b = ridge(X, [1, 3, 5], 0);
    expect(b[0]).toBeCloseTo(1, 6);
    expect(b[1]).toBeCloseTo(2, 6);
  });

  it('judges itself on frozen estimates: “last 20: within ±N%”', () => {
    expect(accuracy([{ estimatePct: 10, actualPct: 12 }])).toBeNull();
    const rows = Array.from({ length: 25 }, (_, k) => ({
      estimatePct: 20,
      actualPct: 20 + (k % 2 ? 6 : -6),
    }));
    expect(accuracy(rows)).toEqual({ n: 20, within: 6 });
  });

  it('GMP from more than one source: the median, flagged when they’re 5 points of the price apart', () => {
    const a = { name: 'IPO Guru', gmp: 20, at, url: null };
    const b = { name: 'Investorgain', gmp: 22, at, url: null };
    expect(combineGmp([a, b], 100)).toMatchObject({ median: 21, disagree: false });
    expect(combineGmp([a, { ...b, gmp: 30 }], 100)).toMatchObject({ median: 25, disagree: true });
    expect(combineGmp([a], 100)).toMatchObject({ median: 20, disagree: false });
    expect(inputsOf(21, 140, null, 1.234)).toEqual({ gmpPct: 15, qib: null, retail: null, market5d: 1.2 });
    expect(change5d([100, 100, 100, 100, 100, 110])).toBeCloseTo(10, 6);
    expect(change5d([100, 101])).toBeNull();
  });
});

describe('worth it', () => {
  const rule = { kind: 'percent' as const, value: 25 };
  it('expected profit for all and for Ready only; the verdict follows', () => {
    // 5 accounts, a 20 % chance, 100 shares at ₹100, 30 % gain → ₹3,000 a lot
    const w = worth({
      chance: 0.2,
      minShares: 100,
      price: 100,
      gainPct: 30,
      all: { accounts: 5, cardCost: 0, rules: Array(5).fill(rule) },
      ready: { accounts: 2, cardCost: 0, rules: Array(2).fill(rule) },
    })!;
    expect(w.all).toMatchObject({ accounts: 5, expectedAllotments: 1, gain: 3000 });
    // shares 25 % of ₹3,000 × 1 allotment = ₹750; sale 0.2 % of ₹13,000 = ₹26
    expect(w.all.costs).toBe(776);
    expect(w.verdict).toBe('all');
    // sending money to everyone costs more than it brings
    const dear = worth({
      chance: 0.2,
      minShares: 100,
      price: 100,
      gainPct: 30,
      all: { accounts: 5, cardCost: 3000, rules: [] },
      ready: { accounts: 2, cardCost: 0, rules: [] },
    })!;
    expect(dear.verdict).toBe('ready');
    const flat = worth({
      chance: 0.5,
      minShares: 100,
      price: 100,
      gainPct: -2,
      all: { accounts: 3, cardCost: 0, rules: [] },
      ready: { accounts: 1, cardCost: 0, rules: [] },
    })!;
    expect(flat).toMatchObject({ verdict: 'skip', why: 'The estimate says it may list flat or lower.' });
    expect(
      worth({
        chance: null,
        minShares: 1,
        price: 1,
        gainPct: 1,
        all: { accounts: 1, cardCost: 0, rules: [] },
        ready: { accounts: 0, cardCost: 0, rules: [] },
      }),
    ).toBeNull();
  });
});

// ------------------------------------------------------------------ fake sources

const json = (b: unknown) =>
  new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } });
const fakeFetch: src.Fetch = async (input) => {
  const u = new URL(String(input));
  if (u.pathname === '/api/ipo-current-issue') return json(fakeSources.nseCurrent);
  if (u.pathname === '/api/ipo-active-category') return json(fakeSources.nseCategory);
  if (u.pathname === '/api/ipo-detail') return json(fakeSources.nseDetail);
  if (u.host === 'www.sebi.gov.in') return new Response(fakeSources.sebi);
  if (u.host === 'www.investorgain.com')
    return new Response(
      fakeSources.investorgain([
        { '~ipo_name': 'Nexa Industries', 'Price (₹)': '140', '~gmp_percent_calc': '15.00' },
      ]),
    );
  if (u.host.startsWith('query1.finance.yahoo')) return json(fakeSources.yahoo);
  if (u.host === 'news.google.com') return new Response(fakeSources.rss);
  return new Response('', { status: 404 });
};

describe('the sources’ readers', () => {
  it('NSE: issues taking bids, times subscribed by category, the registrar and the RHP', async () => {
    const cur = await src.nseCurrent(fakeFetch);
    expect(src.nseMatch(cur, 'Nexa Industries Ltd')?.symbol).toBe('NEXA');
    expect(await src.nseSubscription(fakeFetch, 'NEXA')).toMatchObject({
      qib: 12.5,
      nii: 20.25,
      bnii: 18,
      snii: 24.75,
      retail: 8.4,
      total: 13.1,
    });
    expect(await src.nseFacts(fakeFetch, 'NEXA', 'EQ')).toEqual({
      registrar: 'Bigshare Services Private Limited',
      rhpUrl: 'https://nsearchives.nseindia.com/content/ipo/RHP_NEXA.zip',
      anchorUrl: null,
    });
  });

  it('SEBI: the RHP page and its Abridged Prospectus', async () => {
    const f = src.sebiMatch(await src.sebiFilings(fakeFetch), 'NEXA INDUSTRIES LTD');
    expect(f).toEqual({
      name: 'Nexa Industries Limited',
      rhpPage: 'https://www.sebi.gov.in/filings/public-issues/dec-2026/nexa-industries-limited-rhp_1.html',
      abridged: 'https://www.sebi.gov.in/sebi_data/commondocs/dec-2026/Nexa%20AP_p.pdf',
    });
  });

  it('Investorgain: GMP % from the page’s data, in ₹ at the price', async () => {
    const g = src.igMatch(await src.investorgain(fakeFetch), 'Nexa Industries Limited');
    expect(g).toEqual({ name: 'Nexa Industries', price: 140, gmpPct: 15, gmp: 21 });
  });

  it('the Nifty and the news', async () => {
    expect(change5d(await src.niftyCloses(fakeFetch))).toBeCloseTo(((105 - 101) / 101) * 100, 6);
    expect(await src.news(fakeFetch, 'Nexa Industries Limited')).toEqual([
      {
        title: 'Nexa Industries IPO opens today',
        source: 'Example News',
        url: 'https://example.test/a',
        at: 'Mon, 21 Dec 2026 06:00:00 GMT',
      },
      { title: 'Nexa IPO: what & why', source: 'Other', url: 'https://example.test/b', at: null },
    ]);
  });
});
