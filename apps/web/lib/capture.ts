import type { Candidate, CandidateKind, CaptureItem } from '@orvyn/capture';
import { MODULE_KEYS } from '@orvyn/contracts';
import type { SpanKind } from '@orvyn/today-parse';

/**
 * Capture v2 on the web (spec 0028 §B): the pure parts of the bar — what each kind is called, which words to
 * highlight, what the clipboard chip offers, how sure the rules were, and the "Just captured" list. Tested in
 * test/capture.test.ts; the bar itself is components/command-bar.tsx.
 */

/** The person's features for the router: the owner has every module (ADR-0005; the server still decides). */
export function featuresOf(
  me: { role: string; entitlements: readonly string[] } | null | undefined,
): string[] {
  if (!me) return [];
  return me.role === 'owner' ? [...MODULE_KEYS] : [...me.entitlements];
}

export const KIND_LABEL: Record<CandidateKind, string> = {
  task: 'Task',
  expense: 'Payment',
  income: 'Income',
  event: 'Event',
  note: 'Note',
  link: 'Link',
  ask: 'Ask',
  find: 'Find',
  go: 'Open',
};

/** Kinds that make something when added; ask answers in place, find and go open things. */
export const MAKES: readonly CandidateKind[] = ['task', 'expense', 'income', 'event', 'note', 'link'];
export const makes = (c: Candidate | undefined) => !!c && MAKES.includes(c.kind);

/** The "Becomes" chips for an item: every kind the router offered, except search and navigation (they are results). */
export const becomes = (item: CaptureItem): Candidate[] =>
  item.candidates.filter((c) => c.kind !== 'find' && c.kind !== 'go');

/** The next kind for Tab (step 1) or Shift+Tab (step -1). */
export function cycleKind(item: CaptureItem, current: CandidateKind, step: 1 | -1): CandidateKind {
  const kinds = becomes(item).map((c) => c.kind);
  if (!kinds.length) return current;
  const at = Math.max(0, kinds.indexOf(current));
  return kinds[(at + step + kinds.length) % kinds.length]!;
}

/** The candidate shown for an item: the one picked by the person, else the router's first. */
export const pickOf = (item: CaptureItem, picked?: CandidateKind): Candidate | undefined =>
  (picked && item.candidates.find((c) => c.kind === picked)) || item.candidates[0];

/**
 * Sure enough to make without a second look: a strong rule reading that the server doesn't need to read again.
 * Below this the bar also offers "Drop it" (the AI suggests, the person confirms in Drop).
 */
export function isSure(c: Candidate | undefined): boolean {
  if (!c) return false;
  if (c.kind === 'task' && c.unread) return false;
  return c.score >= 0.75 || (c.kind === 'task' && c.score >= 0.6);
}

// ------------------------------------------------------------------ highlighted words

export type Mark = SpanKind | 'amount' | 'category' | 'link' | 'prefix';
export interface Run {
  text: string;
  mark: Mark | null;
}

const AMOUNT = /(?:₹|\brs\.?\s*|\binr\s*)?\d[\d,]*(?:\.\d{1,2})?(?:\s*k\b)?/gi;
const CATEGORY_WORDS =
  /\b(lunch|dinner|breakfast|snacks?|coffee|tea|chai|food|restaurant|cafe|groceries|grocery|vegetables|veggies|milk|fruits?|cab|auto|taxi|metro|bus|parking|toll|petrol|diesel|fuel|rent|medicine|doctor|hospital|pharmacy|clinic|movies?|concert|recharge|electricity|wifi|internet|bill|clothes|shoes|shopping|gift|donation|flight|hotel|trip|salary|refund)\b/i;
