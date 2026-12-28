export const norm = (s: unknown): string =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .trim();

/** The option that means `want`, or null. Whole words only, so "No" is never "Not sure". */
export function bestOption(want: string, options: string[]): string | null {
  const w = norm(want);
  if (!w) return null;
  const n = options.map(norm);
  const i = n.indexOf(w);
  if (i >= 0) return options[i]!;
  const only = (test: (o: string) => boolean) => {
    const hits = n.flatMap((o, k) => (o && test(o) ? [k] : []));
    return hits.length === 1 ? options[hits[0]!]! : null;
  };
  return (
    only((o) => o.startsWith(`${w} `)) ??
    only((o) => w.startsWith(`${o} `)) ??
    only((o) => ` ${o} `.includes(` ${w} `))
  );
}

const DECLINE =
  /(decline|prefer not|(don.?t|do not) (wish|want) to|not to (say|answer|disclose|specify)|rather not|not declared|choose not)/i;
export const declineIn = (options: string[]): string | null => options.find((o) => DECLINE.test(o)) ?? null;

export const COUNTRIES: Record<string, string> = {
  IN: 'India',
  US: 'United States',
  GB: 'United Kingdom',
  CA: 'Canada',
  AU: 'Australia',
  NZ: 'New Zealand',
  DE: 'Germany',
  IE: 'Ireland',
  NL: 'Netherlands',
  SG: 'Singapore',
  AE: 'United Arab Emirates',
  FR: 'France',
  ES: 'Spain',
  SE: 'Sweden',
  CH: 'Switzerland',
  JP: 'Japan',
  PL: 'Poland',
  PT: 'Portugal',
};

/** A box for a town: these often take only what their own list offers. */
export const isPlace = (label: string) =>
  /\b(location|city|town)\b|where are you (currently )?(based|located)/i.test(label) &&
  !/relocat|prefer|willing|office/i.test(label);
/** Shortened at the end of a word. */
export function cut(s: string, n: number): string {
  if (s.length <= n) return s;
  const at = s.lastIndexOf(' ', n - 1);
  return `${s.slice(0, at > n / 2 ? at : n - 1).replace(/[\s,.;:/-]+$/, '')}…`;
}
const digits = (s: string) => s.replace(/\D/g, '');
/** Does the page show what was meant? Phones by their last digits, lists loosely, the rest word for word. */
export function sameValue(f: { type: string; label: string }, got: string, want: string): boolean {
  if (!got) return false;
  if (f.type === 'file' || f.type === 'checkbox') return true;
  if (/phone|mobile|whatsapp|contact number/i.test(f.label) && digits(want).length > 6)
    return digits(got).slice(-8) === digits(want).slice(-8);
  const g = norm(got);
  const w = norm(want);
  // a place box writes the state and the country after the city itself
  if (w && isPlace(f.label) && g.startsWith(w)) return true;
  return g === w || (f.type === 'select' && !!w && (g.includes(w) || w.includes(g)));
}
/** A city or a school often has several near matches; the state or the country settles it. */
export function choose(want: string, options: string[], hint = ''): string | null {
  const hit = bestOption(want, options);
  if (hit) return hit;
  const near = options.filter((o) => norm(o).startsWith(norm(want)));
  for (const h of hint.split('|').map(norm).filter(Boolean)) {
    const o = near.find((x) => norm(x).includes(h));
    if (o) return o;
  }
  return sameDegree(want, options) ?? sameTime(want, options);
}

