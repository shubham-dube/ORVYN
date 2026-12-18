import { parseSpend, type SpendEntry } from '@orvyn/money';
import { looksUnread, parseTask, type Parsed } from '@orvyn/today-parse';
import { type GoCommand, matchGo } from './go';

/**
 * The capture router (spec 0028 §A): whatever is typed, said or pasted is read by ORVYN's own rules (no network, no
 * AI) into ranked candidates — task, payment, event, note, link, question, search or navigation. Every surface runs
 * this same code (a Dart port on the phone shares `fixtures/route.json`), so the same words preview the same thing
 * everywhere. The first candidate is the pick; the rest are what the "Becomes" chips can switch to.
 */

export interface RouteCategory {
  id: string;
  name: string;
  slug: string | null;
}
export interface RouteAccount {
  id: string;
  name: string;
  institution?: string | null;
  last4?: string | null;
  kind: string;
}
export interface RouteContext {
  now: Date;
  timeZone: string;
  /** the person's features (entitlement keys): 'today', 'money', 'library', 'vault', 'assistant', … */
  features: readonly string[];
  categories?: readonly RouteCategory[];
  accounts?: readonly RouteAccount[];
  /** Today's projects, so "@work" resolves */
  projects?: readonly { id: string; name: string }[];
}

interface Base {
  /** 0–1: how sure the rules are; the list is sorted by it */
  score: number;
}
export type TaskCandidate = Base & {
  kind: 'task';
  task: Parsed;
  /** no day and no time: it goes to the Inbox (spec 0012 A5), with a one-tap Today chip */
  inbox: boolean;
  /** words that look like a date the rules didn't use: worth asking the server (`POST /today/parse`, ai) on Add */
  unread: boolean;
};
export type MoneyCandidate = Base & {
  kind: 'expense' | 'income';
  spend: SpendEntry;
  /** the person's category for `spend.category` (by slug, then by name), or null */
  categoryId: string | null;
  /** the account named in the words ("hdfc", "card 1234", "cash"), or null */
  accountId: string | null;
};
export type EventCandidate = Base & {
  kind: 'event';
  title: string;
  /** ISO instants */
  start: string;
  end: string;
  durationMin: number;
};
export type NoteCandidate = Base & { kind: 'note'; title: string; text: string };
export type LinkCandidate = Base & {
  kind: 'link';
  url: string;
  /** the words around the link, or null */
  title: string | null;
  /** what keeping it should make: a note in Library, or a task ("Read …") */
  suggested: 'note' | 'task';
};
export type AskCandidate = Base & { kind: 'ask'; question: string };
export type FindCandidate = Base & { kind: 'find'; query: string };
export type GoCandidate = Base & { kind: 'go'; route: string; path: string; label: string };

export type Candidate =
  | TaskCandidate
  | MoneyCandidate
  | EventCandidate
  | NoteCandidate
  | LinkCandidate
  | AskCandidate
  | FindCandidate
  | GoCandidate;
export type CandidateKind = Candidate['kind'];

export interface CaptureItem {
  /** this item's own words (after splitting) */
  text: string;
  /** ranked; [] only when the person has none of the features this could become */
  candidates: Candidate[];
}
export interface RouteResult {
  items: CaptureItem[];
}

// ------------------------------------------------------------------ cues

/** Words that say "this is money", so "call mom at 6" is never read as ₹6 (the same cue Drop's rules use). */
export const MONEY_CUE =
  /₹|\brs\.?\s*\d|\brupees?\b|\binr\b|\bspent\b|\bpaid\b|\bgot\b.*\d|\breceived\b|\bcredited\b|\bdebited\b|\bsalary\b|\brefund\b|\d\s*k\b/i;
/** A to-do starts with what to do: "pay rent on the 1st" is a task, not a payment already made. */
export const TODO_VERB =
  /^(pay|call|buy|book|send|renew|submit|email|mail|remind|meet|visit|pick up|drop|collect|fix|clean|cancel|order|check|ask|tell|text|message|apply|file|finish|start|plan|schedule|get|read|watch|review|write|reply|go|take|bring|return|wash|do|make|prepare|update|print|clear|transfer)\b/i;
/** A meeting-like thing at a time is an event; a plain to-do at a time is a task. */
export const EVENT_CUE =
  /\b(meeting|meet|appointment|appt|interview|call with|lunch with|dinner with|breakfast with|coffee with|party|wedding|class|session|standup|stand-up|sync|demo|webinar|flight|concert|movie with|catch up|catch-up|1:1|one on one)\b/i;
