import { z } from 'zod';
import type { HomeDash } from './home-dash';
import type { InboxItemView } from './inbox';

/**
 * Home (spec 0017 A, Home v2 spec 0029): one living glance — what is happening now, what needs me, how my day and money
 * are — with every item actionable in place. In the evening (after `HomeSettings.eveningAt`) it turns to tomorrow.
 */

/** What a Needs-you row can do in place (spec 0029 §B). `open` is the client's own navigation. */
export const HOME_ACT_KINDS = [
  'done',
  'task',
  'move_today',
  'open',
  'file_payment',
  'mark_paid',
  'remind_tomorrow',
  'confirm_drop',
  'apply',
  'applied',
  'remind',
  // spec 0038: a mandate approved, a message to someone who said yes, not this IPO
  'approved',
  'nudge',
  'skip',
] as const;
export type HomeActKind = (typeof HOME_ACT_KINDS)[number];

export interface HomeAct {
  kind: HomeActKind;
  label: string;
  /** open: where to go (defaults to the item's href) */
  href?: string;
  /** file_payment: the top payment waiting for a look, and its likely categories as chips (Money v2 review) */
  txId?: string;
  suggestions?: { categoryId: string; name: string }[];
  /** confirm_drop: what confirming makes */
  proposal?: 'task' | 'event' | 'expense' | 'note' | 'file';
}

/** One thing waiting on me, from any module, with actions in place. */
export interface AttentionItem {
  /**
   * Stable across requests: `mail:<inboxItemId>`, `overdue`, `reviews`, `payments`, `due:bill:<billId>`,
   * `due:recurring:<recurringId>:<YYYY-MM-DD>`, `due:iou:<iouId>`, `drop:<dropItemId>`, `ipo:<issueId>`, `doc:<docId>`.
   * Use it (URI-encoded) for `/home/items/:id/act|snooze|dismiss`.
   */
  id: string;
  kind: 'mail' | 'ipo' | 'review' | 'due' | 'payments' | 'overdue' | 'expiring' | 'drop';
  title: string;
  line: string;
  /** 0 now/today, 1 soon, 2 when you can */
  urgency: 0 | 1 | 2;
  href: string;
  /** an outside link (mail, PR) */
  url?: string | null;
  /** the time it is about (ISO instant, or YYYY-MM-DD for a date), null when there is none */
  at: string | null;
  /** up to a few in-place actions, the first is the main one (spec 0029 §B) */
  acts: HomeAct[];
  /** @deprecated kept one release for old clients: use `acts` */
  act?: { label: string; kind: 'apply' | 'done' | 'task' | 'open' };
}

export interface HomeWeather {
  now: number | null;
  sky: string;
  code: number | null;
  high: number | null;
  low: number | null;
  place: string;
  rain?: number | null;
  advice?: string | null;
}

export interface HomeEventRef {
  /** the event row (a series' occurrence carries the series id) */
  id: string;
  title: string;
  /** ISO instants */
  start: string;
  end: string;
  /** a meeting link found in the event's place or notes */
  joinUrl?: string | null;
}

/** Your day (spec 0029 §C.4) and the "Today, done" evening form. */
export interface HomeDay {
  /** open tasks due today or overdue */
  tasksLeft: number;
  /** tasks completed today */
  done: number;
  /** today's three: the ones done today stay, ticked */
  yourThree: { id: string; title: string; done: boolean }[];
  /** free time left today (from now till 20:00, gaps of 30 min or more) */
  freeMin: number;
  /** the meeting happening now */
  current: HomeEventRef | null;
  /** the next timed event today */
  next: HomeEventRef | null;
  /** today's timed events, for the ribbon */
  events: (HomeEventRef & { allDay: boolean })[];
  /** days in a row with something done, counting today */
  streak: number;
}

export interface HomeMoney {
  /** what's really yours now (spec 0014); null until a balance has been told */
  inHandMinor: number | null;
  spentTodayMinor: number;
  monthSpentMinor: number;
  /** month to date against last month to the same day: +12 = 12% more; null without last month */
  paceVsLastMonthPct: number | null;
  /** the overall monthly budget, for the pace bar; null without one */
  budgetMinor: number | null;
  /** captured payments waiting for a look */
  toCheck: number;
  nextDue: {
    billId?: string;
    recurringId?: string;
    title: string;
    amountMinor: number;
    /** YYYY-MM-DD */
    dueDate: string;
  } | null;
}

/** After the evening switch time (spec 0029 §C "Evening"). */
export interface HomeTomorrow {
  /** YYYY-MM-DD */
  date: string;
  firstEvent: HomeEventRef | null;
  tasksPlanned: number;
  billsDue: { title: string; amountMinor: number; billId?: string; recurringId?: string }[];
  weatherTomorrow: { high: number | null; low: number | null; rain: number | null; sky: string } | null;
}