const LINK =
  /\bhttps?:\/\/[^\s<>"']+|\b(?:www\.)?[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|in|org|net|io|dev|app|co|ai|me)(?:\/[^\s<>"']*)?/i;
const PREFIX = /^(note|idea|remember|task|todo|to-do|ask|q|find|search)\s*:\s*/i;

const amountValue = (s: string) => {
  const k = /k\s*$/i.test(s);
  const n = Number(s.replace(/₹|rs\.?|inr|k|\s|,/gi, ''));
  return Number.isFinite(n) ? Math.round(n * (k ? 1000 : 1) * 100) : NaN;
};

/** Where an item's highlighted words sit, relative to the item's own text. */
function itemMarks(item: CaptureItem, pick: Candidate | undefined): [number, number, Mark][] {
  const out: [number, number, Mark][] = [];
  const t = item.text;
  const pre = PREFIX.exec(t);
  const shift = pre ? pre[0].length : 0;
  if (pre) out.push([0, pre[0].trimEnd().length, 'prefix']);
  const kind = pick?.kind;
  if (kind === 'expense' || kind === 'income') {
    const minor = pick && 'spend' in pick ? pick.spend.amountMinor : 0;
    for (const m of t.matchAll(AMOUNT)) {
      if (amountValue(m[0]) === minor) {
        out.push([m.index, m.index + m[0].trimEnd().length, 'amount']);
        break;
      }
    }
    const cat = CATEGORY_WORDS.exec(t);
    if (cat) out.push([cat.index, cat.index + cat[0].length, 'category']);
    return out;
  }
  if (kind === 'link') {
    const l = LINK.exec(t);
    if (l) out.push([l.index, l.index + l[0].length, 'link']);
    return out;
  }
  // a task or an event: the task reader's own spans (the event is read from the same words)
  const task = item.candidates.find((c) => c.kind === 'task');
  if ((kind === 'task' || kind === 'event') && task && task.kind === 'task')
    for (const s of task.task.spans) out.push([s.start + shift, s.end + shift, s.kind]);
  return out;
}

/**
 * The field's text cut into runs, the words the rules read marked (date, time, amount, category…). Items are found in
 * the text in order; marks that overlap keep the first.
 */
export function highlightRuns(text: string, items: CaptureItem[], picks: (Candidate | undefined)[]): Run[] {
  const marks: [number, number, Mark][] = [];
  let from = 0;
  items.forEach((item, i) => {
    const at = text.indexOf(item.text, from);
    if (at < 0) return;
    from = at + item.text.length;
    for (const [s, e, m] of itemMarks(item, picks[i])) if (e > s) marks.push([at + s, at + e, m]);
  });
  marks.sort((a, b) => a[0] - b[0]);
  const runs: Run[] = [];
  let pos = 0;
  for (const [s, e, m] of marks) {
    if (s < pos || e > text.length) continue;
    if (s > pos) runs.push({ text: text.slice(pos, s), mark: null });
    runs.push({ text: text.slice(s, e), mark: m });
    pos = e;
  }
  if (pos < text.length) runs.push({ text: text.slice(pos), mark: null });
  return runs;
}

// ------------------------------------------------------------------ the clipboard chip

/** One-time codes and secrets are never offered (spec 0028 §B5). */
export function looksLikeCode(text: string): boolean {
  const t = text.trim();
  if (/^\d{4,8}$/.test(t)) return true;
  if (/\b(otp|one[- ]time|verification|passcode|pin|password|cvv|code)\b/i.test(t) && /\b\d{4,8}\b/.test(t))
    return true;
  // a long run of letters and digits with no spaces: a token or key
  return /^[A-Za-z0-9_\-+/=]{20,}$/.test(t) && /\d/.test(t) && !/^https?:/i.test(t);
}

export interface ClipChip {
  kind: 'link' | 'amount';
  /** what the chip says, e.g. `Paste amazon.in/…` */
  label: string;
  text: string;
}

const shortUrl = (u: string) => {
  const bare = u.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  const [host, ...rest] = bare.split('/');
  return rest.join('/').length ? `${host}/…` : (host ?? bare);
};

/** What the clipboard offers: a link or an amount only; anything else (and anything code-like) is not shown. */
export function clipboardChip(raw: string | null | undefined): ClipChip | null {
  const t = (raw ?? '').trim();
  if (!t || t.length > 500 || t.includes('\n') || looksLikeCode(t)) return null;
  if (/^(https?:\/\/|www\.)\S+$/i.test(t)) return { kind: 'link', label: `Paste ${shortUrl(t)}`, text: t };
  const m = /^(?:₹|rs\.?|inr)\s*(\d[\d,]*(?:\.\d{1,2})?)$|^(\d[\d,]*(?:\.\d{1,2})?)\s*(?:₹|rs\.?|inr)$/i.exec(
    t,
  );
  if (m) {
    const n = Number((m[1] ?? m[2])!.replace(/,/g, ''));
    if (n >= 1)
      return {
        kind: 'amount',
        label: `Paste ₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
        text: `₹${(m[1] ?? m[2])!} `,
      };
  }
  return null;
}

// ------------------------------------------------------------------ just captured

export type MadeEntity = 'task' | 'event' | 'payment' | 'note' | 'drop';
export interface Made {
  /** the created record's id */
  id: string;
  entity: MadeEntity;
  /** the kind it was made as (for the icon) */
  kind: CandidateKind | 'drop';
  label: string;
  detail: string;
  /** where Open goes */
  path: string;
  /** ms since epoch */
  at: number;
}

export const RECENT_KEY = 'orvyn.capture.recent';
export const KEEP_OPEN_KEY = 'orvyn.capture.keepOpen';

/** The newest first, at most `max`; the same record twice is kept once. */
export function pushRecent(list: readonly Made[], made: readonly Made[], max = 3): Made[] {
  const fresh = [...made].reverse();
  return [...fresh, ...list.filter((m) => !fresh.some((f) => f.id === m.id))].slice(0, max);
}

export function readRecent(raw: string | null): Made[] {
  try {
    const v = JSON.parse(raw ?? '[]') as unknown;
    return Array.isArray(v)
      ? v.filter((m): m is Made => !!m && typeof m === 'object' && typeof (m as Made).id === 'string')
      : [];
  } catch {
    return [];
  }
}

/** The words for one undoable toast: "Added 3" or the one thing. */
export function toastTitle(made: readonly Made[]): string {
  if (made.length !== 1) return `Added ${made.length}`;
  const m = made[0]!;
  switch (m.entity) {
    case 'task':
      return m.detail === 'Inbox' ? 'In your Inbox' : 'Added to Today';
    case 'event':
      return 'Added to your calendar';
    case 'payment':
      return 'Added to Money';
    case 'note':
      return 'Kept in Library';
    case 'drop':
      return 'Dropped';
  }
}
