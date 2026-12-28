import { Inject, Injectable } from '@nestjs/common';
import {
  type AttentionItem,
  type BriefMarkets,
  type BriefWeather,
  type DashDue,
  type DashEvening,
  type DashIpoRow,
  type DashNeed,
  type DashSpan,
  type DashTask,
  type DropProposal,
  formatMoney,
  type HomeAct,
  type HomeDash,
  type HomeDay,
  type HomeSource,
  type InboxItemView,
} from '@orvyn/contracts';
import { addDays, wallIn } from '@orvyn/today-parse';
import { and, eq, gte, isNull, lt, lte, sql } from 'drizzle-orm';
import { DB, type Db } from '../../db/db.module';
import { ActivityService } from '../activity/activity.service';
import { CalendarService } from '../calendar/calendar.service';
import { ChatService } from '../chat/chat.service';
import { ScreensService } from '../ipo/screens.service';
import { libraryDocs } from '../library/library.schema';
import { CardsService } from '../money/cards.service';
import { moneyAccounts, moneyCategories, moneyTransactions } from '../money/money.schema';
import { PeopleService } from '../money/people.service';
import type { todayTasks } from '../today/today.schema';
import { homeDays } from './brief.schema';
import type { BriefService } from './brief.service';
import {
  ago,
  dateLine,
  dayNote,
  daysBetween,
  hhmm,
  hourWord,
  monthCurves,
  monthName,
  monthsBefore,
  nearDay,
  row,
  safeToday,
  toneOf,
  topCategories,
  weekday,
  weekNote,
} from './dash';

type Clock = ReturnType<BriefService['clock']>;
type Task = typeof todayTasks.$inferSelect & { day: string | null };
/** An event on its day, its id the event row's. */
interface Occurrence {
  eventId: string;
  title: string;
  allDay: boolean;
  start: string | null;
  end: string | null;
  startDate: string | null;
  endDate: string | null;
  location: string;
  joinUrl: string | null;
}
type Src = <T>(name: HomeSource, on: boolean, fn: () => Promise<T>, fallback: T) => Promise<T>;

/** What Home already read (spec 0029), so nothing is asked twice. */
export interface DashKnown {
  c: Clock;
  evening: boolean;
  greeting: string;
  /** Needs-you items of spec 0029, in order, without those snoozed or dismissed */
  items: AttentionItem[];
  hidden: Set<string>;
  mails: InboxItemView[];
  top: {
    amountMinor: number;
    currency: string;
    credit: boolean;
    name: string;
  } | null;
  drop: { id: string; proposal: DropProposal; photo: boolean } | null;
  docs: { id: string; title: string; expiresOn: string | null }[];
  tasks: { open: Task[]; done: Task[]; streak: number } | null;
  cal: Occurrence[];
  day: HomeDay | null;
  money: {
    inHandMinor: number | null;
    spentTodayMinor: number;
    monthSpentMinor: number;
    budgetMinor: number | null;
    toCheck: number;
  } | null;
  weather: BriefWeather | null;
  markets: BriefMarkets | null;
}

const CLOSE = 17 * 60;
const FROM = 7 * 60;
const TO = 23 * 60;
const SOON = 4;
const IPO_HREF = (id: string) => `/ipo/${id}`;

/**
 * The dashboard (spec 0038): one answer both apps draw. Reads other modules through their services (and a few tables
 * read-only, always by owner); each source within Home's budgets.
 */
