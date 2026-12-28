import type { ApplyPlatform } from '@orvyn/contracts';

const HOSTS: [RegExp, ApplyPlatform][] = [
  [/(^|\.)greenhouse\.io$|(^|\.)grnh\.se$/, 'greenhouse'],
  [/(^|\.)lever\.co$/, 'lever'],
  [/(^|\.)ashbyhq\.com$/, 'ashby'],
  [/(^|\.)workable\.com$/, 'workable'],
  [/^(docs\.google\.com|forms\.gle)$/, 'gforms'],
  [/(^|\.)(myworkdayjobs|myworkdaysite|workday)\.com$/, 'workday'],
  [/(^|\.)smartrecruiters\.com$/, 'smartrecruiters'],
  [/(^|\.)oraclecloud\.com$|(^|\.)taleo\.net$/, 'oracle'],
  [/(^|\.)eightfold\.ai$/, 'eightfold'],
  [/(^|\.)(successfactors\.(com|eu)|jobs2web\.com)$/, 'successfactors'],
  [/(^|\.)icims\.com$/, 'icims'],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, 'linkedin'],
];
export function platformOf(url: string): ApplyPlatform {
  try {
    const u = new URL(url);
    const hit = HOSTS.find(([re]) => re.test(u.hostname.toLowerCase()));
    if (hit) return hit[1];
    // an employer's own page with Greenhouse's or Ashby's form inside says so in its address
    if (u.searchParams.has('gh_jid') || u.searchParams.has('gh_src')) return 'greenhouse';
    if (u.searchParams.has('ashby_jid')) return 'ashby';
  } catch {
    // not an address
  }
  return 'own';
}

const TRACK =
  /^(utm_\w+|gh_src|ref|refid|referrer|source|src|trk\w*|trackingid|lipi|li_\w+|fbclid|gclid|mc_\w+|lever-source|lever-origin|position|pagenum|originalsubdomain|jobboard)$/i;

/** The form has an address of its own, one word behind the job's. */
const FORM_APART = /^(lever|ashby|workable)$/;
/** The same job pasted twice, with other tracking words behind it, is one job. */
export function jobKey(url: string): string {
  const u = new URL(url);
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const li = /linkedin\.com$/.test(host)
    ? (/\/jobs\/view\/(?:[^/]*?-)?(\d{6,})/.exec(u.pathname)?.[1] ?? u.searchParams.get('currentJobId'))
    : null;
  if (li) return `linkedin.com/jobs/view/${li}`;
  let path = u.pathname.replace(/\/+$/, '');
  if (FORM_APART.test(platformOf(url))) path = path.replace(/\/(apply|application)$/, '');
  if (platformOf(url) === 'gforms') path = path.replace(/\/(viewform|formresponse|prefill)$/i, '');
  if (platformOf(url) === 'workday')
    path = path.replace(/^\/[a-z]{2}-[a-z]{2}(?=\/)/i, '').replace(/\/apply(\/.*)?$/, '');
  const q = [...u.searchParams].filter(([k]) => !TRACK.test(k)).sort(([a], [b]) => a.localeCompare(b));
  return `${host}${path}${q.length ? `?${q.map(([k, v]) => `${k}=${v}`).join('&')}` : ''}`;
}

/** The job's own page first: a bare form (Lever, Ashby, Workable) does not say what the employer wants. */
export function openUrl(url: string): string {
  const k = jobKey(url);
  if (k.startsWith('linkedin.com/jobs/view/')) return `https://www.${k}/`;
  const u = new URL(url);
  // Greenhouse inside a company's own site: its number alone opens the plain form, whatever the site around it does
  const gh = u.searchParams.get('gh_jid') ?? '';
  if (/^\d{5,}$/.test(gh) && !/(^|\.)greenhouse\.io$/.test(u.hostname))
    return `https://boards.greenhouse.io/embed/job_app?token=${gh}`;
  if (!FORM_APART.test(platformOf(url))) return url;
  u.pathname = u.pathname.replace(/\/(apply|application)\/*$/, '');
  return u.href;
}

/** That plain form says nothing about the job: where its public posting is read. */
export function postingApi(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/^(job-)?boards(\.eu)?\.greenhouse\.io$/.test(u.hostname) || !u.pathname.startsWith('/embed/'))
      return null;
    const [board, job] = [u.searchParams.get('for') ?? '', u.searchParams.get('token') ?? ''];
    return /^[\w-]{1,80}$/.test(board) && /^\d{5,20}$/.test(job)
      ? `https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${job}`
      : null;
  } catch {
    return null;
  }
}

const PRIVATE =
  /^(localhost|.*\.(local|internal|lan|home)|\[.*\]|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0)$/i;

/** Every distinct job link in some pasted text, in order. */
export function extractLinks(text: string, allowLocal = false): string[] {
  const out = new Map<string, string>();
  for (const m of text.matchAll(/https?:\/\/[^\s<>"'`\]]+/gi)) {
    let raw = m[0].replace(/[.,;:!?*_|]+$/, '');
    // "(https://…)": the bracket belongs to the sentence unless the address opened one itself
    while (raw.endsWith(')') && raw.split('(').length < raw.split(')').length) raw = raw.slice(0, -1);
    try {
      const u = new URL(raw);
      if (u.username || u.password) continue;
      if (!allowLocal && PRIVATE.test(u.hostname)) continue;
      const k = jobKey(u.href);
      if (!out.has(k)) out.set(k, u.href);
    } catch {
      // not an address after all
    }
  }
  return [...out.values()];
}
