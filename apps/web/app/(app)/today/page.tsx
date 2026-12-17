'use client';

import { doneDayHeader, type Task } from '@orvyn/contracts';
import { workingRangesOn } from '@orvyn/contracts';
import type { Instance, Plan } from '@orvyn/today-plan';
import { EMPTY_QUERY, isEmptyQuery, taskMatches, type TaskQuery } from '@orvyn/today-plan';
import {
  AlarmClock,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  History,
  Inbox,
  Sparkles,
  Sun,
  Video,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { DockSheets, Label, Segmented, SkeletonRows, useToast } from '@/components/ui/bits';
import { openMeeting } from '@/components/connections';
import { TimerPill, WorkingOn } from '@/components/clickup';
import { GitHubCard } from '@/components/prs';
import { QuickAdd } from '@/components/quick-add';
import { ScheduleGroup, stateAt, time, useDayMeetings, useNow } from '@/components/schedule';
import { type NewTask, TaskSheet } from '@/components/task-sheet';
import { DayView } from '@/components/today-day';
import { CalendarViews, draftFrom, type EventDraft, EventSheet, PlanSheet, usePlanDay } from '@/components/today-calendar';
import { Board, SelectBar, TaskToolbar } from '@/components/task-views';
import { type RowCtx, TaskRow, useTaskActions } from '@/components/task-row';
import { Button } from '@/components/ui/button';
import { monthGrid } from '@/lib/calendar';
import { cn } from '@/lib/cn';
import {
  addDays,
  atWords,
  freeMinutes,
  loadDots,
  readView,
  summaryLine,
  tasksForDay,
  TODAY_VIEWS,
  type TodayViewKey,
  VIEW_KEY,
  weekDays,
} from '@/lib/day-timeline';
import { spring } from '@/lib/motion';
import { groupTasks, localDay, taskDay, taskMoment, useToday } from '@/lib/today';
import { dayWords } from '@/lib/work';

export default function TodayPage() {
  return (
    <div data-module="today">
      <TodayView />
    </div>
  );
}

type Scope = 'all' | 'today' | 'upcoming' | 'inbox' | 'done';

const VIEW_LABEL: Record<TodayViewKey, string> = { day: 'Day', list: 'List', board: 'Board', calendar: 'Calendar' };
const DEFAULT_HOURS = [{ start: '09:00', end: '18:00' }];

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}

