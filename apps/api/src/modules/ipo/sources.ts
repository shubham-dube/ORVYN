import type { IpoSubscription } from '@orvyn/contracts';
import { type Company, findCompany } from './registrars';

/**
 * Reading the public sources the desk uses besides its feed (spec 0035 §8, ADR-0028): NSE's IPO APIs, SEBI's public
 * issues list, Investorgain's live GMP, the Nifty from Yahoo Finance and Google News headlines. Each function takes a
 * fetch, so tests use fake sources; each throws on failure, and the caller logs it without the request.
 */

export type Fetch = typeof fetch;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = 25_000;

async function get(f: Fetch, url: string, headers: Record<string, string> = {}): Promise<string> {
  const r = await f(url, {
    headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9', ...headers },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!r.ok) throw new Error(`http ${r.status}`);
  return r.text();
}

const num = (v: unknown): number | null => {
  const n = Number(String(v ?? '').replace(/[, ]/g, ''));
  return String(v ?? '').trim() !== '' && Number.isFinite(n) ? n : null;
};
const r2 = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);
const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .trim();

// ------------------------------------------------------------------ NSE

const NSE = 'https://www.nseindia.com/api';
const NSE_H = {
  accept: 'application/json, text/plain, */*',
  referer: 'https://www.nseindia.com/market-data/all-upcoming-issues-ipo',
};

export interface NseIssue {
  symbol: string;
  series: string;
  name: string;
}

/** Issues taking bids on NSE now. */
export async function nseCurrent(f: Fetch): Promise<NseIssue[]> {
  const rows = JSON.parse(await get(f, `${NSE}/ipo-current-issue`, NSE_H)) as Record<string, unknown>[];
  return rows
    .filter((r) => typeof r.symbol === 'string' && typeof r.companyName === 'string')
    .map((r) => ({
      symbol: r.symbol as string,
      series: String(r.series ?? 'EQ'),
      name: r.companyName as string,
    }));
}

export function nseMatch(list: NseIssue[], name: string): NseIssue | null {
  const c = findCompany(
    list.map((x) => ({ id: x.symbol, name: x.name })),
    name,
  );
  return c ? list.find((x) => x.symbol === c.id)! : null;
}

/** Times subscribed by category, consolidated across exchanges. */
export async function nseSubscription(f: Fetch, symbol: string): Promise<Partial<IpoSubscription> | null> {
  const d = JSON.parse(
    await get(f, `${NSE}/ipo-active-category?symbol=${encodeURIComponent(symbol)}`, NSE_H),
  ) as {
    dataList?: { srNo?: string | null; category?: string; noOfTotalMeant?: string }[];
    updateTime?: string;
  };
  const rows = d.dataList ?? [];
  const pick = (test: (r: { srNo?: string | null; category?: string }) => boolean) => {
    const r = rows.find(test);
    return r ? r2(num(r.noOfTotalMeant)) : null;
  };
  const out: Partial<IpoSubscription> = {
    qib: pick((r) => r.srNo === '1' || /^Qualified Institutional/i.test(r.category ?? '')),
    nii: pick((r) => r.srNo === '2' || /^Non Institutional Investors$/i.test(r.category ?? '')),
    bnii: pick((r) => r.srNo === '2.1' || /more than Ten Lakh/i.test(r.category ?? '')),
    snii: pick((r) => r.srNo === '2.2' || /more than Two Lakh/i.test(r.category ?? '')),
    retail: pick((r) => r.srNo === '3' || /^Retail Individual/i.test(r.category ?? '')),
    employee: pick((r) => /^Employee/i.test(r.category ?? '')),
    shareholder: pick((r) => /^Shareholder/i.test(r.category ?? '')),
    total: pick((r) => /^Total$/i.test(r.category ?? '')),
  };
  if (out.total === null && out.retail === null && out.qib === null) return null;
  return { ...out, updatedAt: new Date().toISOString() };
}

export interface NseFacts {
  registrar: string | null;
  rhpUrl: string | null;
  anchorUrl: string | null;
}

/** The issue's facts: who the registrar is and where its documents are. */
export async function nseFacts(f: Fetch, symbol: string, series: string): Promise<NseFacts> {
  const d = JSON.parse(
    await get(
      f,
      `${NSE}/ipo-detail?symbol=${encodeURIComponent(symbol)}&series=${encodeURIComponent(series)}`,
      NSE_H,
    ),
  ) as { issueInfo?: { dataList?: { title?: string | null; value?: unknown }[] } };
  const rows = d.issueInfo?.dataList ?? [];
  const val = (re: RegExp) => {
    const v = rows.find((r) => r.title && re.test(r.title))?.value;
    return typeof v === 'string' && v.trim() ? decode(v.replace(/^"|"$/g, '')) : null;
  };
  const url = (v: string | null) => (v && /^https:\/\/\S+$/.test(v) ? v : null);
  return {
    registrar: val(/^Name of the Registrar/i),
    rhpUrl: url(val(/^Red Herring Prospectus/i)),
    anchorUrl: url(val(/^Anchor Allocation/i)),
  };
}

// ------------------------------------------------------------------ SEBI

const SEBI_LIST = 'https://www.sebi.gov.in/sebiweb/home/HomeAction.do?doListing=yes&sid=3&ssid=15&smid=11';

export interface SebiFiling {
  name: string;
  rhpPage: string | null;
  abridged: string | null;
}

/** The latest RHP filings, each with its Abridged Prospectus PDF. */
export async function sebiFilings(f: Fetch): Promise<SebiFiling[]> {
  const html = await get(f, SEBI_LIST);
  const out: SebiFiling[] = [];
  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const row = m[1]!;
    const page =
      /href="(https:\/\/www\.sebi\.gov\.in\/filings\/public-issues\/[^"]+)"/.exec(row)?.[1] ?? null;
    const pdf =
      /href=\s*'(https:\/\/www\.sebi\.gov\.in\/sebi_data\/[^']+\.pdf)'[^>]*>\s*([^<]*Abridged[^<]*)</i.exec(
        row,
      );
    const title = /class="points">\s*([^<]+?)\s*(?:<br>|<\/a>)/.exec(row)?.[1] ?? pdf?.[2] ?? '';
    const name = decode(title)
      .replace(
        /\s*[-–]\s*(Red\s+)?(Abridged\s+Prospectus|RHP|Red Herring Prospectus|Prospectus|Addendum.*|Corrigendum.*)$/i,
        '',
      )
      .trim();
    if (!name || (!page && !pdf)) continue;
    if (!/rhp|red herring|abridged/i.test(row)) continue;
    out.push({ name, rhpPage: page, abridged: pdf ? pdf[1]!.replace(/ /g, '%20') : null });
  }
  return out;
}

