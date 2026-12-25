import { createCipheriv } from 'node:crypto';
import type { CheckSource, Registrar } from '@orvyn/contracts';

/**
 * Asking registrars for allotment results the way their own status pages do (spec 0035 §5, ADR-0027).
 *
 * Each adapter speaks to the endpoint the registrar's public page calls from the browser: MUFG Intime's page methods,
 * KFin's query API, Bigshare's Data.aspx, Maashitla's check API, and Skyline's and Purva's forms (read as HTML). BSE's
 * status API answers for issues listed there, whoever the registrar, and is asked when the registrar's own page has no
 * answer. None of them checks a captcha on the server today; a form that starts to is shown to the person, who types
 * what it says (`captchaIn`); any other page ORVYN can't read says to open the registrar's page.
 *
 * A PAN goes only to the registrar (or BSE) in the request it is needed for. It never appears in an error, a log line
 * or a stored row: failures are reported as bare kinds.
 */

export type Fetch = typeof fetch;

export interface Ask {
  pan: string | null;
  applicationNo: string | null;
  /** the company's name as ORVYN has it */
  company: string;
  /** a captcha the person read: the form it belongs to, and what they typed */
  typed?: { form: CaptchaForm; text: string };
}

/** The rest of a form that waits for its captcha. Never holds the PAN: it is put back when the form is sent. */
export interface CaptchaForm {
  source: CheckSource;
  url: string;
  referer: string;
  /** the field the letters go in, and the ones the PAN or application number go in */
  field: string;
  panField: string;
  appField: string;
  fields: Record<string, string>;
}

export type Answer =
  | { kind: 'found'; by: 'pan' | 'application'; applied: number | null; allotted: number }
  | { kind: 'not_found'; by: 'pan' | 'application' }
  /** the registrar doesn't list this IPO (not yet, or not any more) */
  | { kind: 'not_listed' }
  /** asked, but the answer couldn't be read (a captcha, a new page, a refusal): a person has to look */
  | { kind: 'unreadable' }
  /** the form wants the letters in a picture; a person reads them */
  | { kind: 'captcha'; image: string; form: CaptchaForm }
  | { kind: 'failed' };

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

class Http extends Error {
  constructor(readonly status: number) {
    super(`http ${status}`);
  }
}

/** One run's conversation with the registrars: cookies, company lists, and requests spaced out. */
export class Session {
  private cookies = new Map<string, Map<string, string>>();
  private last = 0;
  readonly lists = new Map<string, Promise<Company[]>>();

  constructor(
    private readonly f: Fetch = fetch,
    /** ms between requests; registrars ask for about one a second */
    private readonly gap = 1200,
    private readonly timeout = 25_000,
  ) {}

  private async wait() {
    const due = this.last + this.gap - Date.now();
    if (due > 0) await new Promise((r) => setTimeout(r, due));
    this.last = Date.now();
  }