function TodayView() {
  const { ready, tasks, pending, projects, settings, updateTask, events } = useToday();
  const toast = useToast();
  const plan = usePlanDay();
  const { toggleDone, tomorrow } = useTaskActions();
  const [now, setNow] = useState(() => new Date());
  const today = localDay(now);
  const [day, setDay] = useState(today);
  const [editing, setEditing] = useState<Task | null>(null);
  const [creating, setCreating] = useState<NewTask | null>(null);
  const [event, setEvent] = useState<EventDraft | null>(null);
  const [planned, setPlanned] = useState<Plan | null>(null);
  const [view, setView] = useState<TodayViewKey>('day');
  const [query, setQuery] = useState<TaskQuery>(EMPTY_QUERY);
  const [scope, setScope] = useState<Scope>('all');
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [seed, setSeed] = useState<{ text: string; n: number } | undefined>();
  const wide = useWide();
  const tz = settings?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const isToday = day === today;

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    try {
      setView(readView(localStorage.getItem(VIEW_KEY)));
    } catch {
      /* storage blocked: start on Day */
    }
    return () => clearInterval(t);
  }, []);
  // past midnight, a page left on "today" follows to the new today
  const [lastToday, setLastToday] = useState(today);
  useEffect(() => {
    if (today !== lastToday) {
      if (day === lastToday) setDay(today);
      setLastToday(today);
    }
  }, [today, lastToday, day]);

  const pickView = (v: TodayViewKey) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* fine */
    }
  };
  const filtered = useMemo(
    () => (isEmptyQuery(query) ? tasks : tasks.filter((t) => taskMatches(t, query, now, tz))),
    [tasks, query, now, tz],
  );
  const g = useMemo(() => groupTasks(filtered, now), [filtered, now]);
  const all = useMemo(() => groupTasks(tasks, now), [tasks, now]);
  const forDay = useMemo(() => tasksForDay(tasks, day), [tasks, day]);
  // on today the Day view's open tasks are the List's Today group (deadlines that came due included)
  const dayOpen = isToday ? all.today : forDay.open;
  const dayDone = isToday ? all.doneToday : forDay.done;
  const { timed } = useDayMeetings(day);
  const ms = now.getTime();
  const eventsLeft = isToday ? timed.filter((m) => stateAt(m, ms) !== 'ended').length : timed.length;
  const working = settings ? workingRangesOn(settings, day) : DEFAULT_HOURS;
  const busy = [
    ...timed.map((m) => ({ start: m.start, end: m.end })),
    ...dayOpen.flatMap((t) => {
      const s = taskMoment(t);
      return s === null ? [] : [{ start: s, end: s + (t.durationMin ?? 30) * 60_000 }];
    }),
  ];
  const free = day < today ? 0 : freeMinutes(day, working, busy, isToday ? ms : 0);
  const summary = summaryLine({ isToday, openTasks: dayOpen.length, events: eventsLeft, freeMin: free });
  const planCount = dayOpen.length + dayDone.length;

  const pickedTasks = tasks.filter((t) => picked.includes(t.id));
  const toggle = (t: Task) =>
    setPicked((p) => (p.includes(t.id) ? p.filter((x) => x !== t.id) : [...p, t.id]));
  const openTask = (t: Task) => {
    setEvent(null);
    setCreating(null);
    setEditing(t);
  };
  const open = (t: Task) => (selecting ? toggle(t) : openTask(t));
  const hold = (t: Task) => {
    if (selecting) return toggle(t);
    setSelecting(true);
    setPicked([t.id]);
  };
  function leaveSelecting() {
    setSelecting(false);
    setPicked([]);
  }
  const row: RowCtx = { now, selecting, picked, onOpen: open, onHold: hold };
  const filtering = !isEmptyQuery(query);
  const create = (t: NewTask) => {
    setEditing(null);
    setEvent(null);
    setCreating(t);
  };
  const runPlan = () => {
    const p = plan(day);
    if (p) setPlanned(p);
  };
  const moveAllToToday = async () => {
    const list = all.overdue;
    for (const t of list) {
      const at = t.dueAt ? new Date(t.dueAt) : null;
      await updateTask(t.id, {
        scheduledStart: null,
        ...(at
          ? { dueAt: new Date(`${today}T${at.toTimeString().slice(0, 5)}`).toISOString(), dueDate: null }
          : { dueDate: today, dueAt: null }),
      });
    }
    toast({ title: `Moved ${list.length} to today`, tone: 'success' });
  };
  const planInbox = () => {
    setDay(today);
    setScope('inbox');
    pickView('list');
  };

  // keyboard (spec 0026 §4): J/K move, X done, T tomorrow, E/Enter open, C new, 1–4 views, [ ] days, . today, P plan
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (selecting && e.key === 'Escape') return leaveSelecting();
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"]')) return;
      const rows = [...document.querySelectorAll<HTMLElement>('#today-main [data-row-id]')];
      const current = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-row-id]');
      const task = current ? tasks.find((t) => t.id === current.dataset.rowId) : undefined;
      const focusRow = (el: HTMLElement | undefined) => {
        el?.querySelector<HTMLElement>('[data-row-open]')?.focus();
        el?.scrollIntoView({ block: 'nearest' });
      };
      const k = e.key;
      let done = true;
      if (k === 'j' || k === 'J') focusRow(rows[current ? Math.min(rows.indexOf(current) + 1, rows.length - 1) : 0]);
      else if (k === 'k' || k === 'K') focusRow(rows[current ? Math.max(rows.indexOf(current) - 1, 0) : 0]);
      else if ((k === 'x' || k === 'X') && task) void toggleDone(task);
      else if ((k === 't' || k === 'T') && task && !task.completedAt) void tomorrow(task);
      else if ((k === 'e' || k === 'E') && task) openTask(task);
      else if (k === 'c' || k === 'C') document.getElementById('quick-add-input')?.focus();
      else if (k >= '1' && k <= '4') pickView(TODAY_VIEWS[Number(k) - 1]!);
      else if (k === '[') setDay((d) => addDays(d, -1));
      else if (k === ']') setDay((d) => addDays(d, 1));
      else if (k === '.') setDay(today);
      else if (k === 'p' || k === 'P') runPlan();
      else done = false;
      if (done) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const sheetOpen = !!editing || !!creating || !!event;
  const panel = wide && (view === 'day' || view === 'list');
  const sheets = (
    <>
      <TaskSheet
        task={editing}
        initial={creating}
        onClose={() => {
          setEditing(null);
          setCreating(null);
        }}
      />
      <EventSheet draft={event} onClose={() => setEvent(null)} />
    </>
  );

  return (
    <div className={cn('grid gap-8', panel && 'grid-cols-[minmax(0,1fr)_340px]')}>
      <div id="today-main" className={cn('flex min-w-0 flex-col gap-5', panel && 'mx-auto w-full max-w-[760px]')}>
        <header className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-callout font-medium text-orv-text2">
                {new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                })}
              </span>
              <div className="flex items-center gap-3">
                <h1 className="text-title2 md:text-title">
                  {isToday ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : dayWords(day, now)}
                </h1>
                {!isToday ? (
                  <button
                    type="button"
                    onClick={() => setDay(today)}
                    className="inline-flex h-7 items-center gap-1 rounded-orv-sm bg-orv-accent-soft px-2.5 text-caption font-semibold text-orv-accent-ink"
                  >
                    Back to today <kbd className="orv-kbd !h-4 !min-w-4 !border-0 !bg-transparent">.</kbd>
                  </button>
                ) : null}
              </div>
              <p className="tabular text-callout text-orv-text2" aria-live="polite">
                {ready ? summary : '\u00a0'}
              </p>
            </div>
            <div className="flex w-full flex-wrap items-center gap-2 md:w-auto">
              <TimerPill />
              {pending ? (
                <span className="tabular inline-flex h-7 items-center rounded-full bg-orv-fill px-2.5 text-caption text-orv-text2">
                  {pending} waiting to sync
                </span>
              ) : null}
              <Button variant="secondary" size="sm" onClick={runPlan} title="Plan my day (P)">
                <Sparkles size={15} className="text-orv-accent-ink" aria-hidden /> Plan my day
              </Button>
              <Button variant="secondary" size="sm" onClick={openMeeting} aria-label="Schedule a meeting" title="Schedule a meeting">
                <Video size={15} aria-hidden />
              </Button>
              <Segmented<TodayViewKey>
                label="Today view"
                fullOnPhone
                value={view}
                onChange={pickView}
                options={TODAY_VIEWS.map((v) => ({ value: v, label: VIEW_LABEL[v] }))}
              />
            </div>
          </div>
          {ready && planCount ? <Progress done={dayDone.length} total={planCount} /> : null}
        </header>

        <WeekStrip day={day} today={today} onPick={setDay} />

        <QuickAdd onExpand={create} defaultDay={day} seed={seed} />

        {ready && (view === 'list' || view === 'board') && !selecting ? (
          <TaskToolbar
            query={query}
            setQuery={setQuery}
            tasks={tasks}
            projects={projects}
            selecting={selecting}
            setSelecting={(v) => (v ? setSelecting(true) : leaveSelecting())}
          />
        ) : null}
        {ready && selecting ? (
          <div className="flex h-11 items-center gap-2 rounded-orv-md bg-orv-selected px-2 ring-1 ring-inset ring-orv-accent-fill">
            <button
              type="button"
              aria-label="Stop selecting"
              onClick={leaveSelecting}
              className="grid size-8 place-items-center rounded-orv-sm hover:bg-orv-fill"
            >
              <X size={16} />
            </button>
            <span className="tabular flex-1 text-[14px] font-semibold">
              {picked.length ? `${picked.length} selected` : 'Tap tasks to select'}
            </span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                const openIds = filtered.filter((t) => !t.completedAt).map((t) => t.id);
                setPicked((p) => (p.length >= openIds.length ? [] : openIds));
              }}
            >
              Select all
            </Button>
          </div>
        ) : null}

        {!ready ? (
          <SkeletonRows rows={5} label="Loading tasks" />
        ) : view === 'calendar' ? (
          <CalendarViews onOpenTask={openTask} day={day} onDayChange={setDay} />
        ) : view === 'board' ? (
          <Board
            tasks={
              isToday
                ? filtered
                : filtered.filter((t) =>
                    t.completedAt ? localDay(new Date(t.completedAt)) === day : taskDay(t) === day,
                  )
            }
            projects={projects}
            onOpen={open}
            day={day}
          />
        ) : view === 'day' ? (
          <DayView
            day={day}
            row={row}
            overdue={all.overdue}
            open={dayOpen}
            done={dayDone}
            inboxCount={all.inbox.length}
            onOpenEvent={(i: Instance) => {
              setEditing(null);
              setCreating(null);
              setEvent(draftFrom(events, i));
            }}
            onFollowUp={(title) => create({ title, dueDate: today })}
            onAddAt={(at) => setSeed({ text: atWords(at), n: Date.now() })}
            onPlanInbox={planInbox}
            onMoveAllToToday={() => void moveAllToToday()}
          />
        ) : (
          <ListView
            g={g}
            filtered={filtered}
            day={day}
            isToday={isToday}
            row={row}
            tz={tz}
            scope={scope}
            setScope={setScope}
            filtering={filtering}
            onFollowUp={(title) => create({ title, dueDate: today })}
          />
        )}

        <AnimatePresence>
          {selecting ? <SelectBar picked={pickedTasks} projects={projects} clear={leaveSelecting} /> : null}
        </AnimatePresence>
        {!panel ? sheets : null}
      </div>

      {panel ? (
        <aside aria-label="Day panel" className="sticky top-8 flex max-h-[calc(100dvh-4rem)] flex-col gap-4 self-start">
          {sheetOpen ? (
            <DockSheets>{sheets}</DockSheets>
          ) : (
            <>
              <UpNext day={day} isToday={isToday} tasks={dayOpen} now={now} onOpen={openTask} />
              <MiniMonth day={day} today={today} onPick={setDay} />
              <InboxCard count={all.inbox.length} onPlan={planInbox} />
            </>
          )}
        </aside>
      ) : null}

      <PlanSheet plan={planned} onClose={() => setPlanned(null)} />
    </div>
  );
}