const QUESTION_START =
  /^(what|what's|whats|how|when|when's|where|who|whom|whose|which|why|did i|do i|do we|does|is there|is my|are there|are my|can i|can you|could you|should i|have i|has|was|were|how's|tell me|show me how)\b/i;
const FIND_START =
  /^(?:find|search(?:\s+for)?|look\s*up|lookup|where(?:'s|\s+is|\s+are)(?:\s+my)?|show\s+me\s+(?:my\s+)?)\s+(.+?)\??$/i;
const URL =
  /\bhttps?:\/\/[^\s<>"']+|\b(?:www\.)?[a-z0-9][a-z0-9-]{0,62}(?:\.[a-z0-9-]{1,62})*\.(?:com|in|org|net|io|dev|app|co|ai|me|xyz|edu|gov|info|so|gg|ly|tv)(?:\/[^\s<>"']*)?/i;
const LINK_TASK = /^(read|watch|check|buy|review|listen|try|book|apply|reply|order|look at|see)\b/i;
/** Explicit kinds: "note: …", "task: …", "ask: …", "find: …", "? …". */
const PREFIX = /^(note|idea|remember|task|todo|to-do|ask|q|find|search)\s*:\s*(.+)$/is;

const has = (ctx: RouteContext, f: string | null) => f === null || ctx.features.includes(f);

// ------------------------------------------------------------------ one item

/** Ranked candidates for one item's words. */
export function routeOne(text: string, ctx: RouteContext): Candidate[] {
  const raw = text.trim();
  if (!raw) return [];
  const out: Candidate[] = [];
  const add = (c: Candidate | null) => {
    if (c && !out.some((o) => o.kind === c.kind)) out.push(c);
  };

  // an explicit prefix wins outright
  const pre = PREFIX.exec(raw);
  const forced = pre ? pre[1]!.toLowerCase() : null;
  const t = pre ? pre[2]!.trim() : raw;
  if (forced === 'note' || forced === 'idea' || forced === 'remember') add(note(t, ctx, 1));
  if (forced === 'task' || forced === 'todo' || forced === 'to-do') add(task(t, ctx, 1));
  if (forced === 'ask' || forced === 'q') add(ask(t, ctx, 1));
  if (forced === 'find' || forced === 'search') add(find(t, 1));

  // navigation: "open vault", "settings"
  const go = matchGo(t, (f) => has(ctx, f));
  if (go) add(goTo(go, 0.95));

  // a link
  const url = URL.exec(t)?.[0];
  if (url) {
    const words = t.replace(url, ' ').replace(/\s+/g, ' ').trim();
    const suggested =
      LINK_TASK.test(words) || parsed(words, ctx).dueDate || parsed(words, ctx).dueAt ? 'task' : 'note';
    if (has(ctx, 'library') || has(ctx, 'today'))
      add({
        kind: 'link',
        score: 0.9,
        url: /^https?:/i.test(url) ? url : `https://${url}`,
        title: words || null,
        suggested: suggested === 'task' && has(ctx, 'today') ? 'task' : has(ctx, 'library') ? 'note' : 'task',
      });
    add(task(words ? (LINK_TASK.test(words) ? words : `Read ${words}`) : `Read ${hostOf(url)}`, ctx, 0.5));
    add(note(t, ctx, 0.45));
    return rank(out);
  }

  // a search, then a question
  const f = FIND_START.exec(t);
  if (f && !forced) add(find(f[1]!, 0.92));
  const question = /\?\s*$/.test(t) || QUESTION_START.test(t);
  if (question && !forced) {
    add(ask(t, ctx, 0.9));
    if (!f) add(find(t.replace(/\?+\s*$/, ''), 0.3));
  }

  // long or many-sentence text is a note first
  const sentences = t.split(/[.!?]\s+/).filter((s) => s.trim().length > 2).length;
  const longText = t.length > 140 || (sentences >= 3 && t.length > 80);

  // money
  const p = parsed(t, ctx);
  const money = has(ctx, 'money') ? spend(t, p, ctx) : null;
  // a task or an event
  const when = p.dueAt || p.dueDate;
  const eventy = !!p.dueAt && (EVENT_CUE.test(t) || !!p.durationMin);

  if (money && !longText) add(money);
  if (eventy && !money) add(event(p, ctx, 0.85));
  add(task(t, ctx, when ? 0.8 : longText ? 0.4 : 0.6, p));
  if (p.dueAt && !eventy) add(event(p, ctx, 0.3));
  add(note(t, ctx, longText ? 0.85 : 0.35));
  if (!question && has(ctx, 'assistant')) add(ask(t, ctx, 0.1));
  return rank(out);
}

function rank(c: Candidate[]): Candidate[] {
  // stable: equal scores keep the order added
  return c
    .map((x, i) => [x, i] as const)
    .sort((a, b) => b[0].score - a[0].score || a[1] - b[1])
    .map(([x]) => x);
}

const parsed = (t: string, ctx: RouteContext): Parsed =>
  parseTask(t, {
    now: ctx.now,
    timeZone: ctx.timeZone,
    projects: ctx.projects ? [...ctx.projects] : undefined,
  });

function task(t: string, ctx: RouteContext, score: number, p?: Parsed): TaskCandidate | null {
  if (!has(ctx, 'today') || !t.trim()) return null;
  const task = p ?? parsed(t, ctx);
  if (!task.title.trim()) return null;
  return {
    kind: 'task',
    score,
    task,
    inbox: !task.dueDate && !task.dueAt,
    unread: looksUnread(task),
  };
}

function event(p: Parsed, ctx: RouteContext, score: number): EventCandidate | null {
  if (!has(ctx, 'today') || !p.dueAt || !p.title.trim()) return null;
  const durationMin = p.durationMin ?? 60;
  const start = new Date(p.dueAt);
  return {
    kind: 'event',
    score,
    title: p.title,
    start: start.toISOString(),
    end: new Date(start.getTime() + durationMin * 60_000).toISOString(),
    durationMin,
  };
}

function note(t: string, ctx: RouteContext, score: number): NoteCandidate | null {
  if (!has(ctx, 'library') || !t.trim()) return null;
  const first = t.split('\n')[0]!.trim();
  const title = first.length > 60 ? `${first.slice(0, 57).replace(/\s+\S*$/, '')}…` : first;
  return { kind: 'note', score, title: title.charAt(0).toUpperCase() + title.slice(1), text: t };
}

function ask(t: string, ctx: RouteContext, score: number): AskCandidate | null {
  return has(ctx, 'assistant') ? { kind: 'ask', score, question: t } : null;
}

function find(q: string, score: number): FindCandidate | null {
  const query = q.trim().replace(/\?+$/, '').trim();
  return query ? { kind: 'find', score, query } : null;
}

function goTo(g: GoCommand, score: number): GoCandidate {
  return { kind: 'go', score, route: g.id, path: g.path, label: g.label };
}

function hostOf(url: string): string {
  return (
    url
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .split(/[/?#]/)[0] ?? url
  );
}

/**
 * A payment when the words clearly talk money: an amount of at least ₹1 and a money word, a known merchant or a
 * spending category — and not a to-do ("pay rent on the 1st"), and not a time the task reader used ("call mom at 5").
 */
function spend(t: string, p: Parsed, ctx: RouteContext): MoneyCandidate | null {
  if (TODO_VERB.test(t)) return null;
  const s = parseSpend(t, { now: ctx.now, timeZone: ctx.timeZone });
  if (!s || s.amountMinor < 100) return null;
  const cue = MONEY_CUE.test(t);
  if (!cue && !s.category && !s.merchant) return null;
  // the number was the time ("dinner with Riya at 8"): not money unless it says so
  if (!cue && p.dueAt && !s.time) {
    const amount = String(s.amountMinor / 100);
    const timeSpan = p.spans.find((x) => x.kind === 'time' && x.text.includes(amount));
    if (timeSpan || s.amountMinor < 1000) return null;
  }
  return {
    kind: s.direction === 'credit' ? 'income' : 'expense',
    score: cue ? 0.9 : 0.75,
    spend: s,
    categoryId: categoryFor(t, s, ctx.categories),
    accountId: accountFor(t, ctx.accounts),
  };
}

function categoryFor(t: string, s: SpendEntry, cats?: readonly RouteCategory[]): string | null {
  if (!cats?.length) return null;
  if (s.category) {
    const bySlug = cats.find((c) => c.slug === s.category);
    if (bySlug) return bySlug.id;
  }
  const lower = t.toLowerCase();
  const byName = cats.find(
    (c) => c.name.length >= 3 && new RegExp(`\\b${esc(c.name.toLowerCase())}\\b`).test(lower),
  );
  return byName?.id ?? null;
}

/** "from hdfc", "on my axis card", "card 1234", "cash": the account it was paid from. */
function accountFor(t: string, accounts?: readonly RouteAccount[]): string | null {
  if (!accounts?.length) return null;
  const lower = t.toLowerCase();
  const last4 = /\b(?:card|a\/c|ac|account|xx|ending)\s*(?:no\.?\s*)?(?:x+)?(\d{4})\b/i.exec(t)?.[1];
  if (last4) {
    const hit = accounts.find((a) => a.last4 === last4);
    if (hit) return hit.id;
  }
  if (/\bcash\b/.test(lower)) {
    const cash = accounts.find((a) => a.kind === 'cash');
    if (cash) return cash.id;
  }
  const named = accounts.filter((a) =>
    [a.name, a.institution ?? '']
      .filter((w) => w.trim().length >= 3)
      .some((w) => new RegExp(`\\b${esc(w.toLowerCase())}\\b`).test(lower)),
  );
  return named.length === 1 ? named[0]!.id : null;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