  async req(
    url: string,
    init: RequestInit = {},
    hops = 0,
  ): Promise<{ status: number; text: string; url: string }> {
    await this.wait();
    const host = new URL(url).host;
    const jar = this.cookies.get(host) ?? new Map<string, string>();
    const headers = new Headers(init.headers);
    if (!headers.has('user-agent')) headers.set('user-agent', UA);
    if (jar.size) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
    const r = await this.f(url, {
      ...init,
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(this.timeout),
    });
    for (const c of r.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const i = pair!.indexOf('=');
      if (i > 0) jar.set(pair!.slice(0, i).trim(), pair!.slice(i + 1).trim());
    }
    this.cookies.set(host, jar);
    const to = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && to && hops < 4) {
      return this.req(new URL(to, url).toString(), { headers: init.headers }, hops + 1);
    }
    return { status: r.status, text: await r.text(), url };
  }

  /** A picture from the same conversation, as a data: URL; null when it isn't one or is too big. */
  async picture(url: string, referer: string): Promise<string | null> {
    if (url.startsWith('data:image/')) return url.length < 400_000 ? url : null;
    await this.wait();
    const jar = this.cookies.get(new URL(url).host);
    const r = await this.f(url, {
      headers: {
        'user-agent': UA,
        referer,
        ...(jar?.size ? { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
      },
      signal: AbortSignal.timeout(this.timeout),
    });
    const type = (r.headers.get('content-type') ?? '').split(';')[0]!.trim();
    if (!r.ok || !/^image\/(png|jpe?g|gif|webp)$/.test(type)) return null;
    for (const c of r.headers.getSetCookie?.() ?? []) this.keep(new URL(url).host, c);
    const b = Buffer.from(await r.arrayBuffer());
    return b.length < 300_000 ? `data:${type};base64,${b.toString('base64')}` : null;
  }

  private keep(host: string, setCookie: string) {
    const jar = this.cookies.get(host) ?? new Map<string, string>();
    const [pair] = setCookie.split(';');
    const i = pair!.indexOf('=');
    if (i > 0) jar.set(pair!.slice(0, i).trim(), pair!.slice(i + 1).trim());
    this.cookies.set(host, jar);
  }

  /** The conversation's cookies, to pick it up again when the person has typed the letters. */
  dump(): Record<string, Record<string, string>> {
    return Object.fromEntries([...this.cookies].map(([h, j]) => [h, Object.fromEntries(j)]));
  }
  restore(c: Record<string, Record<string, string>>) {
    for (const [h, j] of Object.entries(c)) this.cookies.set(h, new Map(Object.entries(j)));
  }

  async ok(url: string, init?: RequestInit) {
    const r = await this.req(url, init);
    if (r.status >= 400) throw new Http(r.status);
    return r.text;
  }

  list(key: string, load: () => Promise<Company[]>): Promise<Company[]> {
    let p = this.lists.get(key);
    if (!p) {
      p = load().catch(() => []);
      this.lists.set(key, p);
    }
    return p;
  }
}

export interface Company {
  id: string;
  name: string;
}

/** Company names as registrars write them: case, punctuation and "Limited"/"Ltd" don't matter. */
export function companyKey(name: string): string {
  return name
    .toUpperCase()
    .replace(/&AMP;/g, '&')
    .replace(/[^A-Z0-9& ]+/g, ' ')
    .replace(/\b(LIMITED|LTD|PRIVATE|PVT|THE|NCDS?|IPO|SME)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findCompany(list: Company[], name: string): Company | null {
  const k = companyKey(name);
  if (!k) return null;
  const exact = list.find((c) => companyKey(c.name) === k);
  if (exact) return exact;
  // "Adroit Industries (India)" vs "Adroit Industries": one starts the other, two words at least
  if (k.split(' ').length < 2) return null;
  const near = list.filter((c) => {
    const ck = companyKey(c.name);
    return ck.split(' ').length >= 2 && (ck.startsWith(`${k} `) || k.startsWith(`${ck} `));
  });
  return near.length === 1 ? near[0]! : null;
}

const int = (v: unknown): number | null => {
  const n = Number(String(v ?? '').replace(/[, ]/g, ''));
  return Number.isFinite(n) && String(v ?? '').trim() !== '' ? Math.round(n) : null;
};
const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
const tag = (xml: string, t: string) => new RegExp(`<${t}>([^<]*)</${t}>`).exec(xml)?.[1];
const htmlText = (html: string) =>
  decode(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  ).replace(/\s+/g, ' ');
const options = (html: string): Company[] =>
  [
    ...html
      .replace(/<!--[\s\S]*?-->/g, '')
      .matchAll(/<option[^>]*value=["']?([0-9A-Za-z_-]+)["']?[^>]*>([\s\S]*?)<\/option>/gi),
  ]
    .map((m) => ({ id: m[1]!, name: decode(m[2]!.replace(/<[^>]+>/g, '')) }))
    .filter((c) => c.name && !/select|choose/i.test(c.name));
const NO_RECORD = /no\s+record|not\s+found|no\s+data|no\s+application|does\s+not\s+exist|invalid\s+pan/i;

/** Applied and allotted shares in a result page's text, when it labels them. */
export function sharesIn(text: string): { applied: number | null; allotted: number } | null {
  const allot =
    /(?:shares?\s+)?allott?ed(?:\s+shares?)?(?:\s+qty|\s+quantity)?\s*[:\-]?\s*([0-9][0-9,]*)/i.exec(text);
  const notAllot = /non[\s-]?allott?(?:ed|e)|not\s+allott?ed/i.test(text);
  const applied =
    /(?:shares?\s+)?applied(?:\s+shares?)?(?:\s+qty|\s+quantity)?\s*[:\-]?\s*([0-9][0-9,]*)/i.exec(text);
  if (!allot && !notAllot) return null;
  return { applied: applied ? int(applied[1]) : null, allotted: allot ? (int(allot[1]) ?? 0) : 0 };
}

/**
 * A captcha a page wants before it answers: the picture and the field beside it. Read by its name only ("captcha",
 * "security code", "verification code"), the way these forms mark it. The picture must come from the same site.
 */
export function captchaIn(html: string, page: string): { src: string; field: string } | null {
  const word = /captcha|securit(?:y|_?code)|verif(?:y|ication)[_-]?code|vercode/i;
  const attr = (t: string, n: string) => new RegExp(`\\b${n}\\s*=\\s*["']([^"']*)["']`, 'i').exec(t)?.[1];
  const img = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]).find((t) => word.test(t));
  const input = [...html.matchAll(/<input\b[^>]*>/gi)]
    .map((m) => m[0])
    .find((t) => word.test(attr(t, 'name') ?? '') && (attr(t, 'type') ?? 'text').toLowerCase() !== 'hidden');
  const src = img && attr(img, 'src');
  const field = input && attr(input, 'name');
  if (!src || !field) return null;
  if (src.startsWith('data:image/')) return { src, field };
  const url = new URL(decode(src), page);
  return url.host === new URL(page).host ? { src: url.toString(), field } : null;
}

/** The form asks a captcha: fetch its picture for the person to read. */
async function askCaptcha(
  s: Session,
  html: string,
  form: Omit<CaptchaForm, 'field'>,
): Promise<Answer | null> {
  const c = captchaIn(html, form.url);
  if (!c) return null;
  const image = await s.picture(c.src, form.referer);
  return image ? { kind: 'captcha', image, form: { ...form, field: c.field } } : null;
}

/** Sends a form with the letters the person typed. */
async function sendTyped(s: Session, a: Ask, by: 'pan' | 'application'): Promise<Answer> {
  const { form: f, text } = a.typed!;
  const html = await s.ok(f.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      referer: f.referer,
      origin: new URL(f.url).origin,
    },
    body: new URLSearchParams({
      ...f.fields,
      [f.panField]: by === 'pan' ? a.pan! : '',
      [f.appField]: by === 'application' ? a.applicationNo! : '',
      [f.field]: text,
    }).toString(),
  });
  const read = readPage(htmlText(html), by);
  return read.kind === 'unreadable' ? ((await askCaptcha(s, html, f)) ?? read) : read;
}

type Adapter = (s: Session, a: Ask) => Promise<Answer>;

// ------------------------------------------------------------------ MUFG Intime

const MUFG = 'https://in.mpms.mufg.com/Initial_Offer';
/** The page encrypts its one-time token with a key written in its own script; this mirrors it (Node's crypto). */
function mufgToken(t: string) {
  const k = Buffer.from('8080808080808080');
  const c = createCipheriv('aes-128-cbc', k, k);
  return Buffer.concat([c.update(t, 'utf8'), c.final()]).toString('base64');
}
const mufg: Adapter = async (s, a) => {
  const json = {
    'content-type': 'application/json; charset=utf-8',
    'x-requested-with': 'XMLHttpRequest',
    referer: `${MUFG}/public-issues.html`,
  };
  const d = async (method: string, body: string) => {
    const t = await s.ok(`${MUFG}/IPO.aspx/${method}`, { method: 'POST', headers: json, body });
    return String((JSON.parse(t) as { d: unknown }).d ?? '');
  };
  const list = await s.list('mufg', async () => {
    await s.ok(`${MUFG}/public-issues.html`);
    const xml = await d('GetDetails', '');
    return [...xml.matchAll(/<Table>([\s\S]*?)<\/Table>/g)]
      .map((m) => ({ id: tag(m[1]!, 'company_id') ?? '', name: decode(tag(m[1]!, 'companyname') ?? '') }))
      .filter((c) => c.id && c.name);
  });
  const c = findCompany(list, a.company);
  if (!c) return { kind: 'not_listed' };
  const by = a.pan ? 'pan' : 'application';
  const token = mufgToken(await d('generateToken', ''));
  const xml = await d(
    'SearchOnPan',
    JSON.stringify({
      clientid: c.id,
      PAN: a.pan ?? a.applicationNo,
      IFSC: '',
      CHKVAL: a.pan ? '1' : '2',
      token,
    }),
  );
  const row = /<Table>([\s\S]*?)<\/Table>/.exec(xml)?.[1];
  if (row) {
    const allotted = int(tag(row, 'ALLOT'));
    if (allotted === null) return { kind: 'unreadable' };
    return { kind: 'found', by, applied: int(tag(row, 'SHARES')), allotted };
  }
  const msg = tag(xml, 'Msg');
  if (/<NewDataSet\s*\/>/.test(xml) || (msg && NO_RECORD.test(msg))) return { kind: 'not_found', by };
  return { kind: 'unreadable' };
};

// ------------------------------------------------------------------ KFin Technologies

const KFIN_PAGE = 'https://ipostatus.kfintech.com/';
const KFIN_API = 'https://0uz601ms56.execute-api.ap-south-1.amazonaws.com/prod/api/query?type=';
const kfin: Adapter = async (s, a) => {
  const list = await s.list('kfin', async () => {
    const page = await s.ok(KFIN_PAGE, { headers: { accept: 'text/html' } });
    const src = /src="([^"]*main\.[0-9a-f]+\.js)"/.exec(page)?.[1];
    if (!src) return [];
    const js = await s.ok(new URL(src, KFIN_PAGE).toString(), { headers: { referer: KFIN_PAGE } });
    const raw = /JSON\.parse\('(\[\{"clientId"[\s\S]*?\}\])'\)/.exec(js)?.[1];
    if (!raw) return [];
    return (JSON.parse(raw.replace(/\\'/g, "'")) as { clientId: string; name: string }[]).map((c) => ({
      id: c.clientId,
      name: c.name,
    }));
  });
  const c = findCompany(list, a.company);
  if (!c) return { kind: 'not_listed' };
  // by application number KFin wants the PAN too
  const by = a.applicationNo && a.pan ? 'application' : 'pan';
  if (!a.pan) return { kind: 'unreadable' };
  const r = await s.req(`${KFIN_API}${by === 'pan' ? 'pan' : 'appno'}`, {
    headers: {
      accept: 'application/json, text/plain, */*',
      origin: 'https://ipostatus.kfintech.com',
      referer: KFIN_PAGE,
      reqparam: by === 'pan' ? a.pan : `${a.applicationNo}|${a.pan}`,
      client_id: c.id,
    },
  });
  if (r.status === 404) return { kind: 'not_found', by };
  if (r.status !== 200) return { kind: 'failed' };
  const rows = (JSON.parse(r.text) as { data?: { All_Shares?: unknown; App_Shares?: unknown }[] }).data ?? [];
  if (!rows.length) return { kind: 'not_found', by };
  let applied = 0;
  let allotted = 0;
  for (const x of rows) {
    applied += int(x.App_Shares) ?? 0;
    allotted += int(x.All_Shares) ?? 0;
  }
  return { kind: 'found', by, applied: applied || null, allotted };
};