/** "30 days", "2-4 weeks", "up to 1 month": from and to, in days. */
function daysOf(s: string): [number, number] | null {
  if (/^\W*(immediate(ly)?|right away|asap)\b/i.test(s)) return [0, 0];
  const m = /(\d+)(?:\s*(?:-|–|to)\s*(\d+))?\s*(\+)?\s*(day|week|month)/i.exec(s);
  if (!m) return null;
  const unit = { d: 1, w: 7, m: 30 }[m[4]![0]!.toLowerCase() as 'd' | 'w' | 'm'];
  const lo = +m[1]! * unit;
  if (m[3] || /more than|over|or more|at least/i.test(s)) return [lo, Infinity];
  if (/less than|up to|or less|within|under|max/i.test(s)) return [0, lo];
  return [lo, m[2] ? +m[2] * unit : lo];
}
/** A notice of 30 days is "1 month" in one list and "2-4 weeks or 15-30 days" in another. */
function sameTime(want: string, options: string[]): string | null {
  const w = /^\W*\d+\s*(day|week|month)s?\W*$/i.test(want) ? daysOf(want) : null;
  if (!w) return null;
  const fits = options
    .map((o) => ({ o, d: daysOf(o) }))
    .filter((x) => x.d && x.d[0] <= w[0] && x.d[1] >= w[0])
    // the narrowest; where two meet at my number, the one that ends there
    .sort((a, b) => a.d![1] - a.d![0] - (b.d![1] - b.d![0]) || a.d![1] - b.d![1]);
  return fits[0]?.o ?? null;
}

const DEGREES: [RegExp, RegExp][] = [
  [/^(ph\.?\s?d|doctor)/i, /ph\.?\s?d|doctor/i],
  [/^(m\.?\s?b\.?\s?a)\b/i, /\bmba\b|m\.b\.a|master of business/i],
  [/^(m\.?\s?(tech|e|s|sc|a|com)\b|mca|master|post ?grad)/i, /master|post ?grad/i],
  [/^(b\.?\s?(tech|e|s|sc|a|com|arch)\b|bca|bba|bachelor|under ?grad)/i, /bachelor|under ?grad/i],
];
/** "B.Tech" is "Bachelor's Degree" in a list that knows only levels. */
export function degreeWords(want: string): string[] {
  const i = DEGREES.findIndex(([re]) => re.test(want.trim()));
  return i < 0
    ? []
    : [
        ['Doctor of Philosophy', 'Doctorate', 'PhD'],
        ['MBA', "Master's"],
        ["Master's Degree", 'Master'],
        ["Bachelor's Degree", 'Bachelor'],
      ][i]!;
}
function sameDegree(want: string, options: string[]): string | null {
  const level = DEGREES.find(([re]) => re.test(want.trim()))?.[1];
  if (!level) return null;
  const hits = options.filter((o) => level.test(o));
  return (
    hits.find((o) => /degree|^bachelor.?s?$|^master.?s?$/i.test(o)) ??
    hits.find((o) => /engineer|technology|science/i.test(o)) ??
    hits[0] ??
    null
  );
}

const NAMES: [RegExp, string][] = [
  // in capitals only: "work for us" names no country
  [/\bU\.?S\.?A?(?!\w)/, 'US'],
  [/\b(united states|america)\b/i, 'US'],
  [/\b(u\.?k\.?|united kingdom|great britain|england)(?!\w)/i, 'GB'],
  [/\b(uae|emirates|dubai)\b/i, 'AE'],
  ...Object.entries(COUNTRIES).map(([k, v]) => [new RegExp(`\\b${v}\\b`, 'i'), k] as [RegExp, string]),
];
/** The country a question names, else ''. */
export const landIn = (label: string): string => NAMES.find(([re]) => re.test(label))?.[1] ?? '';
export const isoOf = (name: string): string =>
  Object.entries(COUNTRIES).find(
    ([k, v]) => norm(v) === norm(name) || k === name.trim().toUpperCase(),
  )?.[0] ??
  landIn(name) ??
  '';
/** The country a question about work is about: named, or "where you live now"; '' = the job's. */
export const landOf = (label: string, home: string): string =>
  landIn(label) ||
  (/countr\w*.{0,30}\byou\b.{0,25}\b(based|located|resid\w+|liv(e|ing))\b|your current (country|location)/i.test(
    label,
  )
    ? home
    : '');
