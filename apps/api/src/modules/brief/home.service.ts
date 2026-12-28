import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  type AttentionItem,
  type BriefPlace,
  type BriefWeather,
  DropProposal,
  formatMoney,
  type HomeAct,
  type HomeActBody,
  type HomeActResult,
  type HomeDay,
  type HomeEventRef,
  type HomeMoney,
  HomeSettings,
  type HomeSource,
  type HomeTomorrow,
  type HomeView,
  type HomeWeekDay,
  type InboxItemView,
  skipFields,
  TODAY_TASK,
  meetingLink,
} from '@orvyn/contracts';
import { addDays, instantAt, wallIn } from '@orvyn/today-parse';
import { expandEvents, taskDayIn } from '@orvyn/today-plan';
import { and, desc, eq, gte, inArray, isNull, lt, lte, or } from 'drizzle-orm';
import { v5 } from 'uuid';
import { DB, type Db } from '../../db/db.module';
import { badRequest, forbidden, notFound } from '../../common/errors';
import { AccessService } from '../access/access.service';
import { ConnectionsService } from '../connections/connections.service';
import { DropService } from '../drop/drop.service';
import { dropItems } from '../drop/drop.schema';
import { InboxService } from '../inbox/inbox.service';
import { IpoService } from '../ipo/ipo.service';
import { PoolService } from '../ipo/pool.service';
import { libraryDocs } from '../library/library.schema';
import { moneyAccounts, moneyBudgets, moneyIous } from '../money/money.schema';
import { ReviewService } from '../money/review.service';
import { ipoApplications } from '../ipo/ipo.schema';
import { SERVER_DEVICE, type SyncApplied, SyncService } from '../sync/sync.service';
import { todayCalendars, todayEvents, todayTasks } from '../today/today.schema';
import { BriefOutside, freeSlots } from './brief.outside';
import { homeDays, homeItemState, homeSettings } from './brief.schema';
import { BriefService } from './brief.service';
import { DashService } from './dash.service';
import { TtlLru } from './home.cache';
import { livingLine } from './home.line';

type Clock = ReturnType<BriefService['clock']>;
type Task = typeof todayTasks.$inferSelect;
type Instance = ReturnType<typeof expandEvents>[number];

/** Each source's budget when there is nothing to fall back on (spec 0029 §A, D-0029-1). */
const BUDGET_MS = 4_000;
/** With a last good value in hand, a slow source isn't waited on for longer than this: the old value goes out. */
const QUICK_MS = 400;
const LAST_GOOD_MS = 10 * 60_000;
const VIEW_MS = 60_000;
const WEATHER_MS = 30 * 60_000;
const STATE_KEEP_MS = 30 * 86_400_000;
const NEEDS_SHOWN = 8;
const NS = '6f1d2c3b-8a4e-4b7f-9c21-0e5d7a9b3f42';
/** items about a count rather than one thing: dismissing one hides it for the rest of the day only */
const AGGREGATE = new Set(['overdue', 'payments', 'reviews', 'drop']);
/** which act fits which kind (spec 0029 §B) */
const ACTS: Record<AttentionItem['kind'], HomeAct['kind'][]> = {
  mail: ['done', 'task', 'open'],
  overdue: ['move_today', 'open'],
  payments: ['file_payment', 'open'],
  due: ['remind_tomorrow', 'mark_paid', 'open'],
  drop: ['confirm_drop', 'open'],
  ipo: ['apply', 'applied', 'skip', 'approved', 'nudge', 'open'],
  expiring: ['remind', 'open'],
  review: ['open'],
};
/** the module each kind belongs to (ADR-0005) */
const MODULE: Record<AttentionItem['kind'], string> = {
  mail: 'today',
  overdue: 'today',
  review: 'today',
  payments: 'money',
  due: 'money',
  drop: 'drop',
  ipo: 'ipo',
  expiring: 'library',
};
/** urgent first; within the same urgency, money and mail before the rest, then by time */
const ORDER: AttentionItem['kind'][] = [
  'ipo',
  'due',
  'mail',
  'overdue',
  'review',
  'expiring',
  'payments',
  'drop',
];
const ITEM_ID = /^[a-z]+(?::[A-Za-z0-9-]{1,64}){0,3}$/;

const kindOf = (id: string): AttentionItem['kind'] | null => {
  const p = id.split(':')[0];
  return p === 'mail'
    ? 'mail'
    : p === 'overdue'
      ? 'overdue'
      : p === 'reviews'
        ? 'review'
        : p === 'payments'
          ? 'payments'
          : p === 'due'
            ? 'due'
            : p === 'drop'
              ? 'drop'
              : p === 'ipo' || p === 'ipoapp' || p === 'mandate'
                ? 'ipo'
                : p === 'doc'
                  ? 'expiring'
                  : null;
};
const legacy = (acts: HomeAct[]): AttentionItem['act'] => {
  const a = acts.find((x) => ['apply', 'done', 'task', 'open'].includes(x.kind));
  if (!a) return { label: 'Open', kind: 'open' };
  return { label: a.label, kind: a.kind as 'apply' | 'done' | 'task' | 'open' };
};

/** Within `ms`, or not at all. */
async function race<T>(p: Promise<T>, ms: number): Promise<{ ok: true; v: T } | { ok: false }> {
  let t: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p.then((v) => ({ ok: true as const, v })),
      new Promise<{ ok: false }>((r) => {
        t = setTimeout(() => r({ ok: false }), ms);
      }),
    ]);
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(t);
  }
}

/**
 * Home v2 (spec 0029): one call that answers what is happening now, what needs me and how my day and money are — each
 * source in parallel with a budget, an old value rather than a wait, the line worked out live, every item actionable
 * in place, and tomorrow in the evening. Reads other modules through their services (and, like the Brief, a few of
 * their tables read-only); writes only its own tables, and acts through the owning module's service.
 */