// ------------------------------------------------------------------ Bigshare

const BIG = 'https://ipo.bigshareonline.com';
const bigshare: Adapter = async (s, a) => {
  const list = await s.list('bigshare', async () => {
    const page = await s.ok(`${BIG}/IPO_Status.html`);
    const sel = /<select id="ddlCompany">([\s\S]*?)<\/select>/.exec(page)?.[1] ?? '';
    return options(sel);
  });
  const c = findCompany(list, a.company);
  if (!c) return { kind: 'not_listed' };
  const by = a.pan ? 'pan' : 'application';
  const t = await s.ok(`${BIG}/Data.aspx/FetchIpodetails`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-requested-with': 'XMLHttpRequest',
      origin: BIG,
      referer: `${BIG}/IPO_Status.html`,
    },
    body: JSON.stringify({
      Applicationno: by === 'application' ? a.applicationNo : '',
      Company: c.id,
      SelectionType: by === 'pan' ? 'PN' : 'AP',
      PanNo: by === 'pan' ? a.pan : '',
      txtcsdl: '',
      txtDPID: '',
      txtClId: '',
      ddlType: '0',
      lang: 'en',
    }),
  });
  const d = (JSON.parse(t) as { d?: Record<string, unknown> }).d ?? {};
  if (d.Status === 'NOTFOUND') return { kind: 'not_found', by };
  if (d.Status !== 'OK') return { kind: 'failed' };
  const recs = (Array.isArray(d.Records) && d.Records.length ? d.Records : [d]) as Record<string, unknown>[];
  let applied = 0;
  let allotted = 0;
  for (const x of recs) {
    applied += int(x.APPLIED) ?? 0;
    // "NON-ALLOTTE" when nothing came
    allotted += int(x.ALLOTED) ?? 0;
  }
  return { kind: 'found', by, applied: applied || null, allotted };
};

