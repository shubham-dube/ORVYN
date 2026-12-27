import { z } from 'zod';
import type { HomeAct } from './home';

/**
 * The dashboard (spec 0038): everything both apps draw, worked out once on the server. Minutes are of the person's own
 * day (0 = midnight there); amounts are in paise.
 */

export type DashTone = 'good' | 'warn' | 'bad' | 'plain';
export const DASH_GROUPS = ['money', 'mail', 'ipo', 'docs', 'work'] as const;
export type DashGroup = (typeof DASH_GROUPS)[number];
export type DashIcon = 'mail' | 'money' | 'bill' | 'drop' | 'people' | 'shield' | 'ipo' | 'code' | 'spark';

/** One thing that needs me: a title, one short line, when, and one action. */
export interface DashNeed {
  /** for `/home/items/:id/act|snooze` */
  id: string;
  group: DashGroup;
  icon: DashIcon;
  title: string;
  meta: string;
  /** "2 h", "Tomorrow", "17:00" */
  when: string | null;
  tone: DashTone;
  href: string;
  /** an outside link (the mail, the pull request) */
  url: string | null;
  /** the main action; null: opening it is the action */
  act: HomeAct | null;
}

export interface DashTask {
  id: string;
  title: string;
  done: boolean;
  atMin: number | null;
  durationMin: number | null;
  /** the day it was due ("Tue", "3 Dec") when that has passed */
  late: string | null;
}

export interface DashSpan {
  id: string;
  title: string;
  startMin: number;
  endMin: number;
}

export interface DashDue {
  /** the item's id, for "Mark paid" */
  id: string;
  name: string;
  amountMinor: number;
  /** YYYY-MM-DD */
  on: string;
  /** 0 today, 1 tomorrow, negative when late */
  days: number;
}

export interface DashIpoRow {
  id: string;
  name: string;
  sme: boolean;
  state: string;
  /** the same, for a narrow screen */
  short: string;
  tone: DashTone;
  gmpPct: number | null;
  act: HomeAct;
}

export interface HomeDash {
  nowMin: number;
  /** "Fri, 25 Dec" */
  date: string;
  /** "Good morning" */
  hello: string;
  /** "4 pm": the first hour with rain still to come today */
  rainAt: string | null;
  safe: {
    /** what today can take; null without a budget or a usual month */
    allowMinor: number | null;
    spentMinor: number;
    /** what tomorrow can take if nothing more is spent */
    tomorrowMinor: number | null;
  } | null;
  /** null: no calendar for this person */
  next: {
    /** null: nothing today or tomorrow */
    event: (DashSpan & { day: 0 | 1; joinUrl: string | null; where: string; people: string[] }) | null;
    /** free minutes left today */
    freeMin: number;
  } | null;
  tasks: { done: number; total: number; overdue: number; rows: DashTask[] } | null;
  ipo: {
    id: string;
    name: string;
    /** minutes from midnight today; past 1440 it is another day */
    closesMin: number;
    /** "17:00", "Thu 17:00" */
    closes: string;
    gmpPct: number | null;
    applied: number;
    of: number;
  } | null;
  due: DashDue | null;
  line: {
    fromMin: number;
    toMin: number;
    freeMin: number;
    meets: DashSpan[];
    focus: DashSpan[];
    pins: { kind: 'ipo' | 'card'; atMin: number; title: string }[];
  } | null;
  first: (DashNeed & { upi: boolean }) | null;
  needs: DashNeed[];
  money: {
    /** "December" */
    month: string;
    inHandMinor: number | null;
    spentMinor: number;
    /** spent less than usual by now: positive; null without a month before */
    underMinor: number | null;
    /** days in the month */
    days: number;
    /** spent by the end of each day so far */
    curve: number[];
    /** the usual month, each day; empty without a month before */
    usual: number[];
    cats: { name: string; minor: number }[];
    toCheck: number;
  } | null;
  desk: { blockedMinor: number; rows: DashIpoRow[] } | null;
  week: { days: { date: string; load: number; events: number; tasks: number }[]; note: string } | null;
  people: { netMinor: number; rows: { id: string; name: string; minor: number; sure: boolean }[] } | null;
  glance: {
    market: { name: string; last: number; changePct: number } | null;
    chats: { unread: number; names: string[] } | null;
    doc: { id: string; title: string; days: number } | null;
    pc: { awake: boolean; focusMin: number } | null;
  };
  evening: DashEvening | null;
}

export interface DashEvening {
  streak: number;
  /** already closed today */
  closed: boolean;
  focus: { min: number; bars: number[] } | null;
  /** still open today */
  left: { id: string; title: string }[];
  /** payments of today with nothing left to say about them */
  filed: number;
  /** what could be tomorrow's three; `on` is picked for me to change */
  picks: { key: string; title: string; on: boolean }[];
  allotment: {
    issueId: string;
    name: string;
    checkedAt: string | null;
    rows: { name: string; me: boolean; result: string; tone: DashTone }[];
  } | null;
  tomorrow: {
    /** "Saturday" */
    day: string;
    /** "light day", "2 meetings" */
    note: string;
    first: { atMin: number; title: string } | null;
    tasks: number;
    weather: { high: number | null; sky: string } | null;
    due: DashDue | null;
  };
}

/** POST /home/close: what tomorrow starts with. */
export const HomeCloseBody = z.object({ picks: z.array(z.string().min(1).max(120)).max(6).default([]) });
export type HomeCloseBody = z.infer<typeof HomeCloseBody>;

/** POST /home/left/:taskId: a task still open at the end of the day. */
export const HomeLeftBody = z.object({ to: z.enum(['tomorrow', 'let_go']) });
export type HomeLeftBody = z.infer<typeof HomeLeftBody>;
