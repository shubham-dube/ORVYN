'use client';

import type { Plan, TaskQuery } from '@orvyn/today-plan';
import type { Task } from '@orvyn/contracts';
import { EMPTY_QUERY, isEmptyQuery, taskMatches } from '@orvyn/today-plan';
import { ChevronDown, ChevronLeft, ChevronRight, ListChecks, Sparkles, Video, X } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { TimerPill, WorkingOn } from '@/components/clickup';
import { openMeeting } from '@/components/connections';
import { GitHubCard } from '@/components/prs';
import { QuickAdd } from '@/components/quick-add';
import { type NewTask, TaskSheet } from '@/components/task-sheet';
import { type RowCtx, useTaskActions } from '@/components/task-row';
import { Board, SelectBar } from '@/components/task-views';
import {
  CalendarViews,
  type EventDraft,
  EventSheet,
  PlanSheet,
  usePlanDay,
} from '@/components/today-calendar';
import { DayArc } from '@/components/today/day-arc';
import { FilterBar, FindField } from '@/components/today/finder';
import { ClosedHistory, ClosedOn, ClosedToday, DayList, InboxCard, Upcoming } from '@/components/today/list';
import { Review, SkipTrendCard } from '@/components/today/review';
import { Settle } from '@/components/today/settle';
import { DockSheets, Segmented, SkeletonRows } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { monthGrid } from '@/lib/calendar';
import { cn } from '@/lib/cn';
import { addDays, readView, tasksForDay, TODAY_VIEWS, type TodayViewKey, VIEW_KEY } from '@/lib/day-timeline';
import { groupTasks, localDay, taskDay, useToday } from '@/lib/today';
import { dayWords } from '@/lib/work';

export default function TodayPage() {
  return (
    <div data-module="today">
      <TodayView />
    </div>
  );
}

const VIEW_LABEL: Record<TodayViewKey, string> = {
  list: 'List',
  board: 'Board',
  calendar: 'Calendar',
  review: 'Review',
};

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

const ICON_BUTTON =
  'grid size-10 shrink-0 place-items-center rounded-orv-md border border-orv-line-strong bg-orv-surface transition-colors hover:bg-orv-raised';

/** Room for the arc (or an open task) beside the list. */
function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1180px)');
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}