export interface HomeWeekDay {
  /** YYYY-MM-DD, today first */
  date: string;
  events: number;
  tasks: number;
  /** minutes in timed events */
  busyMin: number;
}

/** The blocks that can come back stale (from the last good value) when their source is slow or failing. */
export const HOME_SOURCES = [
  'mail',
  'github',
  'tasks',
  'calendar',
  'ipo',
  'money',
  'library',
  'drop',
  'weather',
  'markets',
  // spec 0038
  'spending',
  'cards',
  'people',
  'desk',
  'chat',
  'pc',
] as const;
export type HomeSource = (typeof HOME_SOURCES)[number];

export interface HomeView {
  /** when this view was built (it may be up to a minute old) */
  generatedAt: string;
  /** today in the person's zone, and whether Home has turned to tomorrow */
  today: string;
  evening: boolean;
  greeting: string;
  /** the living line, from current facts (no AI) */
  line: string;
  weather: HomeWeather | null;
  needsYou: AttentionItem[];
  /** how many more beyond needsYou … */
  more: number;
  /** … and the items themselves (See all N) */
  moreItems: AttentionItem[];
  day: HomeDay | null;
  money: HomeMoney | null;
  /** null before the evening switch */
  tomorrow: HomeTomorrow | null;
  week: HomeWeekDay[];
  /** counts for the Spaces grid's badges, by module */
  badges: Partial<Record<'today' | 'mail' | 'money' | 'drop' | 'library' | 'ipo', number>>;
  /** sources answered from the last good value (or left out): their blocks may be old */
  stale: HomeSource[];
  /** @deprecated kept for old clients: `greeting`, `line` and `weather` above are live */
  brief: { greeting: string | null; line: string | null; weather: HomeWeather | null } | null;
  /** counts only: the important mail itself is in needsYou (spec 0029 §C, no item in two cards) */
  inbox: { important: number; top: InboxItemView[]; catchUp: string | null } | null;
  /** open IPOs not already in needsYou */
  ipos: {
    id: string;
    name: string;
    logo: string | null;
    closeDate: string | null;
    gmpPct: number | null;
    decision: string | null;
    status: string;
  }[];
  markets: { name: string; last: number; changePct: number }[];
  /** the dashboard (spec 0038): what both apps draw */
  dash: HomeDash;
}

/** POST /home/items/:id/act */
export const HomeActBody = z.object({
  kind: z.enum(HOME_ACT_KINDS),
  /** file_payment: the category chosen */
  categoryId: z.string().uuid().optional(),
});
export type HomeActBody = z.infer<typeof HomeActBody>;

export interface HomeActResult {
  ok: true;
  /** what was made, when something was (a task id, a Drop result ref) */
  ref?: string | null;
  href?: string;
}

/** POST /home/items/:id/snooze — `until` omitted means tomorrow at 09:00 in the person's zone. */
export const HomeSnoozeBody = z.object({ until: z.string().datetime({ offset: true }).optional() });
export type HomeSnoozeBody = z.infer<typeof HomeSnoozeBody>;

export const HOME_CARDS = ['hero', 'nowNext', 'needsYou', 'day', 'money', 'week', 'live', 'spaces'] as const;
export type HomeCard = (typeof HOME_CARDS)[number];

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** GET/PUT /home/settings (spec 0029 §A, AC4): kept on the server, the same on every device. */
export const HomeSettings = z.object({
  /** card order; cards missing from the list keep their default place at the end */
  cards: z
    .array(z.object({ id: z.enum(HOME_CARDS), hidden: z.boolean().default(false) }))
    .max(HOME_CARDS.length)
    .default(HOME_CARDS.map((id) => ({ id, hidden: false })))
    .refine((c) => new Set(c.map((x) => x.id)).size === c.length, 'a card is listed twice'),
  /** for the weather; falls back to the Brief's place */
  place: z
    .object({
      name: z.string().trim().min(1).max(120),
      lat: z.number().min(-90).max(90),
      lon: z.number().min(-180).max(180),
    })
    .nullable()
    .default(null),
  /** from this time Home turns to tomorrow */
  eveningAt: hhmm.default('18:00'),
});
export type HomeSettings = z.infer<typeof HomeSettings>;

/** Every card in order: the saved order first, then any card the saved list doesn't name. */
export function homeCards(s: Pick<HomeSettings, 'cards'>): { id: HomeCard; hidden: boolean }[] {
  const seen = new Set(s.cards.map((c) => c.id));
  return [...s.cards, ...HOME_CARDS.filter((id) => !seen.has(id)).map((id) => ({ id, hidden: false }))];
}