export function sebiMatch(list: SebiFiling[], name: string): SebiFiling | null {
  const companies: Company[] = list.map((x, i) => ({ id: String(i), name: x.name }));
  // the same company can have several filings (RHP, addendum): the first with an abridged prospectus wins
  const c = findCompany(
    companies.filter((x, i) => companies.findIndex((y) => y.name === x.name) === i),
    name,
  );
  if (!c) return null;
  const same = list.filter((x) => x.name === list[Number(c.id)]!.name);
  return same.find((x) => x.abridged) ?? same[0]!;
}

// ------------------------------------------------------------------ Investorgain (a second GMP)

const IG = 'https://www.investorgain.com/report/live-ipo-gmp/331/';
export const IG_URL = IG;

export interface IgGmp {
  name: string;
  price: number | null;
  gmpPct: number;
  gmp: number | null;
}

/** Each IPO's GMP % from the page's own data. */
export async function investorgain(f: Fetch): Promise<IgGmp[]> {
  const html = await get(f, IG);
  const data = [...html.matchAll(/self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)/g)]
    .map((m) => {
      try {
        return JSON.parse(`"${m[1]}"`) as string;
      } catch {
        return '';
      }
    })
    .join('');
  const at = data.indexOf('"reportTableData":');
  if (at < 0) return [];
  const start = data.indexOf('[', at);
  let depth = 0;
  let end = start;
  for (let k = start; k < data.length; k++) {
    const ch = data[k];
    if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) {
      end = k + 1;
      break;
    }
  }
  const rows = JSON.parse(data.slice(start, end)) as Record<string, unknown>[];
  return rows
    .map((r) => {
      const price = num(r['Price (₹)']);
      const pct = num(r['~gmp_percent_calc']);
      const name = typeof r['~ipo_name'] === 'string' ? (r['~ipo_name'] as string) : '';
      return { name, price, gmpPct: pct ?? NaN, gmp: pct !== null && price ? r2((price * pct) / 100) : null };
    })
    .filter((r) => r.name && Number.isFinite(r.gmpPct));
}