function TodayView() {
  const { ready, tasks, pending, projects, settings } = useToday();
  const plan = usePlanDay();
  const { toggleDone, tomorrow } = useTaskActions();
  const [now, setNow] = useState(() => new Date());
  const today = localDay(now);
  const [day, setDay] = useState(today);
  const [editing, setEditing] = useState<Task | null>(null);
  const [creating, setCreating] = useState<NewTask | null>(null);
  const [event, setEvent] = useState<EventDraft | null>(null);
  const [planned, setPlanned] = useState<Plan | null>(null);
  const [settling, setSettling] = useState(false);
  const [history, setHistory] = useState(false);
  const [view, setView] = useState<TodayViewKey>('list');
  const [query, setQuery] = useState<TaskQuery>(EMPTY_QUERY);
  const searchBox = useRef<HTMLInputElement>(null);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const wide = useWide();
  const tz = settings?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const isToday = day === today;

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    try {
      setView(readView(localStorage.getItem(VIEW_KEY)));
    } catch {
      /* storage blocked: start on the List */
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
    setHistory(false);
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
  const thatDay = useMemo(() => tasksForDay(filtered, day), [filtered, day]);
  const left = isToday ? all.today.length : tasksForDay(tasks, day).open.length;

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
  const openEvent = (d: EventDraft) => {
    setEditing(null);
    setCreating(null);
    setEvent(d);
  };
  const runPlan = () => {
    if (!ready) return;
    const p = plan(day);
    if (p) setPlanned(p);
  };
  // Home's links (spec 0038): a day of the week, or Plan my day
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !ready) return;
    asked.current = true;
    const q = new URL(window.location.href).searchParams;
    const d = q.get('day');
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) setDay(d);
    if (q.has('plan')) runPlan();
    if (q.has('day') || q.has('plan')) window.history.replaceState(null, '', '/today');
  });
  // search and filters narrow the List and the Board; from Calendar or Review, the search goes to the List
  const toList = () => {
    if (view !== 'list' && view !== 'board') pickView('list');
  };

  // keyboard (spec 0026 §4, 0033 §3): J/K move, X done, T tomorrow, S move or skip, E/Enter open, C new, 1–4 views,
  // [ ] days, . today, P plan, / search, F filters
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
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      let done = true;
      if (k === 'j') focusRow(rows[current ? Math.min(rows.indexOf(current) + 1, rows.length - 1) : 0]);
      else if (k === 'k') focusRow(rows[current ? Math.max(rows.indexOf(current) - 1, 0) : 0]);
      else if (k === 'x' && task) void toggleDone(task);
      else if (k === 't' && task && !task.completedAt) void tomorrow(task);
      else if (k === 's' && current) current.querySelector<HTMLElement>('[data-skip]')?.click();
      else if (k === 'e' && task) openTask(task);
      else if (k === 'c') {
        if (view === 'calendar' || view === 'review') pickView('list');
        // the box is there on the next frame when the view just changed
        requestAnimationFrame(() => document.getElementById('quick-add-input')?.focus());
      } else if (k >= '1' && k <= '4') pickView(TODAY_VIEWS[Number(k) - 1]!);
      else if (k === '[') setDay((d) => addDays(d, -1));
      else if (k === ']') setDay((d) => addDays(d, 1));
      else if (k === '.') setDay(today);
      else if (k === 'p') runPlan();
      else if (k === '/') searchBox.current?.focus();
      else if (k === 'f') {
        toList();
        requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-filters]')?.click());
      } else done = false;
      if (done) e.preventDefault();
    };
    // before the shell's own listener, which opens Capture on a C that no page took
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const listing = view === 'list' && !history;
  const panel = wide && listing;
  const docked = panel && (!!editing || !!creating || !!event);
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
  const arc = <DayArc day={day} left={left} onOpen={openTask} />;
  const closedToday = <ClosedToday tasks={g.doneToday} row={row} onHistory={() => setHistory(true)} />;
  // beside the list: the day, then what has no day yet, what you're working on, and what's closed (spec 0033 §3)
  const sideTasks = (compact: boolean) => (
    <>
      <InboxCard tasks={g.inbox} row={row} compact={compact} />
      {!filtering ? <WorkingOn /> : null}
      {closedToday}
      {!filtering ? <GitHubCard /> : null}
    </>
  );
  const followUp = (title: string) => create({ title, dueDate: isToday ? today : day });

  return (
    <div id="today-main" className="flex min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-3">
        <h1 className="text-[28px] font-semibold leading-none tracking-[-0.035em]">
          {isToday ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : dayWords(day, now)}
        </h1>
        <DayPicker day={day} today={today} onPick={setDay} />
        {!isToday ? (
          <button
            type="button"
            onClick={() => setDay(today)}
            className="inline-flex h-8 items-center gap-1 rounded-orv-sm bg-orv-accent-soft px-2.5 text-[13px] font-semibold text-orv-accent-ink"
          >
            Back to today <kbd className="orv-kbd !h-4 !min-w-4 !border-0 !bg-transparent">.</kbd>
          </button>
        ) : null}
        <TimerPill />
        {pending ? (
          <span className="tabular inline-flex h-7 items-center rounded-full bg-orv-fill px-2.5 text-caption text-orv-text2">
            {pending} waiting to sync
          </span>
        ) : null}
        <div className="ml-auto flex flex-wrap items-center gap-3 max-md:ml-0 max-md:w-full max-md:gap-2">
          <FindField
            query={query}
            setQuery={setQuery}
            tasks={tasks}
            projects={projects}
            matches={filtered.filter((t) => !t.completedAt).length}
            inputRef={searchBox}
            onFocus={toList}
          />
          {view === 'list' || view === 'board' ? (
            <button
              type="button"
              aria-label="Select tasks"
              title="Select tasks"
              aria-pressed={selecting}
              onClick={() => (selecting ? leaveSelecting() : setSelecting(true))}
              className={cn(ICON_BUTTON, selecting && 'border-orv-accent-fill text-orv-accent-ink')}
            >
              <ListChecks size={18} aria-hidden />
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Schedule a meeting"
            title="Schedule a meeting"
            onClick={openMeeting}
            className={ICON_BUTTON}
          >
            <Video size={18} aria-hidden />
          </button>
          <button
            type="button"
            onClick={runPlan}
            disabled={!ready}
            title="Plan my day (P)"
            className="disabled:opacity-60 inline-flex h-10 items-center gap-2 rounded-orv-md border border-orv-line-strong bg-orv-surface px-3.5 text-[14px] font-medium transition-colors hover:bg-orv-raised"
          >
            <Sparkles size={16} className="text-orv-accent-ink" aria-hidden /> Plan my day
          </button>
          <Segmented<TodayViewKey>
            label="Today view"
            fullOnPhone
            value={view}
            onChange={pickView}
            options={TODAY_VIEWS.map((v) => ({ value: v, label: VIEW_LABEL[v] }))}
          />
        </div>
      </header>

      {ready && (view === 'list' || view === 'board') && !selecting ? (
        <FilterBar query={query} setQuery={setQuery} projects={projects} />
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
      ) : view === 'review' ? (
        <Review onOpen={openTask} />
      ) : view === 'calendar' ? (
        <CalendarViews onOpenTask={openTask} day={day} onDayChange={setDay} />
      ) : view === 'board' ? (
        <>
          <QuickAdd onExpand={create} defaultDay={day} />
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
        </>
      ) : history ? (
        <ClosedHistory tasks={filtered} row={row} tz={tz} onBack={() => setHistory(false)} />
      ) : (
        <div
          className={cn(
            'grid gap-4',
            panel && (docked ? 'grid-cols-[minmax(0,1fr)_420px]' : 'grid-cols-[minmax(0,1fr)_384px]'),
          )}
        >
          <div className="flex min-w-0 flex-col gap-4">
            {!panel ? arc : null}
            <QuickAdd onExpand={create} defaultDay={day} />
            <DayList
              g={isToday ? g : { overdue: [], today: thatDay.open }}
              day={day}
              filtering={filtering}
              row={row}
              onSettle={() => setSettling(true)}
              onOpenEvent={openEvent}
              onFollowUp={followUp}
            />
            {isToday ? (
              <>
                <Upcoming tasks={g.upcoming} row={row} />
                {!panel || docked ? sideTasks(false) : null}
              </>
            ) : (
              <ClosedOn tasks={filtered} day={day} row={row} />
            )}
          </div>
          {panel ? (
            <aside aria-label="Day panel" className="min-w-0">
              {docked ? (
                // an open task stays in view while the list beside it scrolls
                <div className="sticky top-8 flex max-h-[calc(100dvh-4rem)] flex-col">
                  <DockSheets>{sheets}</DockSheets>
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  {arc}
                  {isToday ? sideTasks(true) : null}
                  <SkipTrendCard />
                </div>
              )}
            </aside>
          ) : null}
        </div>
      )}

      <AnimatePresence>
        {selecting ? <SelectBar picked={pickedTasks} projects={projects} clear={leaveSelecting} /> : null}
      </AnimatePresence>
      {!docked ? sheets : null}
      {settling ? <Settle overdue={all.overdue} onClose={() => setSettling(false)} /> : null}
      <PlanSheet plan={planned} onClose={() => setPlanned(null)} />
    </div>
  );
}

// ------------------------------------------------------------------ the date in the header

/** ‹ Monday, 21 December ⌄ › with a month behind it. */
function DayPicker({ day, today, onPick }: { day: string; today: string; onPick(d: string): void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open]);
  const arrow =
    'grid size-9 place-items-center rounded-orv-sm text-orv-text2 transition-colors hover:bg-orv-fill hover:text-orv-text';
  return (
    <div className="relative flex items-center">
      <button
        type="button"
        aria-label="Previous day"
        onClick={() => onPick(addDays(day, -1))}
        className={arrow}
      >
        <ChevronLeft size={18} />
      </button>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="tabular inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-orv-sm px-2.5 text-[14px] font-medium transition-colors hover:bg-orv-fill"
      >
        {new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        })}
        <ChevronDown size={15} aria-hidden />
      </button>
      <button type="button" aria-label="Next day" onClick={() => onPick(addDays(day, 1))} className={arrow}>
        <ChevronRight size={18} />
      </button>
      {open ? (
        <>
          <button
            type="button"
            aria-hidden
            tabIndex={-1}
            className="fixed inset-0 z-20 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div
            role="dialog"
            aria-label="Pick a day"
            className="absolute left-0 top-11 z-30 w-[304px] rounded-[22px] border border-orv-line bg-orv-surface p-4 shadow-orv-big"
          >
            <MiniMonth
              day={day}
              today={today}
              onPick={(d) => {
                onPick(d);
                setOpen(false);
              }}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}

function MiniMonth({ day, today, onPick }: { day: string; today: string; onPick(d: string): void }) {
  const { tasks, events, calendars } = useToday();
  const [month, setMonth] = useState(day.slice(0, 7));
  useEffect(() => setMonth(day.slice(0, 7)), [day]);
  const grid = monthGrid(`${month}-01`);
  // days with something on them; repeating events are left to the day itself, the dots stay a rough load
  const busy = useMemo(() => {
    const hidden = new Set(calendars.filter((c) => !c.visible).map((c) => c.id));
    return new Set([
      ...tasks.map((t) => (t.completedAt ? localDay(new Date(t.completedAt)) : taskDay(t))),
      ...events
        .filter((e) => !e.rrule && e.start && !(e.calendarId && hidden.has(e.calendarId)))
        .map((e) => localDay(new Date(e.start!))),
    ]);
  }, [tasks, events, calendars]);
  const [y, m] = month.split('-').map(Number) as [number, number];
  const step = (n: number) => setMonth(localDay(new Date(y, m - 1 + n, 1)).slice(0, 7));
  const arrow =
    'grid size-8 place-items-center rounded-orv-sm text-orv-text2 hover:bg-orv-fill hover:text-orv-text';
  return (
    <>
      <div className="mb-2 flex items-center gap-1">
        <h2 className="flex-1 text-[15px] font-semibold">
          {new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </h2>
        <button type="button" aria-label="Previous month" onClick={() => step(-1)} className={arrow}>
          <ChevronLeft size={16} />
        </button>
        <button type="button" aria-label="Next month" onClick={() => step(1)} className={arrow}>
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-caption text-orv-text2" aria-hidden>
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <span key={i} className="py-1">
            {d}
          </span>
        ))}
      </div>
      <div role="grid" aria-label="Days" className="grid grid-cols-7 gap-y-0.5">
        {grid.map((d) => {
          const sel = d === day;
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
                d.slice(0, 7) !== month && !sel && 'text-orv-text3',
              )}
            >
              {Number(d.slice(8))}
              {busy.has(d) && !sel ? (
                <span aria-hidden className="absolute bottom-1 size-1 rounded-full bg-orv-text3" />
              ) : null}
            </button>
          );
        })}
      </div>
    </>
  );
}