// ------------------------------------------------------------------ Maashitla

const MAA_API = 'https://api.maashitla.com/api';
const MAA_CHECK = 'https://z1dpqsxxrj.execute-api.ap-south-1.amazonaws.com/prod/check';
const maashitla: Adapter = async (s, a) => {
  const list = await s.list('maashitla', async () => {
    const t = await s.ok(`${MAA_API}/company-directory`, {
      headers: { accept: 'application/json', origin: 'https://maashitla.com' },
    });
    return (
      (JSON.parse(t) as { companies?: { company_slug: string; company_name: string }[] }).companies ?? []
    ).map((c) => ({ id: c.company_slug, name: c.company_name }));
  });
  const c = findCompany(list, a.company);
  if (!c) return { kind: 'not_listed' };
  const by = a.pan ? 'pan' : 'application';
  const q = new URLSearchParams(by === 'pan' ? { pan: a.pan! } : { application_no: a.applicationNo! });
  const r = await s.req(`${MAA_CHECK}/${encodeURIComponent(c.id)}?${q}`, {
    headers: { accept: 'application/json', origin: 'https://maashitla.com' },
  });
  if (r.status === 404) return { kind: 'not_found', by };
  if (r.status !== 200) return { kind: 'failed' };
  const j = JSON.parse(r.text) as {
    name?: unknown;
    shares_applied?: unknown;
    shares_allotted?: unknown;
  } | null;
  if (!j || j.name == null) return { kind: 'not_found', by };
  return { kind: 'found', by, applied: int(j.shares_applied), allotted: int(j.shares_allotted) ?? 0 };
};