export function igMatch(list: IgGmp[], name: string): IgGmp | null {
  const c = findCompany(
    list.map((x, i) => ({ id: String(i), name: x.name })),
    name,
  );
  return c ? list[Number(c.id)]! : null;
}

// ------------------------------------------------------------------ the market

/** The Nifty 50's daily closes, oldest first. */
export async function niftyCloses(f: Fetch): Promise<number[]> {
  const d = JSON.parse(
    await get(f, 'https://query1.finance.yahoo.com/v8/finance/chart/%5ENSEI?range=1mo&interval=1d', {
      accept: 'application/json',
    }),
  ) as { chart?: { result?: { indicators?: { quote?: { close?: (number | null)[] }[] } }[] } };
  return (d.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? []).filter(
    (x): x is number => typeof x === 'number',
  );
}

// ------------------------------------------------------------------ news

export interface Headline {
  title: string;
  source: string;
  url: string;
  at: string | null;
}

/** Up to 8 recent headlines about the company's IPO. */
export async function news(f: Fetch, company: string): Promise<Headline[]> {
  const q = encodeURIComponent(`"${company.replace(/\b(limited|ltd)\.?$/i, '').trim()}" IPO`);
  const xml = await get(f, `https://news.google.com/rss/search?q=${q}&hl=en-IN&gl=IN&ceid=IN:en`, {
    accept: 'application/rss+xml, application/xml',
  });
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)]
    .map((m) => {
      const it = m[1]!;
      const tag = (t: string) => decode(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`).exec(it)?.[1] ?? '');
      return { title: tag('title'), source: tag('source'), url: tag('link'), at: tag('pubDate') || null };
    })
    .filter((h) => h.title && /^https?:\/\//.test(h.url))
    .slice(0, 8);
}

// ------------------------------------------------------------------ PDFs

interface PdfJs {
  getDocument(o: Record<string, unknown>): {
    promise: Promise<{
      numPages: number;
      getPage(n: number): Promise<{ getTextContent(): Promise<{ items: { str?: string }[] }> }>;
      destroy(): Promise<void>;
    }>;
  };
}

/** A PDF's text, page by page, at most `maxChars`. */
export async function pdfText(f: Fetch, url: string, maxChars = 60_000): Promise<string> {
  const r = await f(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`http ${r.status}`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes.length > 25 * 1024 * 1024) throw new Error('too big');
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJs;
  const doc = await pdfjs.getDocument({
    data: bytes,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: false,
    verbosity: 0,
  }).promise;
  try {
    let text = '';
    for (let p = 1; p <= Math.min(doc.numPages, 40) && text.length < maxChars; p++) {
      const c = await (await doc.getPage(p)).getTextContent();
      text += `\n[page ${p}] ${c.items.map((i) => i.str ?? '').join(' ')}`;
    }
    return text.replace(/[ \t]+/g, ' ').slice(0, maxChars);
  } finally {
    await doc.destroy();
  }
}
