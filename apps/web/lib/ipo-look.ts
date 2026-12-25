/** How a person or a company looks in IPO: the same letter and colour on the web and the phone, picked by name. */

const pick = (text: string, seed: number, of: number) => {
  let h = seed >>> 0;
  for (const c of text) h = (Math.imul(h, 31) + c.codePointAt(0)!) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) % of;
};

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? '';

/** One of the nine people colours, by first name. */
export const personColour = (name: string) =>
  `var(--orv-avatar-person-${pick(firstName(name).toLowerCase(), 195702378, 9)})`;

/** One of the six company colours, by the whole name. */
export const companyColour = (name: string) =>
  `var(--orv-avatar-company-${pick(name.trim().toLowerCase(), 28069177, 6)})`;

/** "NM" for Nexa Mobility, "LU" for Lumen. */
export function companyLetters(name: string): string {
  const [a = '', b = ''] = name.trim().split(/\s+/);
  return (b ? a.charAt(0) + b.charAt(0) : a.slice(0, 2)).toUpperCase();
}

const at = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`);
export const today = () => new Date().toLocaleDateString('en-CA');
export const daysTo = (d: string) =>
  Math.round((Date.parse(d) - Date.parse(`${today()}T00:00:00Z`)) / 86_400_000);
/** "26 Dec" */
export const dayMonth = (d: string) =>
  at(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }).replace('Sept', 'Sep');
/** "7 to 12 Jan", "30 Dec to 2 Jan" */
export const dayRange = (a: string, b: string) =>
  a.slice(0, 7) === b.slice(0, 7)
    ? `${Number(a.slice(8, 10))} to ${dayMonth(b)}`
    : `${dayMonth(a)} to ${dayMonth(b)}`;
export const weekday = (d: string) => at(d).toLocaleDateString('en-GB', { weekday: 'short' });
/** "Thu 26 Dec" */
export const longDay = (d: string) => `${weekday(d)} ${dayMonth(d)}`;
/** "today", "tomorrow", "Thu", "6 Jan" */
export function near(d: string): string {
  const n = daysTo(d);
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 0 && n < 7 ? weekday(d) : dayMonth(d);
}
/** "3:40 pm", "5 pm" */
export const clock = (iso: string) =>
  new Date(iso)
    .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    .toLowerCase()
    .replace(':00', '');

/** "₹1,23,456" and "−₹1,234"; `plus` adds + to gains. */
export const inr = (minor: number, plus = false) =>
  `${minor < 0 ? '−' : plus ? '+' : ''}₹${Math.abs(Math.round(minor / 100)).toLocaleString('en-IN')}`;
export const rupees = (n: number, plus = false) => inr(n * 100, plus);
/** "+19%", "−3%", with a decimal only under 10 when it matters */
export function pct(p: number, sign = true): string {
  const a = Math.abs(p);
  const t = a >= 10 || Number.isInteger(a) ? String(Math.round(a)) : a.toFixed(1).replace(/\.0$/, '');
  return `${p < 0 ? '−' : sign ? '+' : ''}${t}%`;
}
/** "20.9%": one decimal, for a GMP against the price */
export const pct1 = (p: number) => `${p < 0 ? '−' : ''}${Math.abs(p).toFixed(1).replace(/\.0$/, '')}%`;
export const crore = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')} cr`;
export const times = (n: number) => `${n.toLocaleString('en-IN', { maximumFractionDigits: 1 })}×`;
/** "18.4 lakh", "2.1 crore", "94,000" */
export function lakh(n: number): string {
  const f = (x: number) => x.toLocaleString('en-IN', { maximumFractionDigits: 1 });
  return n >= 1e7 ? `${f(n / 1e7)} crore` : n >= 1e5 ? `${f(n / 1e5)} lakh` : n.toLocaleString('en-IN');
}

/** "Closes Thu, 5 pm", "Opens Mon", "Allotment today", "Lists Fri" — and whether it presses. */
export function moment(i: {
  status: string;
  openDate: string | null;
  closeDate: string | null;
  allotmentDate: string | null;
  listingDate: string | null;
}): { text: string; tone: 'warn' | 'plain' | 'good' } {
  if (i.status === 'open')
    return i.closeDate
      ? { text: `Closes ${near(i.closeDate)}, 5 pm`, tone: 'warn' }
      : { text: 'Open now', tone: 'warn' };
  if (i.status === 'upcoming')
    return { text: i.openDate ? `Opens ${near(i.openDate)}` : 'Dates soon', tone: 'plain' };
  if (i.status === 'closed')
    return i.allotmentDate && daysTo(i.allotmentDate) >= 0
      ? { text: `Allotment ${near(i.allotmentDate)}`, tone: 'plain' }
      : { text: i.listingDate ? `Lists ${near(i.listingDate)}` : 'Closed', tone: 'plain' };
  return { text: i.listingDate ? `Listed ${near(i.listingDate)}` : 'Listed', tone: 'plain' };
}