@Injectable()
export class HomeService {
  private readonly log = new Logger('home');
  /** last good value of each source, per person (`${ownerId}|${source}`) */
  private readonly lastGood = new TtlLru<string, unknown>(5_000, LAST_GOOD_MS);
  private readonly views = new TtlLru<string, HomeView>(2_000, VIEW_MS);
  private readonly weathers = new TtlLru<string, BriefWeather | null>(500, WEATHER_MS);
  private readonly inflight = new Map<string, Promise<HomeView>>();
  private readonly generation = new Map<string, number>();
  /** tests may shorten these */
  budgetMs = BUDGET_MS;
  quickMs = QUICK_MS;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly brief: BriefService,
    private readonly access: AccessService,
    private readonly sync: SyncService,
    private readonly connections: ConnectionsService,
    private readonly inbox: InboxService,
    private readonly ipo: IpoService,
    private readonly outside: BriefOutside,
    private readonly review: ReviewService,
    private readonly drop: DropService,
    private readonly dash: DashService,
    private readonly pool: PoolService,
  ) {}

  private now() {
    return this.brief.now();
  }

  // ------------------------------------------------------------------ cache

  /** Any write of theirs, on any device or by the server: their Home is built again next time (spec 0029 §A). */
  @OnEvent('sync.applied')
  onSync(e: SyncApplied): void {
    this.forget(e.ownerId);
  }

  forget(ownerId: string): void {
    this.views.delete(ownerId);
    this.generation.set(ownerId, (this.generation.get(ownerId) ?? 0) + 1);
  }

  /** Tests: start cold. */
  reset(): void {
    this.views.clear();
    this.lastGood.clear();
    this.weathers.clear();
    this.inflight.clear();
  }

  async home(ownerId: string): Promise<HomeView> {
    const cached = this.views.get(ownerId);
    if (cached) return cached;
    const running = this.inflight.get(ownerId);
    if (running) return running;
    const gen = this.generation.get(ownerId) ?? 0;
    const p = this.build(ownerId)
      .then((v) => {
        if ((this.generation.get(ownerId) ?? 0) === gen) this.views.set(ownerId, v);
        return v;
      })
      .finally(() => this.inflight.delete(ownerId));
    this.inflight.set(ownerId, p);
    return p;
  }

  /**
   * One source within its budget. Answers fresh when it can; otherwise the last good value (or the fallback), and the
   * source is marked stale. A slow call still finishes in the background and becomes the next last good value.
   */
  private async source<T>(
    ownerId: string,
    name: HomeSource,
    fn: () => Promise<T>,
    fallback: T,
    stale: Set<HomeSource>,
  ): Promise<T> {
    const key = `${ownerId}|${name}`;
    const last = this.lastGood.get(key) as T | undefined;
    const p = fn().then((v) => {
      this.lastGood.set(key, v);
      return v;
    });
    p.catch((e: Error) => this.log.debug(`${name}: ${e.message}`));
    const r = await race(p, last !== undefined ? this.quickMs : this.budgetMs);
    if (r.ok) return r.v;
    stale.add(name);
    return last !== undefined ? last : fallback;
  }

  // ------------------------------------------------------------------ building

  private async build(ownerId: string): Promise<HomeView> {
    const [p, tz, settings, briefSettings, states, providers] = await Promise.all([
      this.access.principal(ownerId),
      this.brief.tz(ownerId),
      this.settings(ownerId),
      this.brief.settings(ownerId),
      this.states(ownerId),
      this.connections.connectedKinds(ownerId).catch(() => new Set<string>()),
    ]);
    const has = (m: string) => !!p?.entitlements.has(m as never);
    const c = this.brief.clock(tz);
    const evening = c.hhmm >= settings.eveningAt;
    const tomorrowDay = addDays(c.today, 1);
    const place = settings.place ?? briefSettings.place;
    const stale = new Set<HomeSource>();
    const src = <T>(name: HomeSource, on: boolean, fn: () => Promise<T>, fallback: T) =>
      on ? this.source(ownerId, name, fn, fallback, stale) : Promise.resolve(fallback);

    const settled = await Promise.allSettled([
      src(
        'mail',
        has('today') && (providers.has('mail') || providers.has('gmail')),
        () => this.inbox.important(ownerId, 4),
        null,
      ),
      src('github', has('today') && providers.has('github'), () => this.connections.githubWork(ownerId), []),
      src('tasks', has('today'), () => this.tasks(ownerId, c), null),
      src('calendar', has('today'), () => this.calendar(ownerId, c), [] as Instance[]),
      src('ipo', has('ipo'), () => this.ipos(ownerId, c), null),
      src('money', has('money'), () => this.money(ownerId, c), null),
      src('library', has('library'), () => this.expiring(ownerId, c), []),
      src('drop', has('drop'), () => this.drops(ownerId), null),
      src('weather', !!place, () => this.weather(place!, c.tz), null),
      src('markets', has('brief') || has('ipo'), () => this.outside.markets(), null),
      this.brief.greeting(ownerId, c.hhmm),
    ]);
    const val = <T>(i: number, fallback: T): T =>
      settled[i]!.status === 'fulfilled' ? (settled[i] as PromiseFulfilledResult<T>).value : fallback;
    const mail = val<Awaited<ReturnType<InboxService['important']>> | null>(0, null);
    const gh = val<Awaited<ReturnType<ConnectionsService['githubWork']>>>(1, []);
    const tasks = val<Awaited<ReturnType<HomeService['tasks']>> | null>(2, null);
    const cal = val<Instance[]>(3, []);
    const ipo = val<Awaited<ReturnType<HomeService['ipos']>> | null>(4, null);
    const money = val<Awaited<ReturnType<HomeService['money']>> | null>(5, null);
    const docs = val<Awaited<ReturnType<HomeService['expiring']>>>(6, []);
    const drop = val<Awaited<ReturnType<HomeService['drops']>> | null>(7, null);
    const weather = val<BriefWeather | null>(8, null);
    const markets = val<Awaited<ReturnType<BriefOutside['markets']>>>(9, null);
    const greeting = val<string>(10, 'Hello');

    // -------------------------------------------------------------- needs you
    const items: AttentionItem[] = [];
    const push = (x: Omit<AttentionItem, 'act'>) => items.push({ ...x, act: legacy(x.acts) });
    const mails: InboxItemView[] = mail?.top ?? [];
    for (const x of mails)
      push({
        id: `mail:${x.id}`,
        kind: 'mail',
        title:
          x.category === 'needs_reply'
            ? `${x.fromName || x.fromEmail} needs a reply`
            : x.fromName || x.fromEmail,
        line: x.summary || x.subject,
        urgency:
          x.category === 'security' || (x.dueDate && x.dueDate <= tomorrowDay)
            ? 0
            : x.category === 'needs_reply' || x.category === 'bill'
              ? 1
              : 2,
        href: '/mail',
        url: x.url,
        at: x.at,
        acts: [
          { kind: 'done', label: 'Done' },
          { kind: 'task', label: 'Make a task' },
        ],
      });
    const reviews = gh.filter((w) => w.kind === 'review');
    if (reviews.length)
      push({
        id: 'reviews',
        kind: 'review',
        title:
          reviews.length === 1
            ? `Review: ${reviews[0]!.title}`
            : `${reviews.length} pull requests wait for your review`,
        line:
          reviews.length === 1
            ? `${reviews[0]!.repo} #${reviews[0]!.number}`
            : reviews
                .slice(0, 3)
                .map((r) => r.repo)
                .join(', '),
        urgency: 1,
        href: '/prs',
        url: reviews.length === 1 ? reviews[0]!.url : null,
        at: reviews.map((r) => r.updatedAt).sort()[0] ?? null,
        acts: [{ kind: 'open', label: 'Open', href: '/prs' }],
      });
    if (tasks?.overdue.length)
      push({
        id: 'overdue',
        kind: 'overdue',
        title: `${tasks.overdue.length} ${tasks.overdue.length === 1 ? 'task is' : 'tasks are'} overdue`,
        line:
          tasks.overdue
            .slice(0, 2)
            .map((t) => t.title)
            .join(' · ') + (tasks.overdue.length > 2 ? ` · +${tasks.overdue.length - 2} more` : ''),
        urgency: 0,
        href: '/today',
        at: tasks.overdue.map((t) => t.day).sort()[0] ?? null,
        acts: [
          { kind: 'move_today', label: 'Move all to today' },
          { kind: 'open', label: 'Open', href: '/today' },
        ],
      });
    for (const i of ipo?.today ?? [])
      if (i.today === 'closes' && i.decision !== 'skipped' && i.decision !== 'applied')
        push({
          id: `ipo:${i.id}`,
          kind: 'ipo',
          title: `Last day: ${i.name} IPO`,
          line: [
            i.gmpPct !== null ? `GMP ${i.gmpPct.toFixed(0)}%` : null,
            i.lotAmount ? `1 lot ${formatMoney(Math.round(i.lotAmount * 100))}` : null,
            'bids close at 5 pm',
          ]
            .filter(Boolean)
            .join(' · '),
          urgency: 0,
          href: `/ipo/${i.id}`,
          at: i.closeDate,
          acts:
            i.decision === 'applying'
              ? [
                  { kind: 'applied', label: 'Applied' },
                  { kind: 'open', label: 'Open', href: `/ipo/${i.id}` },
                ]
              : [
                  { kind: 'apply', label: 'I’ll apply' },
                  { kind: 'open', label: 'Open', href: `/ipo/${i.id}` },
                ],
        });
    if (money) {
      const soon = addDays(c.today, 2);
      for (const d of money.dues.filter((d) => d.on <= soon)) {
        const when =
          d.on < c.today
            ? `was due ${d.on}`
            : d.on === c.today
              ? 'today'
              : d.on === tomorrowDay
                ? 'tomorrow'
                : d.on;
        push({
          id: d.id,
          kind: 'due',
          title: d.kind === 'pay' ? `Pay: ${d.title}` : d.title,
          line: `${formatMoney(d.amountMinor)} · ${when}`,
          urgency: d.on <= tomorrowDay ? 0 : 1,
          href: '/money',
          at: d.on,
          acts: [
            { kind: 'remind_tomorrow', label: 'Remind tomorrow' },
            { kind: 'open', label: 'Open', href: '/money' },
          ],
        });
      }
      if (money.toCheck) {
        const top = money.top;
        push({
          id: 'payments',
          kind: 'payments',
          title: `${money.toCheck} ${money.toCheck === 1 ? 'payment' : 'payments'} to look at`,
          line: top
            ? `${formatMoney(top.tx.amountMinor, top.tx.currency)} ${top.tx.direction === 'credit' ? 'from' : 'at'} ${top.name || 'someone'} — what was it?`
            : 'Confirm what they were for, in a tap each',
          urgency: 2,
          href: '/money',
          at: top?.tx.occurredAt.toISOString() ?? null,
          acts: [
            ...(top && top.suggestions.length
              ? [
                  {
                    kind: 'file_payment' as const,
                    label: 'File it',
                    txId: top.tx.id,
                    suggestions: top.suggestions,
                  },
                ]
              : []),
            { kind: 'open', label: 'Open Money', href: '/money' },
          ],
        });
      }
    }
    for (const d of docs)
      push({
        id: `doc:${d.id}`,
        kind: 'expiring',
        title: `${d.title || 'A document'} runs out`,
        line: d.expiresOn === c.today ? 'today' : `on ${d.expiresOn}`,
        urgency: d.expiresOn! <= addDays(c.today, 2) ? 1 : 2,
        href: '/library',
        at: d.expiresOn,
        acts: [
          { kind: 'remind', label: 'Remind me' },
          { kind: 'open', label: 'Open', href: '/library' },
        ],
      });
    if (drop?.waiting) {
      const t = drop.top;
      const more = drop.waiting - (t ? 1 : 0);
      if (t)
        push({
          id: `drop:${t.id}`,
          kind: 'drop',
          title: dropTitle(t.proposal),
          line: more
            ? `Confirm it, or open Drop · ${more} more waiting`
            : t.proposal.why || 'A suggestion to confirm',
          urgency: 2,
          href: `/drop?item=${t.id}`,
          at: t.createdAt.toISOString(),
          acts: [
            {
              kind: 'confirm_drop',
              label: CONFIRM[t.proposal.kind],
              proposal: t.proposal.kind,
            },
            { kind: 'open', label: 'Open', href: `/drop?item=${t.id}` },
          ],
        });
      else
        push({
          id: 'drop',
          kind: 'drop',
          title: `${drop.waiting} ${drop.waiting === 1 ? 'thing waits' : 'things wait'} in Drop`,
          line: 'ORVYN is still reading them',
          urgency: 2,
          href: '/drop',
          at: null,
          acts: [{ kind: 'open', label: 'Open', href: '/drop' }],
        });
    }
    const now = this.now();
    const hidden = new Set(
      states
        .filter((s) => s.dismissedAt || (s.snoozedUntil && s.snoozedUntil.getTime() > now))
        .map((s) => s.itemId),
    );
    const shown = items
      .filter((i) => !hidden.has(i.id))
      .sort(
        (x, y) =>
          x.urgency - y.urgency ||
          ORDER.indexOf(x.kind) - ORDER.indexOf(y.kind) ||
          (x.at ?? '9').localeCompare(y.at ?? '9'),
      );
    const needsYou = shown.slice(0, NEEDS_SHOWN);

    // -------------------------------------------------------------- day, week, tomorrow
    const day = tasks ? this.day(c, tasks, cal) : null;
    const week = tasks ? this.week(c, tasks.open, cal) : [];
    const tomorrow: HomeTomorrow | null = evening
      ? {
          date: tomorrowDay,
          firstEvent: this.firstTimed(cal, c, tomorrowDay),
          tasksPlanned: tasks?.open.filter((t) => t.day === tomorrowDay).length ?? 0,
          billsDue: (money?.dues ?? [])
            .filter((d) => d.on === tomorrowDay && d.kind === 'pay')
            .map((d) => ({ title: d.title, amountMinor: d.amountMinor })),
          weatherTomorrow: weather?.tomorrow
            ? {
                high: weather.tomorrow.high,
                low: weather.tomorrow.low,
                rain: weather.tomorrow.rain,
                sky: weather.tomorrow.sky,
              }
            : null,
        }
      : null;
    const moneyBlock: HomeMoney | null = money
      ? {
          inHandMinor: money.inHandMinor,
          spentTodayMinor: money.spentTodayMinor,
          monthSpentMinor: money.monthSpentMinor,
          paceVsLastMonthPct: money.paceVsLastMonthPct,
          budgetMinor: money.budgetMinor,
          toCheck: money.toCheck,
          nextDue: money.nextDue,
        }
      : null;

    const line = livingLine({
      evening,
      needs: shown.length,
      current: day?.current ? { title: day.current.title, until: c.time(day.current.end) } : null,
      next: day?.next ? { title: day.next.title, at: c.time(day.next.start) } : null,
      tasksLeft: day?.tasksLeft ?? 0,
      freeMin: day?.freeMin ?? 0,
      tomorrow: tomorrow
        ? {
            first: tomorrow.firstEvent
              ? { title: tomorrow.firstEvent.title, at: c.time(tomorrow.firstEvent.start) }
              : null,
            tasksPlanned: tomorrow.tasksPlanned,
            bills: tomorrow.billsDue.length,
            billsMinor: tomorrow.billsDue.reduce((a, b) => a + b.amountMinor, 0),
          }
        : null,
    });
    const weatherOut = weather
      ? {
          now: weather.now,
          sky: weather.sky,
          code: weather.code,
          high: weather.high,
          low: weather.low,
          place: weather.place,
          rain: weather.rain,
          advice: weather.advice,
        }
      : null;
    // Live shows only what Needs you doesn't (AC5)
    const inNeeds = new Set(needsYou.map((i) => i.id));
    const ipos = (ipo?.open ?? [])
      .filter((i) => !inNeeds.has(`ipo:${i.id}`))
      .slice(0, 4)
      .map((i) => {
        const full = ipo?.today.find((y) => y.id === i.id);
        return {
          id: i.id,
          name: i.name,
          logo: full?.logo ?? null,
          closeDate: i.closeDate,
          gmpPct: full?.gmpPct ?? null,
          decision: full?.decision ?? null,
          status: 'open',
        };
      });
    const top = money?.top;
    const dash = await this.dash.build(
      ownerId,
      {
        c,
        evening,
        greeting,
        items: shown,
        hidden,
        mails,
        top: top
          ? {
              amountMinor: top.tx.amountMinor,
              currency: top.tx.currency,
              credit: top.tx.direction === 'credit',
              name: top.name,
            }
          : null,
        drop: drop?.top ?? null,
        docs,
        tasks,
        cal: cal as (Instance & { joinUrl: string | null })[],
        day,
        money,
        weather,
        markets,
      },
      has,
      src,
    );
    return {
      generatedAt: new Date(now).toISOString(),
      today: c.today,
      evening,
      greeting,
      line,
      weather: weatherOut,
      needsYou,
      more: Math.max(0, shown.length - NEEDS_SHOWN),
      moreItems: shown.slice(NEEDS_SHOWN),
      day,
      money: moneyBlock,
      tomorrow,
      week,
      badges: {
        ...(tasks ? { today: day?.tasksLeft ?? 0 } : {}),
        ...(mail ? { mail: mail.count } : {}),
        ...(money ? { money: money.toCheck } : {}),
        ...(drop ? { drop: drop.waiting } : {}),
        ...(has('library') ? { library: docs.length } : {}),
        ...(ipo ? { ipo: ipo.open.length } : {}),
      },
      stale: [...stale],
      brief: { greeting, line, weather: weatherOut },
      inbox:
        mail && (mail.count || mail.top.length)
          ? { important: mail.count, top: [], catchUp: mail.catchUp }
          : null,
      ipos,
      markets: markets?.items ?? [],
      dash,
    };
  }

  // ------------------------------------------------------------------ sources

  private like(t: Task) {
    return {
      ...t,
      dueAt: t.dueAt?.toISOString() ?? null,
      scheduledStart: t.scheduledStart?.toISOString() ?? null,
      completedAt: null,
    } as never;
  }

  /** Open tasks with their day, what got done today, and the streak. */
  private async tasks(ownerId: string, c: Clock) {
    const [open, done, y] = await Promise.all([
      this.brief.openTasks(ownerId),
      this.db
        .select()
        .from(todayTasks)
        .where(
          and(
            eq(todayTasks.ownerId, ownerId),
            isNull(todayTasks.deletedAt),
            eq(todayTasks.skipped, false),
            or(
              and(gte(todayTasks.completedAt, c.dayStart), lt(todayTasks.completedAt, c.dayEnd)),
              and(gte(todayTasks.lastDoneAt, c.dayStart), lt(todayTasks.lastDoneAt, c.dayEnd)),
            ),
          ),
        ),
      this.brief.yesterday(ownerId, c, false),
    ]);
    const withDay = open.map((t) => ({ ...t, day: taskDayIn(this.like(t), c.tz) }));
    return {
      open: withDay,
      done: done.map((t) => ({ ...t, day: taskDayIn(this.like(t), c.tz) })),
      overdue: withDay
        .filter((t): t is typeof t & { day: string } => !!t.day && t.day < c.today && !t.rrule)
        .sort((a, b) => b.priority - a.priority),
      streak: y.streak,
    };
  }

  /** Events of this week and to a week ahead (Monday on, for the dashboard's week), each occurrence on its own, with a meeting link when there is one. */
  private async calendar(ownerId: string, c: Clock) {
    const [events, hiddenCals] = await Promise.all([
      this.db
        .select()
        .from(todayEvents)
        .where(and(eq(todayEvents.ownerId, ownerId), isNull(todayEvents.deletedAt))),
      this.db
        .select({ id: todayCalendars.id })
        .from(todayCalendars)
        .where(and(eq(todayCalendars.ownerId, ownerId), eq(todayCalendars.visible, false))),
    ]);
    const links = new Map(events.map((e) => [e.id, meetingLink(e)] as const));
    return expandEvents(
      events.map((e) => ({
        ...e,
        start: e.start?.toISOString() ?? null,
        end: e.end?.toISOString() ?? null,
        exdates: e.exdates ?? [],
      })) as never,
      new Date(c.dayStart.getTime() - 6 * 86_400_000),
      new Date(c.dayStart.getTime() + 8 * 86_400_000),
      new Set(hiddenCals.map((h) => h.id)),
    ).map((i) => ({ ...i, joinUrl: links.get(i.eventId) ?? null }));
  }

  private async ipos(ownerId: string, c: Clock) {
    const [today, open] = await Promise.all([this.ipo.today(ownerId, c.today), this.ipo.open(ownerId)]);
    return { today, open };
  }

  /** Money at a glance: in hand, spent, pace, debts due and the top payment to check. */
  private async money(ownerId: string, c: Clock) {
    const w = wallIn(c.now, c.tz);
    const lastStart = instantAt(w.y, w.m - 1, 1, 0, 0, c.tz);
    const lastSameDay = new Date(
      Math.min(lastStart.getTime() + (c.now.getTime() - c.monthStart.getTime()), c.monthStart.getTime()),
    );
    const until = addDays(c.today, 15);
    const [inHandMinor, spentTodayMinor, monthSpentMinor, lastMtd, toCheck, top, budgets, ious] =
      await Promise.all([
        this.brief.inHand(ownerId),
        this.brief.spent(ownerId, c.dayStart, c.dayEnd),
        this.brief.spent(ownerId, c.monthStart, c.monthEnd),
        this.brief.spent(ownerId, lastStart, lastSameDay),
        this.brief.toReview(ownerId),
        this.review.topToCheck(ownerId),
        this.db
          .select()
          .from(moneyBudgets)
          .where(
            and(
              eq(moneyBudgets.ownerId, ownerId),
              isNull(moneyBudgets.deletedAt),
              eq(moneyBudgets.archived, false),
              isNull(moneyBudgets.categoryId),
              lte(moneyBudgets.from, c.month),
            ),
          )
          .orderBy(desc(moneyBudgets.from))
          .limit(1),
        this.db
          .select()
          .from(moneyIous)
          .where(
            and(
              eq(moneyIous.ownerId, ownerId),
              isNull(moneyIous.deletedAt),
              isNull(moneyIous.settledAt),
              lte(moneyIous.dueDate, until),
            ),
          ),
      ]);
    type Due = { id: string; title: string; amountMinor: number; on: string; kind: 'pay' | 'collect' };
    const dues: Due[] = [];
    for (const i of ious)
      if (i.dueDate)
        dues.push({
          id: `due:iou:${i.id}`,
          title: i.direction === 'i_owe' ? `Pay back ${i.person}` : `${i.person} pays you back`,
          amountMinor: i.amountMinor - i.paidMinor,
          on: i.dueDate,
          kind: i.direction === 'i_owe' ? 'pay' : 'collect',
        });
    dues.sort((a, b) => a.on.localeCompare(b.on));
    const next = dues.find((d) => d.kind === 'pay');
    return {
      inHandMinor,
      spentTodayMinor,
      monthSpentMinor,
      paceVsLastMonthPct: lastMtd > 0 ? Math.round(((monthSpentMinor - lastMtd) / lastMtd) * 100) : null,
      budgetMinor: budgets[0]?.amountMinor ?? null,
      toCheck,
      top,
      dues,
      nextDue: next
        ? {
            title: next.title,
            amountMinor: next.amountMinor,
            dueDate: next.on,
          }
        : null,
    };
  }

  private async expiring(ownerId: string, c: Clock) {
    return this.db
      .select({ id: libraryDocs.id, title: libraryDocs.title, expiresOn: libraryDocs.expiresOn })
      .from(libraryDocs)
      .where(
        and(
          eq(libraryDocs.ownerId, ownerId),
          isNull(libraryDocs.deletedAt),
          gte(libraryDocs.expiresOn, c.today),
          lte(libraryDocs.expiresOn, addDays(c.today, 14)),
        ),
      )
      .orderBy(libraryDocs.expiresOn)
      .limit(3);
  }

  /** How many wait in Drop, and the oldest with a proposal to confirm. */
  private async drops(ownerId: string) {
    const [waiting, proposed] = await Promise.all([
      this.brief.dropWaiting(ownerId),
      this.db
        .select({
          id: dropItems.id,
          proposal: dropItems.proposal,
          createdAt: dropItems.createdAt,
          kind: dropItems.kind,
          fileName: dropItems.fileName,
        })
        .from(dropItems)
        .where(
          and(eq(dropItems.ownerId, ownerId), isNull(dropItems.deletedAt), eq(dropItems.status, 'proposed')),
        )
        .orderBy(dropItems.createdAt)
        .limit(5),
    ]);
    for (const r of proposed) {
      const p = DropProposal.safeParse(r.proposal);
      if (p.success)
        return {
          waiting,
          top: {
            id: r.id,
            proposal: p.data,
            createdAt: r.createdAt,
            photo: /image|photo/.test(r.kind) || /\.(jpe?g|png|heic|webp)$/i.test(r.fileName ?? ''),
          },
        };
    }
    return { waiting, top: null };
  }

  /** The weather for a place, kept 30 minutes (spec 0029 §A): Home no longer needs the Brief on. */
  private async weather(place: BriefPlace, tz: string): Promise<BriefWeather | null> {
    const key = `${place.lat.toFixed(2)},${place.lon.toFixed(2)},${tz}`;
    const kept = this.weathers.get(key);
    if (kept !== undefined) return kept;
    const w = await this.outside.weather(place, tz);
    if (w) this.weathers.set(key, w);
    return w;
  }

  // ------------------------------------------------------------------ blocks

  private ref(i: Instance & { joinUrl?: string | null }): HomeEventRef {
    return { id: i.eventId, title: i.title, start: i.start!, end: i.end!, joinUrl: i.joinUrl ?? null };
  }

  private firstTimed(cal: Instance[], c: Clock, day: string): HomeEventRef | null {
    const [y, m, d] = day.split('-').map(Number) as [number, number, number];
    const from = instantAt(y, m, d, 0, 0, c.tz).getTime();
    const to = instantAt(y, m, d + 1, 0, 0, c.tz).getTime();
    const first = cal
      .filter((i) => !i.allDay && i.start && i.end)
      .filter((i) => Date.parse(i.start!) >= from && Date.parse(i.start!) < to)
      .sort((a, b) => Date.parse(a.start!) - Date.parse(b.start!))[0];
    return first ? this.ref(first) : null;
  }

  private day(c: Clock, t: NonNullable<Awaited<ReturnType<HomeService['tasks']>>>, cal: Instance[]): HomeDay {
    const now = c.now.getTime();
    const todays = cal
      .filter((i) =>
        i.allDay
          ? i.startDate! <= c.today && i.endDate! > c.today
          : Date.parse(i.start!) < c.dayEnd.getTime() && Date.parse(i.end!) > c.dayStart.getTime(),
      )
      .sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''));
    const timed = todays.filter((i) => !i.allDay && i.start && i.end);
    const current = timed.find((i) => Date.parse(i.start!) <= now && Date.parse(i.end!) > now) ?? null;
    const next = timed.find((i) => Date.parse(i.start!) > now) ?? null;
    // free time: from now (or 9:00) to 20:00, between meetings, in gaps of half an hour or more
    const w = wallIn(c.now, c.tz);
    const q = 15 * 60_000;
    const start = Math.ceil(Math.max(now, instantAt(w.y, w.m, w.d, 9, 0, c.tz).getTime()) / q) * q;
    const end = instantAt(w.y, w.m, w.d, 20, 0, c.tz).getTime();
    const freeMin =
      start >= end
        ? 0
        : Math.round(
            freeSlots(
              timed.map((i) => ({ start: Date.parse(i.start!), end: Date.parse(i.end!) })),
              start,
              end,
              30,
            ).reduce((a, s) => a + (s.end - s.start), 0) / 60_000,
          );
    // your three: overdue and due today first, then priority; the ones done today keep their place, ticked
    const score = (x: { day: string | null; priority: number }) =>
      (x.day && x.day < c.today ? 4 : x.day === c.today ? 3 : 0) + x.priority * 2;
    const fits = (x: { day: string | null; priority: number }) =>
      (!!x.day && x.day <= c.today) || (!x.day && x.priority >= 3);
    const yourThree = [
      ...t.open.filter(fits).map((x) => ({ x, done: false })),
      ...t.done.filter((x) => !x.rrule && x.completedAt && fits(x)).map((x) => ({ x, done: true })),
    ]
      .sort((a, b) => score(b.x) - score(a.x) || (a.x.day ?? '9').localeCompare(b.x.day ?? '9'))
      .slice(0, 3)
      .map(({ x, done }) => ({ id: x.id, title: x.title, done }));
    return {
      tasksLeft: t.open.filter((x) => !!x.day && x.day <= c.today).length,
      done: t.done.length,
      yourThree,
      freeMin,
      current: current ? this.ref(current) : null,
      next: next ? this.ref(next) : null,
      events: todays.filter((i) => i.start && i.end).map((i) => ({ ...this.ref(i), allDay: i.allDay })),
      streak: t.streak + (t.done.length ? 1 : 0),
    };
  }

  private week(c: Clock, open: { day: string | null }[], cal: Instance[]): HomeWeekDay[] {
    const out: HomeWeekDay[] = [];
    for (let k = 0; k < 7; k++) {
      const date = addDays(c.today, k);
      const [y, m, d] = date.split('-').map(Number) as [number, number, number];
      const from = instantAt(y, m, d, 0, 0, c.tz).getTime();
      const to = instantAt(y, m, d + 1, 0, 0, c.tz).getTime();
      let events = 0;
      let busy = 0;
      for (const i of cal) {
        if (i.allDay) {
          if (i.startDate! <= date && i.endDate! > date) events++;
          continue;
        }
        const s = Date.parse(i.start!);
        const e = Date.parse(i.end!);
        if (s >= to || e <= from) continue;
        events++;
        busy += Math.min(e, to) - Math.max(s, from);
      }
      out.push({
        date,
        events,
        tasks: open.filter((t) => (k === 0 ? !!t.day && t.day <= date : t.day === date)).length,
        busyMin: Math.round(busy / 60_000),
      });
    }
    return out;
  }

  // ------------------------------------------------------------------ snooze, dismiss (spec 0029 §A)

  private async states(ownerId: string) {
    return this.db.select().from(homeItemState).where(eq(homeItemState.ownerId, ownerId));
  }

  private checkId(id: string): void {
    if (!ITEM_ID.test(id) || !kindOf(id)) throw badRequest('bad_item', 'That isn’t a Home item.');
  }

  private async keep(
    ownerId: string,
    itemId: string,
    set: { snoozedUntil?: Date | null; dismissedAt?: Date | null },
  ) {
    const at = new Date(this.now());
    await this.db
      .insert(homeItemState)
      .values({ ownerId, itemId, snoozedUntil: null, dismissedAt: null, ...set })
      .onConflictDoUpdate({
        target: [homeItemState.ownerId, homeItemState.itemId],
        set: { ...set, updatedAt: at },
      });
    // kept 30 days: older answers go
    await this.db
      .delete(homeItemState)
      .where(
        and(
          eq(homeItemState.ownerId, ownerId),
          lt(homeItemState.updatedAt, new Date(at.getTime() - STATE_KEEP_MS)),
        ),
      );
    this.forget(ownerId);
  }

  /** Tomorrow at 09:00 in the person's zone. */
  private async tomorrowMorning(ownerId: string): Promise<Date> {
    const c = this.brief.clock(await this.brief.tz(ownerId));
    const [y, m, d] = addDays(c.today, 1).split('-').map(Number) as [number, number, number];
    return instantAt(y, m, d, 9, 0, c.tz);
  }

  async snooze(ownerId: string, itemId: string, until?: string): Promise<{ itemId: string; until: string }> {
    this.checkId(itemId);
    const at = until ? new Date(until) : await this.tomorrowMorning(ownerId);
    if (at.getTime() <= this.now())
      throw badRequest('in_the_past', 'Snooze until a time that’s still ahead.');
    if (at.getTime() - this.now() > STATE_KEEP_MS) throw badRequest('too_far', 'Snooze for 30 days at most.');
    await this.keep(ownerId, itemId, { snoozedUntil: at, dismissedAt: null });
    return { itemId, until: at.toISOString() };
  }

  /** Undo of a snooze or a dismissal: my own only. */
  async restore(ownerId: string, itemId: string): Promise<{ itemId: string }> {
    this.checkId(itemId);
    await this.db
      .delete(homeItemState)
      .where(and(eq(homeItemState.ownerId, ownerId), eq(homeItemState.itemId, itemId)));
    this.forget(ownerId);
    return { itemId };
  }

  /** Gone for good; an item about a count (overdue, payments …) only for the rest of the day, as the count changes. */
  async dismiss(ownerId: string, itemId: string): Promise<{ itemId: string; until: string | null }> {
    this.checkId(itemId);
    if (AGGREGATE.has(itemId)) {
      const c = this.brief.clock(await this.brief.tz(ownerId));
      await this.keep(ownerId, itemId, { snoozedUntil: c.dayEnd, dismissedAt: null });
      return { itemId, until: c.dayEnd.toISOString() };
    }
    await this.keep(ownerId, itemId, { dismissedAt: new Date(this.now()), snoozedUntil: null });
    return { itemId, until: null };
  }

  // ------------------------------------------------------------------ acting in place (spec 0029 §B)

  async act(ownerId: string, itemId: string, b: HomeActBody): Promise<HomeActResult> {
    this.checkId(itemId);
    const kind = kindOf(itemId)!;
    if (!ACTS[kind].includes(b.kind)) throw badRequest('bad_act', 'That can’t be done to this item.');
    const p = await this.access.principal(ownerId);
    if (!p || p.disabled || !p.entitlements.has(MODULE[kind] as never)) throw forbidden();
    const parts = itemId.split(':');
    try {
      return await this.dispatch(ownerId, kind, parts, b, p.entitlements as Set<string>);
    } finally {
      this.forget(ownerId);
    }
  }

  private async dispatch(
    ownerId: string,
    kind: AttentionItem['kind'],
    parts: string[],
    b: HomeActBody,
    ents: Set<string>,
  ): Promise<HomeActResult> {
    const itemId = parts.join(':');
    if (b.kind === 'open') return { ok: true };
    switch (kind) {
      case 'mail': {
        const id = parts[1]!;
        if (b.kind === 'done') {
          await this.inbox.act(ownerId, id, 'done');
          return { ok: true };
        }
        return { ok: true, ref: await this.inbox.makeTask(ownerId, id) };
      }
      case 'overdue':
        await this.brief.moveOverdueToToday(ownerId);
        return { ok: true };
      case 'payments': {
        const top = await this.review.topToCheck(ownerId);
        if (!b.categoryId) throw badRequest('category_needed', 'Pick a category.');
        if (!top || !(await this.review.file(ownerId, top.tx.id, b.categoryId))) throw notFound();
        return { ok: true, ref: top.tx.id };
      }
      case 'due': {
        const [, what, id] = parts;
        // a debt's date: one of the person's own?
        const mine =
          what === 'iou'
            ? await this.db
                .select({ id: moneyIous.id })
                .from(moneyIous)
                .where(and(eq(moneyIous.id, id!), eq(moneyIous.ownerId, ownerId)))
            : [];
        if (what === 'card') {
          const [card] = await this.db
            .select({ id: moneyAccounts.id })
            .from(moneyAccounts)
            .where(and(eq(moneyAccounts.id, id!), eq(moneyAccounts.ownerId, ownerId)));
          if (!card) throw notFound();
          // no payment is made up (spec 0034): this due date is only out of the way until the bank says so
          if (b.kind === 'mark_paid') {
            await this.keep(ownerId, itemId, { dismissedAt: new Date(this.now()), snoozedUntil: null });
            return { ok: true };
          }
        } else if (!mine.length) throw notFound();
        if (b.kind === 'mark_paid') throw badRequest('bad_act', 'That can’t be done to this item.');
        await this.keep(ownerId, itemId, {
          snoozedUntil: await this.tomorrowMorning(ownerId),
          dismissedAt: null,
        });
        return { ok: true };
      }
      case 'drop': {
        if (!parts[1]) throw badRequest('bad_act', 'That can’t be done to this item.');
        const ref = await this.drop.add(ownerId, parts[1]);
        if (!ref) throw notFound('not_confirmed', 'That couldn’t be added. Open it in Drop.');
        return { ok: true, ref };
      }
      case 'ipo': {
        if (parts[0] !== 'ipo') return this.application(ownerId, parts[0]!, parts[1]!, b.kind);
        if (b.kind === 'approved' || b.kind === 'nudge')
          throw badRequest('bad_act', 'That can’t be done to this item.');
        const r = await this.ipo.decide(
          ownerId,
          parts[1]!,
          b.kind === 'apply' ? 'applying' : b.kind === 'skip' ? 'skipped' : 'applied',
        );
        return { ok: true, ref: r.taskId };
      }
      case 'expiring': {
        if (!ents.has('today')) throw forbidden();
        const [doc] = await this.db
          .select({ id: libraryDocs.id, title: libraryDocs.title, expiresOn: libraryDocs.expiresOn })
          .from(libraryDocs)
          .where(
            and(
              eq(libraryDocs.id, parts[1]!),
              eq(libraryDocs.ownerId, ownerId),
              isNull(libraryDocs.deletedAt),
            ),
          );
        if (!doc?.expiresOn) throw notFound();
        const p = await this.access.principal(ownerId);
        const c = this.brief.clock(await this.brief.tz(ownerId));
        const due = doc.expiresOn > addDays(c.today, 3) ? addDays(doc.expiresOn, -3) : c.today;
        // the same document asked twice is one task
        const taskId = v5(`${ownerId}|home-remind|${doc.id}`, NS);
        await this.sync.pushAsServer(
          { userId: ownerId, deviceId: SERVER_DEVICE, role: p!.role, entitlements: p!.entitlements },
          [
            {
              entity: TODAY_TASK,
              entityId: taskId,
              op: 'upsert',
              fields: {
                title: `Renew ${doc.title || 'the document'} (runs out ${doc.expiresOn})`.slice(0, 500),
                dueDate: due,
                timeZone: c.tz,
                priority: 2,
                notes: `ORVYN: /library?doc=${doc.id}`,
              },
            },
          ],
        );
        await this.keep(ownerId, itemId, { dismissedAt: new Date(this.now()), snoozedUntil: null });
        return { ok: true, ref: taskId };
      }
      default:
        throw badRequest('bad_act', 'That can’t be done to this item.');
    }
  }

  /** Someone's application in my round (spec 0038 §2): the mandate approved, or the message that asks them to apply. */
  private async application(
    ownerId: string,
    what: string,
    id: string,
    kind: HomeActBody['kind'],
  ): Promise<HomeActResult> {
    if (kind !== (what === 'mandate' ? 'approved' : 'nudge'))
      throw badRequest('bad_act', 'That can’t be done to this item.');
    if (kind === 'approved') {
      await this.pool.updateApplication(ownerId, id, { status: 'mandate' });
      return { ok: true, ref: id };
    }
    const [a] = await this.db
      .select({ roundId: ipoApplications.roundId, partnerId: ipoApplications.partnerId })
      .from(ipoApplications)
      .where(and(eq(ipoApplications.id, id), eq(ipoApplications.ownerId, ownerId)));
    if (!a) throw notFound();
    const [m] = await this.pool.messages(ownerId, a.roundId, { partnerIds: [a.partnerId], kind: 'apply' });
    return { ok: true, ref: id, href: m!.url };
  }

  // ------------------------------------------------------------------ closing the day (spec 0038 §3)

  private async writer(ownerId: string) {
    const p = await this.access.principal(ownerId);
    if (!p || p.disabled || !p.entitlements.has('today')) throw forbidden();
    return { userId: ownerId, deviceId: SERVER_DEVICE, role: p.role, entitlements: p.entitlements };
  }

  /** To another day, keeping its hour. */
  private moved(t: Task, day: string, tz: string) {
    const [y, m, d] = day.split('-').map(Number) as [number, number, number];
    const at = t.dueAt ? wallIn(t.dueAt, tz) : null;
    return at
      ? {
          dueAt: instantAt(y, m, d, at.h, at.mi, tz).toISOString(),
          dueDate: null,
          scheduledStart: null,
          moves: t.moves + 1,
        }
      : { dueDate: day, scheduledStart: null, moves: t.moves + 1 };
  }

  /** A task still open tonight: tomorrow's, or let go (skipped, with no reason asked). */
  async leftOver(ownerId: string, taskId: string, to: 'tomorrow' | 'let_go'): Promise<{ ok: true }> {
    const auth = await this.writer(ownerId);
    const c = this.brief.clock(await this.brief.tz(ownerId));
    const t = (await this.brief.openTasks(ownerId)).find((x) => x.id === taskId);
    if (!t || t.rrule) throw notFound();
    await this.sync.pushAsServer(auth, [
      {
        entity: TODAY_TASK,
        entityId: t.id,
        op: 'upsert',
        fields: to === 'tomorrow' ? this.moved(t, addDays(c.today, 1), c.tz) : skipFields(c.now, null),
      },
    ]);
    this.forget(ownerId);
    return { ok: true };
  }

  /**
   * The day is closed: each picked task gets tomorrow's date, anything else picked becomes a task for it. Only what the
   * evening offered can be picked.
   */
  async close(ownerId: string, picks: string[]): Promise<{ ok: true; day: string }> {
    const auth = await this.writer(ownerId);
    const c = this.brief.clock(await this.brief.tz(ownerId));
    this.forget(ownerId);
    const offered = (await this.home(ownerId)).dash.evening?.picks;
    if (!offered) throw badRequest('not_evening', 'The day can be closed in the evening.');
    const tomorrow = addDays(c.today, 1);
    const chosen = offered.filter((p) => picks.includes(p.key));
    const open = await this.brief.openTasks(ownerId);
    type Change = { entity: string; entityId: string; op: 'upsert'; fields: Record<string, unknown> };
    const changes = chosen.flatMap((p): Change[] => {
      const [kind, id] = p.key.split(':') as [string, string];
      if (kind === 'task') {
        const t = open.find((x) => x.id === id);
        if (!t || taskDayIn(this.like(t), c.tz) === tomorrow) return [];
        return [{ entity: TODAY_TASK, entityId: t.id, op: 'upsert', fields: this.moved(t, tomorrow, c.tz) }];
      }
      return [
        {
          entity: TODAY_TASK,
          // the same thing picked twice is one task
          entityId: v5(`${ownerId}|close|${tomorrow}|${p.key}`, NS),
          op: 'upsert',
          fields: { title: p.title.slice(0, 500), dueDate: tomorrow, timeZone: c.tz, priority: 2 },
        },
      ];
    });
    if (changes.length) await this.sync.pushAsServer(auth, changes);
    const kept = chosen.map((p) => p.key);
    await this.db
      .insert(homeDays)
      .values({ ownerId, day: c.today, picks: kept, closedAt: c.now })
      .onConflictDoUpdate({
        target: [homeDays.ownerId, homeDays.day],
        set: { picks: kept, closedAt: c.now, updatedAt: new Date() },
      });
    this.forget(ownerId);
    return { ok: true, day: tomorrow };
  }

  // ------------------------------------------------------------------ settings (spec 0029 §A, AC4)

  async settings(ownerId: string): Promise<HomeSettings> {
    const [r] = await this.db.select().from(homeSettings).where(eq(homeSettings.ownerId, ownerId));
    return HomeSettings.parse(r ? { cards: r.cards, place: r.place ?? null, eveningAt: r.eveningAt } : {});
  }

  async saveSettings(ownerId: string, s: HomeSettings): Promise<HomeSettings> {
    await this.db
      .insert(homeSettings)
      .values({ ownerId, cards: s.cards, place: s.place, eveningAt: s.eveningAt })
      .onConflictDoUpdate({
        target: homeSettings.ownerId,
        set: { cards: s.cards, place: s.place, eveningAt: s.eveningAt, updatedAt: new Date() },
      });
    this.forget(ownerId);
    return s;
  }

  /** Tests and admin: nothing else should touch these. */
  async forgetStates(ownerIds: string[]): Promise<void> {
    if (ownerIds.length) await this.db.delete(homeItemState).where(inArray(homeItemState.ownerId, ownerIds));
  }
}

const CONFIRM: Record<DropProposal['kind'], string> = {
  task: 'Add task',
  event: 'Add to calendar',
  expense: 'Add payment',
  note: 'Save note',
  file: 'Keep',
};

function dropTitle(p: DropProposal): string {
  if (p.kind === 'expense')
    return `${formatMoney(Math.round(p.amount * 100), p.currency)}${p.merchant ? ` at ${p.merchant}` : ''}`;
  return p.title;
}
