import {
  type Candidate,
  type CandidateKind,
  type CaptureItem,
  type RouteCategory,
  routeCapture,
  type RouteResult,
  type TaskCandidate,
} from '@orvyn/capture';

/**
 * Capture v2 on the extension and Windows (spec 0028 §A/§F): what the words become, read by the shared router
 * (`@orvyn/capture`, rules only, no network) so the popup, the context menu and the Windows box preview and add the
 * same thing as the web and the phone. Kept free of runtime imports other than the router, because Windows bundles it
 * into `understood.js`.
 */

/** Every feature key (ADR-0005; the owner has them all). Kept in step with `MODULE_KEYS` by a test. */
export const ALL_FEATURES = [
  'today',
  'drop',
  'money',
  'library',
  'vault',
  'assistant',
  'brief',
  'chat',
  'split',
  'ipo',
  'jobs',
  'activity',
  'fill',
  'pc',
] as const;

/** The person's features for routing. Unknown (not read yet) offers everything: the server still decides. */
export function featuresFor(
  me: { role: string; entitlements?: readonly string[] } | null | undefined,
): string[] {
  if (!me || me.role === 'owner') return [...ALL_FEATURES];
  return [...(me.entitlements ?? [])];
}

export interface RouteOptions {
  features: readonly string[];
  categories?: readonly RouteCategory[];
  now?: Date;
  timeZone?: string;
}

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The router with this device's clock and zone; never throws (a reader bug must not lose the words). */
export function route(text: string, o: RouteOptions): RouteResult {
  if (!text.trim()) return { items: [] };
  try {
    return routeCapture(text, {
      now: o.now ?? new Date(),
      timeZone: o.timeZone ?? localZone(),
      features: o.features,
      categories: o.categories,
    });
  } catch {
    return { items: [] };
  }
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

/** Kinds that become something saved; the rest (ask, find, go) open ORVYN. */
export const SAVES: readonly CandidateKind[] = ['task', 'expense', 'income', 'event', 'note', 'link'];
export const saves = (c: Candidate) => SAVES.includes(c.kind);

export const rupees = (minor: number) =>
  `₹${(minor / 100).toLocaleString('en-IN', { maximumFractionDigits: minor % 100 ? 2 : 0 })}`;

const hostOf = (url: string) =>
  url
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .split(/[/?#]/)[0] ?? url;

const when = (iso: string, tz?: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: tz,
  });
const time = (iso: string, tz?: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: tz });
const day = (ymd: string) =>
  new Date(`${ymd}T12:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

/** One short line of what a candidate will be ("₹240 · Food", "Inbox", "Fri 19 Dec, 11:00–11:45"). */
export function detail(
  c: Candidate,
  o: { categories?: readonly RouteCategory[]; timeZone?: string } = {},
): string {
  switch (c.kind) {
    case 'task':
      return c.task.dueAt ? when(c.task.dueAt, o.timeZone) : c.task.dueDate ? day(c.task.dueDate) : 'Inbox';
    case 'expense':
    case 'income': {
      const cat = o.categories?.find((x) => x.id === c.categoryId)?.name ?? '';
      return [rupees(c.spend.amountMinor), c.spend.merchant, cat]
        .filter((x, i, all) => x && all.indexOf(x) === i)
        .join(' · ');
    }
    case 'event':
      return `${when(c.start, o.timeZone)}–${time(c.end, o.timeZone)}`;
    case 'note':
      return 'Library';
    case 'link':
      return `${hostOf(c.url)} · ${c.suggested === 'task' ? 'as a task' : 'to Library'}`;
    case 'ask':
      return 'Ask ORVYN';
    case 'find':
      return `“${c.query}”`;
    case 'go':
      return c.label;
  }
}

/** What the main button says for these picks (one per item). */
export function addLabel(picks: readonly Candidate[]): string {
  const saving = picks.filter(saves);
  if (picks.length === 1) {
    const c = picks[0]!;
    switch (c.kind) {
      case 'task':
        return c.inbox ? 'Add to Inbox' : 'Add to Today';
      case 'expense':
        return `Add ${rupees(c.spend.amountMinor)}`;
      case 'income':
        return `Add ${rupees(c.spend.amountMinor)} received`;
      case 'event':
        return 'Add event';
      case 'note':
        return 'Keep in Library';
      case 'link':
        return c.suggested === 'task' ? 'Add task' : 'Keep in Library';
      case 'ask':
        return 'Ask ORVYN';
      case 'find':
        return 'Find';
      case 'go':
        return `Open ${c.label}`;
    }
  }
  return saving.length ? `Add ${saving.length}` : 'Add';
}

/**
 * The thing to save for an item's pick: a link becomes what it suggests — a Library note (its words and the address),
 * or the item's own "Read …" task with the address in its notes. Null for ask / find / go.
 */
export type ToSave =
  | { kind: 'task'; task: TaskCandidate['task']; inbox: boolean; unread: boolean; notes?: string }
  | Extract<Candidate, { kind: 'expense' | 'income' | 'event' | 'note' }>;
export function toSave(item: CaptureItem, pick: Candidate): ToSave | null {
  switch (pick.kind) {
    case 'task':
      return { kind: 'task', task: pick.task, inbox: pick.inbox, unread: pick.unread };
    case 'expense':
    case 'income':
    case 'event':
    case 'note':
      return pick;
    case 'link': {
      if (pick.suggested === 'task') {
        const t = item.candidates.find((c): c is TaskCandidate => c.kind === 'task');
        if (t) return { kind: 'task', task: t.task, inbox: t.inbox, unread: false, notes: pick.url };
      }
      const title = pick.title ? pick.title.charAt(0).toUpperCase() + pick.title.slice(1) : hostOf(pick.url);
      return {
        kind: 'note',
        score: pick.score,
        title: title.length > 60 ? `${title.slice(0, 57)}…` : title,
        text: pick.title ? `${pick.title}\n\n${pick.url}` : pick.url,
      };
    }
    default:
      return null;
  }
}

/** Where ask / find / go open ORVYN on the web (a path on the web app). */
export function webPath(c: Candidate): string | null {
  const q = (s: string) => encodeURIComponent(s);
  if (c.kind === 'ask') return `/assistant?q=${q(c.question)}`;
  if (c.kind === 'find') return `/library?q=${q(c.query)}`;
  if (c.kind === 'go') return c.path.startsWith('/') && !c.path.startsWith('//') ? c.path : null;
  return null;
}