// ------------------------------------------------------------------ Skyline (a form: company, then PAN)

const SKY = 'https://www.skylinerta.com';
const skyline: Adapter = async (s, a) => {
  const list = await s.list('skyline', async () => options(await s.ok(`${SKY}/ipo.php`)));
  const c = findCompany(list, a.company);
  if (!c) return { kind: 'not_listed' };
  const by = a.pan ? 'pan' : 'application';
  const form = { 'content-type': 'application/x-www-form-urlencoded' };
  const step = await s.ok(`${SKY}/display_application.php`, {
    method: 'POST',
    headers: { ...form, referer: `${SKY}/ipo.php` },
    body: new URLSearchParams({ company: c.id }).toString(),
  });
  const csrf = /name="csrf_token"[^>]*value="([^"]+)"/.exec(step)?.[1];
  if (!csrf) return { kind: 'unreadable' };
  const wants = await askCaptcha(s, step, {
    source: 'skyline',
    url: `${SKY}/display_application.php`,
    referer: `${SKY}/display_application.php`,
    panField: 'pan',
    appField: 'application_no',
    fields: { client_id: '', csrf_token: csrf, company: c.id, action: 'search' },
  });
  if (wants) return wants;
  const html = await s.ok(`${SKY}/display_application.php`, {
    method: 'POST',
    headers: { ...form, referer: `${SKY}/display_application.php` },
    body: new URLSearchParams({
      client_id: '',
      application_no: by === 'application' ? a.applicationNo! : '',
      pan: by === 'pan' ? a.pan! : '',
      csrf_token: csrf,
      company: c.id,
      action: 'search',
    }).toString(),
  });
  return readPage(htmlText(html), by);
};

// ------------------------------------------------------------------ Purva (a Django form with a CSRF token)

const PURVA = 'https://www.purvashare.com/investor-service/ipo-query';
const purva: Adapter = async (s, a) => {
  let page = '';
  const list = await s.list('purva', async () => {
    page = await s.ok(PURVA);
    const sel = /<select name="company_id"[\s\S]*?<\/select>/.exec(page)?.[0] ?? '';
    return options(sel);
  });
  const c = findCompany(list, a.company);
  if (!c) return { kind: 'not_listed' };
  if (!page) page = await s.ok(PURVA);
  const csrf = /name=["']csrfmiddlewaretoken["'] value=["']([^"']+)/.exec(page)?.[1];
  if (!csrf) return { kind: 'unreadable' };
  const by = a.pan ? 'pan' : 'application';
  const wants = await askCaptcha(s, page, {
    source: 'purva',
    url: PURVA,
    referer: PURVA,
    panField: 'panNumber',
    appField: 'applicationNumber',
    fields: { csrfmiddlewaretoken: csrf, company_id: c.id },
  });
  if (wants) return wants;
  const r = await s.req(PURVA, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      referer: PURVA,
      origin: 'https://www.purvashare.com',
    },
    body: new URLSearchParams({
      csrfmiddlewaretoken: csrf,
      company_id: c.id,
      applicationNumber: by === 'application' ? a.applicationNo! : '',
      panNumber: by === 'pan' ? a.pan! : '',
    }).toString(),
  });
  if (r.status >= 400) return { kind: 'failed' };
  // the next ask needs a fresh token from the page it came back on
  page = r.text;
  return readPage(htmlText(r.text), by);
};