// ------------------------------------------------------------------ header pieces

function Progress({ done, total }: { done: number; total: number }) {
  const segments = Math.min(total, 24);
  const filled = Math.round((done / total) * segments);
  return (
    <div className="flex items-center gap-3">
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-label={`${done} of ${total} done`}
        className="flex h-1.5 flex-1 gap-[3px]"
      >
        {Array.from({ length: segments }, (_, i) => (
          <span
            key={i}
            className={cn('flex-1 rounded-full transition-colors', i < filled ? 'bg-orv-accent' : 'bg-orv-fill-strong')}
          />
        ))}
      </div>
      <span className="tabular shrink-0 text-caption text-orv-text2">
        {done} of {total} done
      </span>
    </div>
  );
}

/** Mon–Sun with load dots; arrows step a week (spec 0026 §2). */
function WeekStrip({ day, today, onPick }: { day: string; today: string; onPick(d: string): void }) {
  const { tasks } = useToday();
  const days = weekDays(day);
  const load = useWeekLoad(days, tasks);
  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        aria-label="Previous week"
        onClick={() => onPick(addDays(day, -7))}
        className="grid h-[58px] w-7 shrink-0 place-items-center rounded-orv-sm text-orv-text2 transition-colors hover:bg-orv-fill hover:text-orv-text max-sm:hidden"
      >
        <ChevronLeft size={16} />
      </button>
      <div role="tablist" aria-label="This week" className="grid flex-1 grid-cols-7 gap-1 sm:gap-1.5">
        {days.map((d) => {
          const sel = d === day;
          const date = new Date(`${d}T12:00:00`);
          const n = loadDots(load.get(d) ?? 0);
          return (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={sel}
              aria-label={`${date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}${load.get(d) ? `, ${load.get(d)} planned` : ''}`}
              onClick={() => onPick(d)}
              className={cn(
                'flex h-[58px] flex-col items-center justify-center gap-0.5 rounded-orv-md transition-colors',
                sel
                  ? 'bg-orv-inverse text-orv-on-inverse shadow-orv-sm'
                  : 'border border-orv-line bg-orv-surface hover:border-orv-line-strong',
                !sel && d < today && 'opacity-70',
              )}
            >
              <span className="text-caption font-medium opacity-80">
                {date.toLocaleDateString(undefined, { weekday: 'short' })}
              </span>
              <span
                className={cn(
                  'tabular text-[16px] font-semibold leading-none',
                  !sel && d === today && 'text-orv-accent-ink',
                )}
              >
                {date.getDate()}
              </span>
              <span className="flex h-1 gap-0.5" aria-hidden>
                {Array.from({ length: n }, (_, i) => (
                  <span
                    key={i}
                    className={cn('size-1 rounded-full', sel ? 'bg-orv-on-inverse' : 'bg-orv-text3')}
                  />
                ))}
              </span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        aria-label="Next week"
        onClick={() => onPick(addDays(day, 7))}
        className="grid h-[58px] w-7 shrink-0 place-items-center rounded-orv-sm text-orv-text2 transition-colors hover:bg-orv-fill hover:text-orv-text max-sm:hidden"
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

/** Planned tasks (open, or done that day) plus timed events, per day of a range. */
function useWeekLoad(days: string[], tasks: Task[]) {
  const { events, calendars } = useToday();
  const first = days[0]!;
  const last = days[days.length - 1]!;
  return useMemo(() => {
    const m = new Map<string, number>();
    const bump = (d: string | null) => d && d >= first && d <= last && m.set(d, (m.get(d) ?? 0) + 1);
    for (const t of tasks) bump(t.completedAt ? localDay(new Date(t.completedAt)) : taskDay(t));
    const hidden = new Set(calendars.filter((c) => !c.visible).map((c) => c.id));
    for (const e of events) {
      if (e.calendarId && hidden.has(e.calendarId)) continue;
      if (e.rrule) continue; // repeating events are counted through the day view; dots stay a rough load
      if (e.start) bump(localDay(new Date(e.start)));
    }
    return m;
  }, [tasks, events, calendars, first, last]);
}

// ------------------------------------------------------------------ the right panel

function UpNext({
  day,
  isToday,
  tasks,
  now,
  onOpen,
}: {
  day: string;
  isToday: boolean;
  tasks: Task[];
  now: Date;
  onOpen(t: Task): void;
}) {
  const { timed } = useDayMeetings(day);
  const tick = useNow(60_000);
  const items = [
    ...timed
      .filter((m) => !isToday || m.end > tick)
      .map((m) => ({ key: `e-${m.i.eventId}-${m.i.occurrence}`, at: m.start, title: m.i.title, colour: m.colour, live: isToday && m.start <= tick, task: null as Task | null })),
    ...tasks.flatMap((t) => {
      const s = taskMoment(t);
      return s !== null && (!isToday || s >= now.getTime() - 30 * 60_000)
        ? [{ key: `t-${t.id}`, at: s, title: t.title, colour: null as string | null, live: false, task: t }]
        : [];
    }),
  ]
    .sort((a, b) => a.at - b.at)
    .slice(0, 3);
  return (
    <section aria-label="Up next" className="card p-4">
      <h2 className="mb-2 text-label uppercase text-orv-text2">{isToday ? 'Up next' : 'First up'}</h2>
      {items.length ? (
        <ul className="flex flex-col gap-1">
          {items.map((it) => (
            <li key={it.key}>
              <button
                type="button"
                disabled={!it.task}
                onClick={() => it.task && onOpen(it.task)}
                className="flex w-full items-center gap-3 rounded-orv-sm px-1.5 py-1.5 text-left transition-colors enabled:hover:bg-orv-fill"
              >
                <span className="tabular w-[58px] shrink-0 text-callout text-orv-text2">
                  {it.live ? <span className="font-semibold text-orv-accent-ink">Now</span> : time(it.at)}
                </span>
                {it.colour ? (
                  <span aria-hidden className="h-6 w-1 shrink-0 rounded-full" style={{ background: it.colour }} />
                ) : (
                  <span aria-hidden className="size-3.5 shrink-0 rounded-[4px] border-[1.5px] border-orv-line-strong" />
                )}
                <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{it.title}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-callout text-orv-text2">
          {isToday ? 'Nothing else on the clock today.' : 'Nothing with a time that day.'}
        </p>
      )}
    </section>
  );
}

function MiniMonth({ day, today, onPick }: { day: string; today: string; onPick(d: string): void }) {
  const { tasks } = useToday();
  const [month, setMonth] = useState(day.slice(0, 7));
  useEffect(() => setMonth(day.slice(0, 7)), [day]);
  const grid = monthGrid(`${month}-01`);
  const load = useWeekLoad(grid, tasks);
  const [y, m] = month.split('-').map(Number) as [number, number];
  const step = (n: number) => setMonth(localDay(new Date(y, m - 1 + n, 1)).slice(0, 7));
  return (
    <section aria-label="Month" className="card p-4">
      <div className="mb-2 flex items-center gap-1">
        <h2 className="flex-1 text-[14px] font-semibold">
          {new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </h2>
        <button
          type="button"
          aria-label="Previous month"
          onClick={() => step(-1)}
          className="grid size-7 place-items-center rounded-orv-xs text-orv-text2 hover:bg-orv-fill hover:text-orv-text"
        >
          <ChevronLeft size={15} />
        </button>
        <button
          type="button"
          aria-label="Next month"
          onClick={() => step(1)}
          className="grid size-7 place-items-center rounded-orv-xs text-orv-text2 hover:bg-orv-fill hover:text-orv-text"
        >
          <ChevronRight size={15} />
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-caption text-orv-text3" aria-hidden>
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <span key={i} className="py-1">
            {d}
          </span>
        ))}
      </div>
      <div role="grid" aria-label="Pick a day" className="grid grid-cols-7 gap-y-0.5">
        {grid.map((d) => {
          const sel = d === day;
          const out = d.slice(0, 7) !== month;
          return (
            <button
              key={d}
              type="button"
              role="gridcell"
              aria-selected={sel}
              aria-label={new Date(`${d}T12:00:00`).toLocaleDateString(undefined, {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
              })}
              onClick={() => onPick(d)}
              className={cn(
                'tabular relative mx-auto grid size-9 place-items-center rounded-orv-sm text-[13px] transition-colors',
                sel
                  ? 'bg-orv-inverse font-semibold text-orv-on-inverse'
                  : d === today
                    ? 'font-semibold text-orv-accent-ink hover:bg-orv-fill'
                    : 'hover:bg-orv-fill',
                out && !sel && 'text-orv-text3',
              )}
            >
              {Number(d.slice(8))}
              {load.get(d) && !sel ? (
                <span aria-hidden className="absolute bottom-1 size-1 rounded-full bg-orv-text3" />
              ) : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function InboxCard({ count, onPlan }: { count: number; onPlan(): void }) {
  return (
    <section aria-label="Inbox" className="card flex items-center gap-3 p-4">
      <span data-module="today" className="tile size-9">
        <Inbox size={17} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold">Inbox</p>
        <p className="tabular text-callout text-orv-text2">
          {count ? `${count} without a day` : 'Everything has a day'}
        </p>
      </div>
      {count ? (
        <Button size="sm" variant="secondary" onClick={onPlan}>
          Plan from Inbox
        </Button>
      ) : null}
    </section>
  );
}

// ------------------------------------------------------------------ the List view (0012, restyled; follows the picked day)

function ListView({
  g,
  filtered,
  day,
  isToday,
  row,
  tz,
  scope,
  setScope,
  filtering,
  onFollowUp,
}: {
  g: ReturnType<typeof groupTasks>;
  filtered: Task[];
  day: string;
  isToday: boolean;
  row: RowCtx;
  tz: string;
  scope: Scope;
  setScope(s: Scope): void;
  filtering: boolean;
  onFollowUp(title: string): void;
}) {
  if (!isToday) {
    const d = tasksForDay(filtered, day);
    const name = dayWords(day, row.now);
    return (
      <>
        {!filtering ? <ScheduleGroup day={day} onFollowUp={onFollowUp} /> : null}
        <Section
          title={name}
          icon={<CalendarDays size={14} />}
          items={d.open.sort((a, b) => (taskMoment(a) ?? Infinity) - (taskMoment(b) ?? Infinity) || b.priority - a.priority)}
          row={row}
          day={day}
          empty={filtering ? 'Nothing matches that day.' : 'Nothing planned for that day yet.'}
        />
        {d.done.length ? (
          <Section title="Done" icon={<CheckCheck size={14} />} tone="success" items={d.done} row={row} day={day} collapsible />
        ) : null}
      </>
    );
  }
  return (
    <>
      <div className="flex items-center justify-between gap-2 overflow-x-auto">
        <Segmented<Scope>
          label="Show"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'all', label: 'All' },
            { value: 'today', label: 'Today' },
            { value: 'upcoming', label: 'Upcoming' },
            { value: 'inbox', label: 'Inbox' },
            { value: 'done', label: 'Done' },
          ]}
        />
      </div>
      {scope === 'done' ? (
        <DoneByDay tasks={filtered.filter((t) => t.completedAt)} row={row} tz={tz} />
      ) : (
        <>
          {(scope === 'all' || scope === 'today') && !filtering ? <ScheduleGroup onFollowUp={onFollowUp} /> : null}
          {scope === 'all' || scope === 'today' ? (
            <>
              {g.overdue.length ? (
                <Section title="Overdue" icon={<AlarmClock size={14} />} tone="warning" items={g.overdue} row={row} />
              ) : null}
              <Section
                title="Today"
                icon={<Sun size={14} />}
                items={g.today}
                row={row}
                empty={filtering ? 'Nothing matches today.' : 'Nothing planned for today. Add something above, or enjoy it.'}
              />
              {!filtering ? <WorkingOn /> : null}
            </>
          ) : null}
          {(scope === 'all' && g.upcoming.length) || scope === 'upcoming' ? (
            <Section
              title="Upcoming"
              icon={<CalendarDays size={14} />}
              items={g.upcoming}
              row={row}
              empty="Nothing coming up."
              dayHeaders
            />
          ) : null}
          {scope === 'all' || scope === 'inbox' ? (
            <Section
              title="Inbox"
              icon={<Inbox size={14} />}
              items={g.inbox}
              row={row}
              hint={g.inbox.length ? 'No day yet — give one a day to plan it.' : undefined}
              empty={filtering ? 'Nothing matches in the Inbox.' : 'Inbox zero — everything has a day.'}
            />
          ) : null}
          {scope === 'all' && g.doneToday.length ? (
            <Section
              title="Done today"
              icon={<CheckCheck size={14} />}
              tone="success"
              items={g.doneToday}
              row={row}
              collapsible
            />
          ) : null}
          {scope === 'all' && !filtering ? <GitHubCard /> : null}
        </>
      )}
    </>
  );
}

function Section({
  title,
  items,
  row,
  icon,
  tone,
  empty,
  hint,
  collapsible,
  dayHeaders,
  day,
}: {
  title: string;
  items: Task[];
  row: RowCtx;
  icon?: ReactNode;
  tone?: 'warning' | 'success';
  empty?: string;
  hint?: string;
  collapsible?: boolean;
  dayHeaders?: boolean;
  day?: string;
}) {
  const [open, setOpen] = useState(true);
  let last: string | null = null;
  return (
    <section
      className={cn('px-2 py-2 sm:px-3', tone === 'warning' ? 'rounded-orv-lg bg-orv-warning-soft' : 'card')}
      aria-label={`${title} section`}
    >
      <button
        type="button"
        disabled={!collapsible}
        aria-expanded={collapsible ? open : undefined}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 rounded-orv-sm px-2 pb-1 pt-2 text-left disabled:cursor-default"
      >
        <span
          className={cn(
            tone === 'warning' ? 'text-orv-warning' : tone === 'success' ? 'text-orv-success' : 'text-orv-text2',
          )}
          aria-hidden
        >
          {icon}
        </span>
        <Label className={tone === 'warning' ? '!text-orv-warning' : ''}>{title}</Label>
        {items.length ? <span className="tabular text-caption text-orv-text3">{items.length}</span> : null}
        <span className="flex-1" />
        {collapsible ? (
          <ChevronDown size={15} className={cn('text-orv-text2 transition-transform', open && 'rotate-180')} />
        ) : null}
      </button>
      {hint ? <p className="px-2 pb-1 text-caption text-orv-text2">{hint}</p> : null}
      {open ? (
        <ul className="flex flex-col" aria-label={title}>
          <AnimatePresence initial={false}>
            {items.map((t) => {
              const d = taskDay(t);
              const header = dayHeaders && d !== last ? ((last = d), d) : null;
              return (
                <motion.li
                  key={t.id}
                  layout
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 8, scale: 0.98 }}
                  transition={spring.smooth}
                >
                  {header ? (
                    <p className="px-2 pb-0.5 pt-3 text-caption font-semibold text-orv-text2">
                      {dayWords(header, row.now)}
                    </p>
                  ) : null}
                  <TaskRow task={t} row={row} day={day} tone={tone === 'warning' ? 'warning' : undefined} />
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      ) : null}
      {!items.length && empty ? <p className="px-2 py-2 text-callout text-orv-text2">{empty}</p> : null}
    </section>
  );
}

/** The Done tab: day headers, newest first, a month at a time (spec 0012 A1). */
function DoneByDay({ tasks, row, tz }: { tasks: Task[]; row: RowCtx; tz: string }) {
  const [days, setDays] = useState(30);
  const all = [...tasks].sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
  const since = row.now.getTime() - days * 86_400_000;
  const shown = all.filter((t) => Date.parse(t.completedAt!) > since);
  const groups = new Map<string, Task[]>();
  for (const t of shown) {
    const k = doneDayHeader(t.completedAt!, row.now, tz);
    const list = groups.get(k);
    if (list) list.push(t);
    else groups.set(k, [t]);
  }
  if (!all.length)
    return <p className="card p-5 text-callout text-orv-text2">Nothing finished yet. It’ll all be here, by day.</p>;
  return (
    <>
      {[...groups.entries()].map(([k, items]) => (
        <Section key={k} title={k} icon={<Check size={14} />} tone="success" items={items} row={row} />
      ))}
      {shown.length < all.length ? (
        <Button variant="ghost" className="self-center" onClick={() => setDays((d) => d + 60)}>
          <History size={15} /> Show older ({all.length - shown.length})
        </Button>
      ) : null}
    </>
  );
}