@Injectable()
export class DashService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly cards: CardsService,
    private readonly people: PeopleService,
    private readonly screens: ScreensService,
    private readonly chat: ChatService,
    private readonly activity: ActivityService,
    private readonly calendar: CalendarService,
  ) {}

  // ------------------------------------------------------------------ sources

  /** Spending of each day of this month and the three before, and this month's by category. Transfers never count. */
  private async spending(ownerId: string, c: Clock) {
    const from = `${monthsBefore(c.today).at(-1)}-01`;
    const spent = and(
      eq(moneyTransactions.ownerId, ownerId),
      isNull(moneyTransactions.deletedAt),
      eq(moneyTransactions.direction, 'debit'),
      eq(moneyTransactions.transfer, false),
      eq(moneyTransactions.counted, true),
      lt(moneyTransactions.occurredAt, c.dayEnd),
    );
    const day = sql<string>`to_char(${moneyTransactions.occurredAt} at time zone ${c.tz}, 'YYYY-MM-DD')`;
    const [days, cats, filed] = await Promise.all([
      this.db
        .select({ day: day.as('d'), minor: sql<string>`sum(${moneyTransactions.amountMinor})` })
        .from(moneyTransactions)
        .where(and(spent, gte(moneyTransactions.occurredAt, new Date(`${addDays(from, -1)}T00:00:00Z`))))
        .groupBy(sql`d`),
      this.db
        .select({ name: moneyCategories.name, minor: sql<string>`sum(${moneyTransactions.amountMinor})` })
        .from(moneyTransactions)
        .leftJoin(
          moneyCategories,
          and(eq(moneyCategories.id, moneyTransactions.categoryId), eq(moneyCategories.ownerId, ownerId)),
        )
        .where(and(spent, gte(moneyTransactions.occurredAt, c.monthStart)))
        .groupBy(moneyCategories.name),
      this.db
        .select({ n: sql<string>`count(*)` })
        .from(moneyTransactions)
        .where(
          and(
            eq(moneyTransactions.ownerId, ownerId),
            isNull(moneyTransactions.deletedAt),
            eq(moneyTransactions.reviewed, true),
            gte(moneyTransactions.occurredAt, c.dayStart),
            lt(moneyTransactions.occurredAt, c.dayEnd),
          ),
        ),
    ]);
    return {
      perDay: new Map(days.map((d) => [d.day, Number(d.minor)] as const)),
      cats: cats.map((x) => ({ name: x.name, minor: Number(x.minor) })),
      filed: Number(filed[0]?.n ?? 0),
    };
  }

  /** Card dues still to pay, each with the account it was last paid from. */
  private async dues(ownerId: string, c: Clock) {
    const due = (await this.cards.cards(ownerId)).dues.dues.filter((d) => d.leftMinor > 0);
    if (!due.length) return [];
    const [accounts, paid] = await Promise.all([
      this.db
        .select({ id: moneyAccounts.id, name: moneyAccounts.name })
        .from(moneyAccounts)
        .where(and(eq(moneyAccounts.ownerId, ownerId), isNull(moneyAccounts.deletedAt))),
      this.db
        .select({
          to: moneyTransactions.toAccountId,
          from: moneyTransactions.accountId,
          at: moneyTransactions.occurredAt,
        })
        .from(moneyTransactions)
        .where(
          and(
            eq(moneyTransactions.ownerId, ownerId),
            isNull(moneyTransactions.deletedAt),
            sql`${moneyTransactions.toAccountId} is not null`,
            gte(moneyTransactions.occurredAt, new Date(c.now.getTime() - 120 * 86_400_000)),
          ),
        ),
    ]);
    return due.map((d) => {
      const last = paid
        .filter((p) => p.to === d.id && p.from)
        .sort((a, b) => b.at.getTime() - a.at.getTime())[0];
      return {
        id: `due:card:${d.id}:${d.dueOn}`,
        name: d.name,
        amountMinor: d.leftMinor,
        on: d.dueOn,
        usual: accounts.find((a) => a.id === last?.from)?.name ?? null,
      };
    });
  }

  private async nextDoc(ownerId: string, c: Clock) {
    return this.db
      .select({ id: libraryDocs.id, title: libraryDocs.title, expiresOn: libraryDocs.expiresOn })
      .from(libraryDocs)
      .where(
        and(
          eq(libraryDocs.ownerId, ownerId),
          isNull(libraryDocs.deletedAt),
          gte(libraryDocs.expiresOn, c.today),
          lte(libraryDocs.expiresOn, addDays(c.today, 90)),
        ),
      )
      .orderBy(libraryDocs.expiresOn)
      .limit(6);
  }

  private async pc(ownerId: string, c: Clock) {
    const d = await this.activity.day(ownerId, c.today, c.tz);
    const pcs = d.devices.filter((x) => x.kind === 'pc');
    if (!pcs.length || !d.activeMs) return null;
    const last = Math.max(...pcs.flatMap((x) => x.blocks.map((b) => Date.parse(b.end))));
    // six parts of the day, 8 to 20 and the evening after it
    const part = (a: number, b: number) => d.hours.slice(a, b).reduce((s, x) => s + x, 0);
    const parts = [part(0, 10), part(10, 12), part(12, 14), part(14, 16), part(16, 19), part(19, 24)];
    const most = Math.max(1, ...parts);
    return {
      awake: c.now.getTime() - last < 15 * 60_000,
      focusMin: Math.round((d.deepMs || d.activeMs) / 60_000),
      bars: parts.map((x) => Math.round((x / most) * 100)),
    };
  }

  // ------------------------------------------------------------------ building

  async build(ownerId: string, k: DashKnown, has: (m: string) => boolean, src: Src): Promise<HomeDash> {
    const { c } = k;
    const [spending, dues, balances, desk, chats, pc, docs, guests, closed] = await Promise.all([
      src('spending', has('money'), () => this.spending(ownerId, c), null),
      src('cards', has('money'), () => this.dues(ownerId, c), []),
      src('people', has('money'), () => this.people.balances(ownerId), []),
      src('desk', has('ipo'), () => this.screens.home(ownerId), null),
      src('chat', has('chat'), () => this.chat.unread(ownerId), null),
      src('pc', has('activity'), () => this.pc(ownerId, c), null),
      src('library', has('library'), () => this.nextDoc(ownerId, c), []),
      this.calendar
        .guests(ownerId, [...new Set(k.cal.map((e) => e.eventId))])
        .catch(() => new Map<string, string[]>()),
      this.db
        .select({ picks: homeDays.picks })
        .from(homeDays)
        .where(and(eq(homeDays.ownerId, ownerId), eq(homeDays.day, c.today))),
    ]);
    const nowMin = this.minute(c.now.toISOString(), c, c.today);
    const curves = spending ? monthCurves(spending.perDay, c.today) : null;
    const safe = k.money
      ? {
          ...safeToday({
            budgetMinor: k.money.budgetMinor,
            usual: curves?.usual ?? [],
            spentMonthMinor: curves?.curve.at(-1) ?? k.money.monthSpentMinor,
            spentTodayMinor: k.money.spentTodayMinor,
            today: c.today,
          }),
          spentMinor: k.money.spentTodayMinor,
        }
      : null;
    const cardDues: (DashDue & { usual: string | null })[] = dues
      .filter((d) => !k.hidden.has(d.id))
      .map((d) => ({ ...d, days: daysBetween(c.today, d.on) }));
    const due = cardDues.find((d) => d.days <= 14) ?? null;
    const ipoRows = desk?.rows ?? [];
    const closing = ipoRows
      .filter((r) => r.status === 'open' && r.closeDate && r.decision !== 'skipped')
      .map((r) => ({ r, min: daysBetween(c.today, r.closeDate!) * 1440 + CLOSE }))
      .filter((x) => x.min > nowMin)
      .sort((a, b) => a.min - b.min || b.r.applied - a.r.applied)[0];

    const { first, needs } = this.needs(c, k, nowMin, cardDues, desk?.waiting ?? []);
    const shownDocs = new Set(needs.concat(first ? [first] : []).map((n) => n.id));
    const doc = docs.find((d) => !shownDocs.has(`doc:${d.id}`));
    const days = k.tasks ? this.week(c, k) : null;
    // a week with nothing in it has nothing to show
    const week = days?.days.some((d) => d.load) ? days : null;
    const held = balances.filter((p) => !p.archived && p.balanceMinor !== 0);
    const nifty = k.markets?.items[0];

    return {
      nowMin,
      date: dateLine(c.today),
      hello: k.greeting.split(',')[0]!,
      rainAt: (() => {
        const h = k.weather?.wetHours?.find((x) => x * 60 >= nowMin - 59);
        return h === undefined ? null : hourWord(h);
      })(),
      safe,
      next: k.tasks ? { event: this.nextEvent(c, k, nowMin, guests), freeMin: k.day?.freeMin ?? 0 } : null,
      tasks: k.tasks ? this.taskCard(c, k.tasks) : null,
      ipo: closing
        ? {
            id: closing.r.id,
            name: short(closing.r.name),
            closesMin: closing.min,
            closes:
              closing.min < 1440 ? hhmm(CLOSE) : `${nearDay(closing.r.closeDate!, c.today)} ${hhmm(CLOSE)}`,
            gmpPct: closing.r.gmpPct,
            applied: closing.r.applied,
            of: Math.max(1, closing.r.of),
          }
        : null,
      due: due && this.due(due),
      line: k.tasks ? this.line(c, k, nowMin, closing?.r ?? null, cardDues) : null,
      first,
      needs,
      money: k.money
        ? {
            month: monthName(c.today),
            inHandMinor: k.money.inHandMinor,
            spentMinor: curves?.curve.at(-1) ?? k.money.monthSpentMinor,
            underMinor: curves?.underMinor ?? null,
            days: curves?.days ?? 30,
            curve: curves?.curve ?? [],
            usual: curves?.usual ?? [],
            cats: topCategories(spending?.cats ?? []),
            toCheck: k.money.toCheck,
          }
        : null,
      desk:
        desk && ipoRows.length
          ? { blockedMinor: desk.blockedMinor, rows: this.deskRows(c, nowMin, ipoRows) }
          : null,
      week,
      people: held.length
        ? {
            netMinor: held.filter((p) => p.sure).reduce((s, p) => s + p.balanceMinor, 0),
            rows: held
              .sort(
                (a, b) =>
                  Number(b.sure) - Number(a.sure) || Math.abs(b.balanceMinor) - Math.abs(a.balanceMinor),
              )
              .slice(0, 3)
              .map((p) => ({ id: p.personId, name: p.name, minor: p.balanceMinor, sure: p.sure })),
          }
        : null,
      glance: {
        market: nifty
          ? { name: nifty.name.replace(/ 50$/, ''), last: nifty.last, changePct: nifty.changePct }
          : null,
        chats,
        doc: doc
          ? { id: doc.id, title: doc.title || 'A document', days: daysBetween(c.today, doc.expiresOn!) }
          : null,
        pc: pc && { awake: pc.awake, focusMin: pc.focusMin },
      },
      evening: k.evening
        ? this.evening(c, k, {
            closed: closed[0]?.picks ?? null,
            pc,
            filed: spending?.filed ?? 0,
            allotment: desk?.allotment ?? null,
            sell: ipoRows.find((r) => r.action === 'sell') ?? null,
            due,
            docs,
          })
        : null,
    };
  }

  private due(d: DashDue): DashDue {
    return { id: d.id, name: d.name, amountMinor: d.amountMinor, on: d.on, days: d.days };
  }

  /** Minutes from midnight of `day`, in the person's zone. */
  private minute(iso: string, c: Clock, day: string): number {
    const w = wallIn(new Date(iso), c.tz);
    const d = `${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
    return daysBetween(day, d) * 1440 + w.h * 60 + w.mi;
  }

  /** Timed events of a day, clipped to it. */
  private spans(c: Clock, cal: Occurrence[], day: string): (DashSpan & { e: Occurrence })[] {
    return cal
      .filter((e) => !e.allDay && e.start && e.end)
      .map((e) => ({
        e,
        id: e.eventId,
        title: e.title,
        startMin: this.minute(e.start!, c, day),
        endMin: this.minute(e.end!, c, day),
      }))
      .filter((s) => s.startMin < 1440 && s.endMin > 0)
      .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  }

  private nextEvent(c: Clock, k: DashKnown, nowMin: number, guests: Map<string, string[]>) {
    const today = this.spans(c, k.cal, c.today).filter((s) => s.endMin > nowMin);
    // the next one, unless the one on now has only just begun
    const on = today.find((s) => s.startMin <= nowMin);
    const next = today.find((s) => s.startMin > nowMin);
    const pick = on && (!next || nowMin - on.startMin < 10 || next.startMin - nowMin > 30) ? on : next;
    const s = pick ?? this.spans(c, k.cal, addDays(c.today, 1)).filter((x) => x.startMin >= 0)[0];
    if (!s) return null;
    return {
      id: s.id,
      title: s.title,
      startMin: s.startMin,
      endMin: s.endMin,
      day: (pick ? 0 : 1) as 0 | 1,
      joinUrl: s.e.joinUrl,
      where: /^https?:/.test(s.e.location) ? '' : s.e.location.slice(0, 80),
      people: guests.get(s.id) ?? [],
    };
  }

  private at(t: Task, c: Clock): number | null {
    const x = t.scheduledStart ?? t.dueAt;
    if (!x) return null;
    const m = this.minute(x.toISOString(), c, c.today);
    return m >= 0 && m < 1440 ? m : null;
  }

  private taskCard(c: Clock, t: NonNullable<DashKnown['tasks']>): HomeDash['tasks'] {
    const open = t.open.filter((x) => !!x.day && x.day <= c.today);
    const view = (x: Task, done: boolean): DashTask => ({
      id: x.id,
      title: x.title,
      done,
      atMin: this.at(x, c),
      durationMin: x.durationMin,
      late: !done && x.day && x.day < c.today ? nearDay(x.day, c.today) : null,
    });
    const rank = (x: Task) => (x.day! < c.today ? 3000 : (this.at(x, c) ?? 2000));
    const todo = open
      .sort((a, b) => rank(a) - rank(b) || b.priority - a.priority || a.title.localeCompare(b.title))
      .map((x) => view(x, false));
    const done = [...t.done]
      .sort((a, b) => (b.completedAt ?? b.lastDoneAt)!.getTime() - (a.completedAt ?? a.lastDoneAt)!.getTime())
      .map((x) => view(x, true));
    return {
      done: t.done.length,
      total: t.done.length + open.length,
      overdue: open.filter((x) => x.day! < c.today).length,
      // the last one done stays on top, ticked; the others fill the end
      rows: [...done.slice(0, 1), ...todo, ...done.slice(1)].slice(0, 8),
    };
  }

  private line(
    c: Clock,
    k: DashKnown,
    nowMin: number,
    ipo: { name: string; closeDate: string | null } | null,
    dues: DashDue[],
  ): HomeDash['line'] {
    const plain = ({ id, title, startMin, endMin }: DashSpan) => ({ id, title, startMin, endMin });
    const meets = this.spans(c, k.cal, c.today).map(plain);
    const seen = new Set<string>();
    const focus = [...k.tasks!.open, ...k.tasks!.done]
      .filter((t) => t.day === c.today && !seen.has(t.id) && seen.add(t.id))
      .map((t) => ({ t, at: this.at(t, c) }))
      .filter((x): x is { t: Task; at: number } => x.at !== null)
      .map(({ t, at }) => ({
        id: t.id,
        title: t.title,
        startMin: at,
        endMin: Math.min(1440, at + Math.max(15, t.durationMin ?? 30)),
      }))
      .sort((a, b) => a.startMin - b.startMin);
    const card = dues.find((d) => d.days <= 1);
    const early = Math.min(
      FROM,
      ...[...meets, ...focus].map((s) => Math.floor(Math.max(0, s.startMin) / 60) * 60),
    );
    return {
      fromMin: early,
      toMin: nowMin >= TO || [...meets, ...focus].some((s) => s.startMin >= TO - 15) ? 1440 : TO,
      freeMin: k.day?.freeMin ?? 0,
      meets,
      focus,
      pins: [
        ...(ipo?.closeDate === c.today
          ? [{ kind: 'ipo' as const, atMin: CLOSE, title: `${short(ipo.name)} closes ${hhmm(CLOSE)}` }]
          : []),
        ...(card
          ? [
              {
                kind: 'card' as const,
                atMin: 22 * 60,
                title: `${card.name} due ${card.days < 0 ? 'already' : card.days ? 'tomorrow' : 'today'}`,
              },
            ]
          : []),
      ],
    };
  }

  // ------------------------------------------------------------------ needs you

  private needs(
    c: Clock,
    k: DashKnown,
    nowMin: number,
    dues: (DashDue & { usual: string | null })[],
    waiting: NonNullable<Awaited<ReturnType<ScreensService['home']>>>['waiting'],
  ): { first: HomeDash['first']; needs: DashNeed[] } {
    const now = c.now.getTime();
    const ranked: { n: DashNeed; rank: number }[] = [];
    for (const i of k.items) {
      const n = this.item(c, k, i, now);
      if (n)
        ranked.push({ n, rank: i.urgency * 10 + (i.kind === 'mail' ? 0 : i.kind === 'payments' ? -8 : 3) });
    }
    for (const d of dues.filter((x) => x.days <= SOON))
      ranked.push({
        rank: d.days <= 1 ? 2 : 12,
        n: {
          id: d.id,
          group: 'money',
          icon: 'bill',
          title: `${d.name} ${formatMoney(d.amountMinor)}`,
          meta: d.usual ? `From ${d.usual}, as usual` : 'Card bill',
          when: d.days < 0 ? `Was ${nearDay(d.on, c.today)}` : nearDay(d.on, c.today),
          tone: toneOf(d.on, c.today),
          href: '/money/cards',
          url: null,
          act: { kind: 'mark_paid', label: 'Mark paid' },
        },
      });
    let first: HomeDash['first'] = null;
    for (const w of waiting) {
      const id = `${w.kind === 'mandate' ? 'mandate' : 'ipoapp'}:${w.id}`;
      const closesIn = daysBetween(c.today, w.closeDate) * 1440 + CLOSE - nowMin;
      if (k.hidden.has(id) || closesIn <= 0) continue;
      const when = w.closeDate === c.today ? hhmm(CLOSE) : nearDay(w.closeDate, c.today);
      const base = { id, group: 'ipo' as const, href: IPO_HREF(w.issueId), url: null, when };
      if (w.kind === 'mandate') {
        const n: DashNeed = {
          ...base,
          icon: 'spark',
          title: `Approve ${w.name}’s mandate`,
          meta: `${w.issue} · in your UPI app · closes ${when}`,
          tone: 'warn',
          act: { kind: 'approved', label: 'Approved' },
        };
        if (first)
          ranked.push({ n: { ...n, icon: 'people', meta: `${w.issue} · in your UPI app` }, rank: 1 });
        else first = { ...n, upi: true };
      } else
        ranked.push({
          n: {
            ...base,
            icon: 'people',
            title: `${w.name} · ${formatMoney(w.amountMinor)} pending`,
            meta: `${w.issue} · ${w.asked ? 'has the money' : 'said Yes'}`,
            tone: toneOf(w.closeDate, c.today),
            act: { kind: 'nudge', label: 'Nudge' },
          },
          rank: w.closeDate === c.today ? 3 : 14,
        });
    }
    const list = ranked
      .map((x, i) => ({ ...x, i }))
      .sort((a, b) => a.rank - b.rank || a.i - b.i)
      .map((x) => x.n);
    // nothing to approve: the most pressing row comes first, when there are others behind it
    if (!first && list.length > 2) {
      const at = list.findIndex((n) => n.tone === 'bad' || n.tone === 'warn');
      if (at >= 0) {
        const n = list.splice(at, 1)[0]!;
        first = { ...n, meta: n.when ? `${n.meta} · ${n.when}` : n.meta, upi: n.act?.kind === 'mark_paid' };
      }
    }
    return { first, needs: list };
  }

  /** An item of spec 0029 as the dashboard says it; null for what has its own card. */
  private item(c: Clock, k: DashKnown, i: AttentionItem, now: number): DashNeed | null {
    const act = (kind: HomeAct['kind'], label: string): HomeAct | null => {
      const a = i.acts.find((x) => x.kind === kind);
      return a ? { ...a, label } : null;
    };
    switch (i.kind) {
      case 'overdue':
        return null;
      case 'mail': {
        const m = k.mails.find((x) => `mail:${x.id}` === i.id);
        const who = m ? m.fromName || m.fromEmail : i.title;
        const reply = m?.category === 'needs_reply';
        return row(i, {
          title: m ? `${who} · ${m.subject}` : i.title,
          meta: i.line === m?.subject ? (reply ? 'Needs a reply' : 'Mail') : i.line,
          when: i.at ? ago(i.at, now) : null,
          act: reply && i.url ? { kind: 'open', label: 'Reply' } : act('done', 'Done'),
        });
      }
      case 'payments': {
        const more = (k.money?.toCheck ?? 1) - 1;
        if (!k.top) return row(i, { title: i.title, meta: i.line, act: null });
        return row(i, {
          title: `${formatMoney(k.top.amountMinor, k.top.currency)} · ${k.top.name || 'Someone'}`,
          meta: `${k.top.credit ? 'Came in, from what?' : 'Pick a category'}${more > 0 ? ` · ${more} more` : ''}`,
          act: act('file_payment', 'File'),
        });
      }
      case 'due':
        return row(i, {
          title: i.title.replace(/^Pay: /, ''),
          meta: i.line.split(' · ')[0]!,
          when: i.at ? nearDay(i.at, c.today) : null,
          tone: i.at ? toneOf(i.at, c.today) : 'plain',
          act: act('remind_tomorrow', 'Tomorrow'),
        });
      case 'drop': {
        const p = k.drop && i.id === `drop:${k.drop.id}` ? k.drop.proposal : null;
        if (!p) return row(i, { title: i.title, meta: i.line });
        const at = p.kind === 'expense' ? p.occurredAt : p.kind === 'event' ? p.start : null;
        const on = at ? this.dayOf(at, c) : p.kind === 'task' ? p.dueDate : null;
        return row(i, {
          title:
            p.kind === 'expense'
              ? `${p.merchant || p.category} ${formatMoney(Math.round(p.amount * 100), p.currency)}`
              : p.title,
          meta: k.drop!.photo ? 'Read from your photo' : 'Read from what you dropped',
          when: on ? nearDay(on, c.today) : null,
          act: act('confirm_drop', 'Confirm'),
        });
      }
      case 'expiring': {
        const d = k.docs.find((x) => `doc:${x.id}` === i.id);
        const n = d?.expiresOn ? daysBetween(c.today, d.expiresOn) : null;
        return row(i, {
          title: d?.title || i.title,
          meta: 'Runs out · Library',
          when: n === null ? null : n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `${n} days`,
          tone: n !== null && n <= 1 ? 'warn' : 'plain',
          act: act('remind', 'Task'),
        });
      }
      case 'ipo':
        return row(i, {
          title: i.title.replace(/^Last day: /, ''),
          meta: i.line.replace(' · bids close at 5 pm', ''),
          when: hhmm(CLOSE),
          tone: 'bad',
          act: act('applied', 'Applied') ?? act('apply', 'I’ll apply'),
        });
      default:
        return row(i, {
          title: i.title,
          meta: i.line,
          when: i.at ? ago(i.at, now) : null,
          act: i.url ? { kind: 'open', label: 'Review' } : act('open', 'Open'),
        });
    }
  }

  private dayOf(iso: string, c: Clock): string {
    const w = wallIn(new Date(iso), c.tz);
    return `${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
  }

  // ------------------------------------------------------------------ IPO desk, week

  private deskRows(
    c: Clock,
    nowMin: number,
    rows: NonNullable<Awaited<ReturnType<ScreensService['home']>>>['rows'],
  ): DashIpoRow[] {
    const words = (r: (typeof rows)[number]): Pick<DashIpoRow, 'state' | 'short' | 'tone'> => {
      const near = (d: string) => {
        const w = nearDay(d, c.today);
        return w === 'Today' || w === 'Tomorrow' ? w.toLowerCase() : w;
      };
      if (r.status === 'open' && r.closeDate) {
        const last = r.closeDate === c.today;
        if (last && nowMin >= CLOSE)
          return { state: 'Closed today', short: r.applied ? 'Closed · applied' : 'Closed', tone: 'plain' };
        const at = last ? `today ${hhmm(CLOSE)}` : near(r.closeDate);
        return {
          state: `Closes ${at}`,
          short: `Closes ${last ? hhmm(CLOSE) : near(r.closeDate)}${r.applied ? ' · applied' : ''}`,
          tone: last ? 'bad' : r.closeDate === addDays(c.today, 1) ? 'warn' : 'plain',
        };
      }
      if (r.status === 'open') return { state: 'Open now', short: 'Open now', tone: 'plain' };
      if (r.status === 'upcoming') {
        const s = r.openDate ? `Opens ${near(r.openDate)}` : 'Dates soon';
        return { state: s, short: r.sme ? `${s} · SME` : s, tone: 'plain' };
      }
      const got = r.known ? ` · ${r.allotted} of ${r.of} allotted` : '';
      const gotShort = r.known ? ` · ${r.allotted}/${r.of} allotted` : '';
      const s =
        r.status === 'listed'
          ? `Listed ${r.listingDate ? near(r.listingDate) : ''}`.trim()
          : r.known || (r.allotmentDate ?? '9') < c.today
            ? r.listingDate
              ? `Lists ${near(r.listingDate)}`
              : 'Allotment out'
            : `Allotment ${r.allotmentDate ? near(r.allotmentDate) : 'soon'}`;
      return {
        state: s + (got || ` · ${r.applied} applied`),
        short: s + gotShort,
        tone: r.allotted ? 'good' : 'plain',
      };
    };
    const act = (r: (typeof rows)[number]): HomeAct => {
      const open = (label: string, href = IPO_HREF(r.id)): HomeAct => ({ kind: 'open', label, href });
      if (r.action === 'sell' || (r.allotted && r.status === 'closed')) return open('Sell plan');
      if (r.action === 'allotment') return open('Allotment', `${IPO_HREF(r.id)}/allotment`);
      if (r.status === 'open' && !(r.closeDate === c.today && nowMin >= CLOSE)) {
        if (r.decision === 'applying') return { kind: 'applied', label: 'Applied' };
        if (r.decision === null)
          return r.skip ? { kind: 'skip', label: 'Skip?' } : { kind: 'apply', label: 'I’ll apply' };
      }
      if (r.status === 'upcoming' && r.decision === null && r.skip) return { kind: 'skip', label: 'Skip?' };
      return open('Open');
    };
    // what is open, then what came out, then what is coming: the soonest of each
    const order = { open: 0, listed: 1, closed: 1, upcoming: 2 };
    const on = (r: (typeof rows)[number]) =>
      (r.status === 'open' ? r.closeDate : r.status === 'upcoming' ? r.openDate : r.listingDate) ?? '9';
    return rows
      .filter((r) => r.decision !== 'skipped' || r.applied)
      .sort((a, b) => order[a.status] - order[b.status] || on(a).localeCompare(on(b)))
      .slice(0, 3)
      .map((r) => ({ id: r.id, name: r.name, sme: r.sme, gmpPct: r.gmpPct, ...words(r), act: act(r) }));
  }

  private busy(c: Clock, k: DashKnown, date: string) {
    const spans = this.spans(c, k.cal, date);
    const min = spans.reduce((s, x) => s + Math.min(1440, x.endMin) - Math.max(0, x.startMin), 0);
    const allDay = k.cal.filter((e) => e.allDay && e.startDate! <= date && e.endDate! > date).length;
    const tasks =
      k.tasks!.open.filter((t) => (date === c.today ? !!t.day && t.day <= date : t.day === date)).length +
      (date === c.today ? k.tasks!.done.length : 0);
    return { events: spans.length + allDay, tasks, load: min + tasks * 30 };
  }

  private week(c: Clock, k: DashKnown): HomeDash['week'] {
    const monday = addDays(c.today, -((new Date(`${c.today}T00:00:00Z`).getUTCDay() + 6) % 7));
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = addDays(monday, i);
      return { date, ...this.busy(c, k, date) };
    });
    return { days, note: weekNote(days, c.today) };
  }

  // ------------------------------------------------------------------ the evening (§3)

  private evening(
    c: Clock,
    k: DashKnown,
    o: {
      closed: string[] | null;
      pc: { focusMin: number; bars: number[] } | null;
      filed: number;
      allotment: Awaited<ReturnType<ScreensService['home']>>['allotment'];
      sell: { id: string; name: string } | null;
      due: DashDue | null;
      docs: { id: string; title: string }[];
    },
  ): DashEvening {
    const tomorrow = addDays(c.today, 1);
    const next = k.tasks ? this.busy(c, k, tomorrow) : { events: 0, tasks: 0 };
    const first = this.spans(c, k.cal, tomorrow).find((s) => s.startMin >= 0);
    const a = o.allotment;
    return {
      streak: k.day?.streak ?? 0,
      closed: o.closed !== null,
      focus: o.pc && { min: o.pc.focusMin, bars: o.pc.bars },
      left: this.left(c, k.tasks).map((t) => ({ id: t.id, title: t.title })),
      filed: o.filed,
      picks: k.tasks ? this.picks(c, k.tasks.open, o, o.closed) : [],
      allotment: a?.rows.length
        ? {
            issueId: a.issueId,
            name: short(a.name),
            checkedAt: a.checkedAt[0] ? c.time([...a.checkedAt].sort().at(-1)!) : null,
            rows: a.rows.map((r) => ({
              name: r.partnerId ? r.name : 'You',
              me: !r.partnerId,
              result:
                r.result.tone === 'good'
                  ? r.result.text.replace(/^Allotted,?\s*/i, 'Got ').replace(/^Got $/, 'Got it')
                  : /not allotted/i.test(r.result.text)
                    ? 'Not this time'
                    : r.result.text,
              tone: r.result.tone === 'accent' ? 'plain' : r.result.tone,
            })),
          }
        : null,
      tomorrow: {
        day: weekday(tomorrow, true),
        note: dayNote(next.events, next.tasks),
        first: first ? { atMin: first.startMin, title: first.title } : null,
        tasks: next.tasks,
        weather: k.weather?.tomorrow ? { high: k.weather.tomorrow.high, sky: k.weather.tomorrow.sky } : null,
        due: o.due && o.due.days <= SOON ? this.due(o.due) : null,
      },
    };
  }

  /** Open today or before, once each; one that repeats goes on by itself. */
  left(c: Clock, tasks: DashKnown['tasks']): Task[] {
    return (tasks?.open ?? [])
      .filter((t) => !t.rrule && !!t.day && t.day <= c.today)
      .sort(
        (a, b) => b.day!.localeCompare(a.day!) || b.priority - a.priority || a.title.localeCompare(b.title),
      )
      .slice(0, 6);
  }

  /** What could be tomorrow's three: what is planned for it, what falls due, then what matters most. */
  private picks(
    c: Clock,
    open: Task[],
    o: {
      due: DashDue | null;
      sell: { id: string; name: string } | null;
      docs: { id: string; title: string }[];
    },
    chosen: string[] | null,
  ): DashEvening['picks'] {
    const tomorrow = addDays(c.today, 1);
    const all: { key: string; title: string }[] = [];
    const task = (t: Task) => all.push({ key: `task:${t.id}`, title: t.title });
    const by = (a: Task, b: Task) => b.priority - a.priority || a.title.localeCompare(b.title);
    const mine = open.filter((t) => !t.rrule);
    if (o.due && o.due.days <= 2)
      all.push({ key: `card:${o.due.id.split(':')[2]}:${o.due.on}`, title: `Pay ${o.due.name}` });
    mine
      .filter((t) => t.day === tomorrow)
      .sort(by)
      .slice(0, 4)
      .forEach(task);
    this.left(c, { open: mine, done: [], streak: 0 }).slice(0, 2).forEach(task);
    if (o.sell) all.push({ key: `ipo:${o.sell.id}`, title: `${short(o.sell.name)} sell price` });
    mine
      .filter((t) => !t.day && t.priority >= 2)
      .sort(by)
      .slice(0, 2)
      .forEach(task);
    const doc = o.docs[0];
    if (doc && all.length < 5)
      all.push({ key: `doc:${doc.id}`, title: `Renew ${doc.title || 'a document'}` });
    if (all.length < 3)
      mine
        .filter((t) => !t.day && t.priority < 2)
        .sort(by)
        .slice(0, 3 - all.length)
        .forEach(task);
    const five = all.slice(0, 5);
    return five.map((p, i) => ({ ...p, on: chosen ? chosen.includes(p.key) : i < 3 }));
  }
}

/** "Nexa" for Nexa Mobility: what people say. */
export const short = (name: string) => {
  const [a = '', b] = name.trim().split(/\s+/);
  return a.length <= 2 && b ? `${a} ${b}` : a;
};