function readPage(text: string, by: 'pan' | 'application'): Answer {
  const shares = sharesIn(text);
  if (shares) return { kind: 'found', by, ...shares };
  if (NO_RECORD.test(text)) return { kind: 'not_found', by };
  return { kind: 'unreadable' };
}

// ------------------------------------------------------------------ BSE (any registrar, issues listed on BSE)

const BSE = 'https://api.bseindia.com/BseIndiaAPI/api';
const BSE_HEADERS = {
  accept: 'application/json, text/plain, */*',
  'accept-language': 'en-US,en;q=0.9',
  origin: 'https://www.bseindia.com',
  referer: 'https://www.bseindia.com/',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-site',
};
const bse: Adapter = async (s, a) => {
  const list = await s.list('bse', async () => {
    const t = await s.ok(`${BSE}/appli_check_ng/w?itype=BB`, { headers: BSE_HEADERS });
    return ((JSON.parse(t) as { table?: { IM_ID: unknown; IPOName: string }[] }).table ?? []).map((x) => ({
      id: String(x.IM_ID),
      name: x.IPOName,
    }));
  });
  const c = findCompany(list, a.company);
  if (!c) return { kind: 'not_listed' };
  const by = a.pan ? 'pan' : 'application';
  const q = new URLSearchParams({
    imId: c.id,
    appNo: by === 'application' ? a.applicationNo! : '',
    panNo: by === 'pan' ? a.pan! : '',
  });
  const t = await s.ok(`${BSE}/GETIPOAPPLSTATUS_EQ_Live_ng/w?${q}`, { headers: BSE_HEADERS });
  const rows = ((JSON.parse(t) as { Table?: Record<string, unknown>[] }).Table ?? []).filter(
    (x) => x.IsData !== false && x.IsData !== 0 && x.IsData !== '0',
  );
  if (!rows.length) return { kind: 'not_found', by };
  // ARAD_ALLTDQTY is empty until BSE has the basis of allotment
  if (rows.every((x) => x.ARAD_ALLTDQTY == null || x.ARAD_ALLTDQTY === '')) return { kind: 'not_listed' };
  let applied = 0;
  let allotted = 0;
  for (const x of rows) {
    applied += int(x.OE_QTY) ?? 0;
    allotted += int(x.ARAD_ALLTDQTY) ?? 0;
  }
  return { kind: 'found', by, applied: applied || null, allotted };
};

export const ADAPTERS: Record<CheckSource, Adapter | null> = {
  mufg,
  kfin,
  bigshare,
  maashitla,
  skyline,
  purva,
  // Cameo's status site doesn't answer outside India's networks reliably; BSE covers its issues
  cameo: null,
  bse,
};

export interface Result {
  answer: Answer;
  source: CheckSource | null;
}

/**
 * Ask the IPO's own registrar; if it has no answer (doesn't list the issue, couldn't be read or failed), ask BSE. With
 * no registrar known, BSE alone. Network and parsing errors become `failed`, without the request in them.
 */
export async function ask(s: Session, registrar: Registrar | null, a: Ask): Promise<Result> {
  if (!a.pan && !a.applicationNo) return { answer: { kind: 'not_found', by: 'pan' }, source: null };
  if (a.typed) {
    const source = a.typed.form.source;
    try {
      return { answer: await sendTyped(s, a, a.pan ? 'pan' : 'application'), source };
    } catch {
      return { answer: { kind: 'failed' }, source };
    }
  }
  const order: CheckSource[] = registrar ? [registrar, 'bse'] : ['bse'];
  let best: Result = { answer: { kind: 'not_listed' }, source: null };
  for (const src of order) {
    const fn = ADAPTERS[src];
    if (!fn) continue;
    let answer: Answer;
    try {
      answer = await fn(s, a);
    } catch {
      answer = { kind: 'failed' };
    }
    if (answer.kind === 'found' || answer.kind === 'not_found') return { answer, source: src };
    // keep the most useful of the rest: unreadable (a person can look) over failed over not listed
    const rank = { captcha: 4, unreadable: 3, failed: 2, not_listed: 1 } as const;
    if (rank[answer.kind] > rank[best.answer.kind as keyof typeof rank]) best = { answer, source: src };
  }
  return best;
}
