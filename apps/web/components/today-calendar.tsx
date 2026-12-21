'use client';

import {
  type CalEvent,
  eventProblem,
  type Task,
  type TodaySettingsFields,
  workingRangesOn,
} from '@orvyn/contracts';
import { describeRepeat, expandEvents, type Instance, type Plan, planFromRecords } from '@orvyn/today-plan';
import { CalendarPlus, ChevronLeft, ChevronRight, GripVertical, Sparkles } from 'lucide-react';
import { type DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Glass, Label, Segmented, Sheet, Switch, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import {
  atLocal,
  type Block,
  durationLabel,
  freeRanges,
  HOUR_PX,
  hhmm,
  layout,
  minutesOf,
  monthGrid,
  repeatPresets,
  shiftDay,
  snapAt,
  taskBlocks,
  toMin as minutesFrom,
  weekOf,
} from '@/lib/calendar';
import { cn } from '@/lib/cn';
import { localDay, taskDay, useToday } from '@/lib/today';
import { useTaskActions } from './task-row';
import { colourOf as projectColour } from './task-views';

type View = 'day' | 'week' | 'month';
const DRAG_TASK = 'application/x-orvyn-task';
const DRAG_EVENT = 'application/x-orvyn-event';

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const labelColour = (colour?: string | null) => `var(--orv-label-${colour ?? 'sky'})`;
const timeLabel = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const dayTitle = (day: string, opts: Intl.DateTimeFormatOptions) =>
  atLocal(day, 0).toLocaleDateString(undefined, opts);

/** Instances overlapping a range of local days, with hidden calendars left out. */
function useInstances(fromDay: string, toDayExclusive: string): Instance[] {
  const { events, calendars } = useToday();
  return useMemo(() => {
    const hidden = new Set(calendars.filter((c) => !c.visible).map((c) => c.id));
    return expandEvents(events, atLocal(fromDay, 0), atLocal(toDayExclusive, 0), hidden);
  }, [events, calendars, fromDay, toDayExclusive]);
}

/** What an instance covers on one local day, in minutes from midnight (null when it doesn't touch it). */
function onDay(i: Instance, day: string): { start: number; end: number } | null {
  if (i.allDay) return null;
  const s = new Date(i.start!);
  const e = new Date(i.end!);
  const d0 = atLocal(day, 0).getTime();
  const d1 = atLocal(shiftDay(day, 1), 0).getTime();
  if (e.getTime() <= d0 || s.getTime() >= d1) return null;
  return {
    start: s.getTime() <= d0 ? 0 : minutesOf(s),
    end: e.getTime() >= d1 ? 24 * 60 : Math.max(minutesOf(e), minutesOf(s) + 15),
  };
}
const allDayOn = (i: Instance, day: string) => i.allDay && i.startDate! <= day && i.endDate! > day;

// ================================================================== the switcher

export function CalendarViews({
  onOpenTask,
  day,
  onDayChange: setDay,
}: {
  onOpenTask(t: Task): void;
  /** the day picked in Today's header; the calendar follows and moves it */
  day: string;
  onDayChange(d: string): void;
}) {
  const { settings } = useToday();
  const [view, setView] = useState<View>('week');
  useEffect(() => {
    if (window.innerWidth < 768) setView('day');
  }, []);
  const [editing, setEditing] = useState<EventDraft | null>(null);
  const today = localDay(new Date());
  const step = view === 'day' ? 1 : view === 'week' ? 7 : 0;
  const move = (dir: number) => {
    if (step) return setDay(shiftDay(day, dir * step));
    const [y, m] = day.split('-').map(Number) as [number, number];
    setDay(localDay(new Date(y, m - 1 + dir, 1)));
  };
  const title =
    view === 'month'
      ? dayTitle(day, { month: 'long', year: 'numeric' })
      : view === 'week'
        ? `Week of ${dayTitle(weekOf(day)[0]!, { day: 'numeric', month: 'short' })}`
        : dayTitle(day, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <section aria-label="Calendar" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label="Calendar view"
          value={view}
          onChange={(v) => setView(v as View)}
          options={[
            { value: 'day', label: 'Day' },
            { value: 'week', label: 'Week' },
            { value: 'month', label: 'Month' },
          ]}
        />
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" aria-label="Previous" onClick={() => move(-1)}>
            <ChevronLeft size={16} />
          </Button>
          <Button size="sm" variant={day === today ? 'secondary' : 'ghost'} onClick={() => setDay(today)}>
            Today
          </Button>
          <Button size="sm" variant="ghost" aria-label="Next" onClick={() => move(1)}>
            <ChevronRight size={16} />
          </Button>
        </div>
        <h2 className="text-heading" aria-live="polite">
          {title}
        </h2>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => setEditing(newDraft(day, 10 * 60, settings))}>
            <CalendarPlus size={14} /> Event
          </Button>
        </div>
      </div>

      {view !== 'month' ? (
        <TimeGrid
          days={view === 'day' ? [day] : weekOf(day)}
          day={day}
          onOpenTask={onOpenTask}
          onEdit={setEditing}
          onPickDay={(d) => {
            setDay(d);
            setView('day');
          }}
        />
      ) : (
        <MonthView
          day={day}
          onPickDay={(d) => {
            setDay(d);
            setView('day');
          }}
        />
      )}

      <EventSheet draft={editing} onClose={() => setEditing(null)} />
    </section>
  );
}

// ================================================================== the time grid (one day, or the week)

const tint = (colour: string) => ({
  background: `color-mix(in srgb, ${colour} 14%, var(--orv-surface))`,
  color: `color-mix(in srgb, ${colour} 70%, var(--orv-text))`,
});

/** The tray of tasks without a time beside a day or a week to drop them on (spec 0033 §3). */
function TimeGrid({
  days,
  day,
  onOpenTask,
  onEdit,
  onPickDay,
}: {
  /** one day, or Monday to Sunday */
  days: string[];
  /** the day picked: where "first free time" looks */
  day: string;
  onOpenTask(t: Task): void;
  onEdit(d: EventDraft): void;
  onPickDay(d: string): void;
}) {
  const { tasks, projects, events, calendars, settings, updateEvent } = useToday();
  const { place, anyTime } = useTaskActions();
  const week = days.length > 1;
  const instances = useInstances(days[0]!, shiftDay(days.at(-1)!, 1));
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  const [hover, setHover] = useState<{ day: string; min: number | null } | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const today = localDay(now);
  const calendarColour = (id: string | null) => labelColour(calendars.find((c) => c.id === id)?.colour);
  const taskColour = (t: Task | undefined) => projectColour(projects.find((p) => p.id === t?.projectId));

  const columns = useMemo(
    () =>
      days.map((d) => ({
        day: d,
        blocks: layout([
          ...instances.flatMap((i): Block[] => {
            const span = onDay(i, d);
            return span
              ? [
                  {
                    key: `e-${i.eventId}-${i.occurrence ?? ''}`,
                    kind: 'event',
                    id: i.eventId,
                    title: i.title,
                    ...span,
                  },
                ]
              : [];
          }),
          ...taskBlocks(tasks, d, true),
        ]),
        allDay: instances.filter((i) => allDayOn(i, d)),
        anyTime: tasks.filter((t) => !t.completedAt && taskDay(t) === d && !t.scheduledStart && !t.dueAt),
      })),
    [instances, tasks, days.join()],
  );
  const freeOn = (d: string) =>
    freeRanges(
      settings ? workingRangesOn(settings, d) : [],
      columns.find((c) => c.day === d)?.blocks.filter((b) => !b.done) ?? [],
      d === today ? Math.ceil(minutesOf(now) / 5) * 5 : d < today ? 24 * 60 : 0,
    );
  const open = tasks.filter((t) => !t.completedAt);
  const tray = [
    { name: 'Overdue', tasks: open.filter((t) => (taskDay(t) ?? today) < today), overdue: true },
    // in the week these sit under their own day
    { name: 'Any time', tasks: week ? [] : (columns[0]?.anyTime.filter((t) => taskDay(t)! >= today) ?? []) },
    { name: 'Inbox', tasks: open.filter((t) => taskDay(t) === null) },
  ].filter((g) => g.tasks.length);

  // open near now, or the start of the working day
  const first = days[0]!;
  useEffect(() => {
    const working = settings ? workingRangesOn(settings, first) : [];
    const from = days.includes(today)
      ? minutesOf(new Date()) - 120
      : working[0]
        ? minutesFrom(working[0].start) - 60
        : 8 * 60;
    scroller.current?.scrollTo({ top: Math.max(0, (from / 60) * HOUR_PX) });
  }, [first, week]);

  const minutesAt = (e: DragEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>) =>
    snapAt(e.clientY - e.currentTarget.getBoundingClientRect().top);
  const drop = async (e: DragEvent<HTMLDivElement>, d: string, min: number | null) => {
    e.preventDefault();
    setHover(null);
    const t = tasks.find((x) => x.id === e.dataTransfer.getData(DRAG_TASK));
    if (t) return void (await (min === null ? anyTime(t, d) : place(t, atLocal(d, min).getTime())));
    const ev = events.find((x) => x.id === e.dataTransfer.getData(DRAG_EVENT));
    if (min !== null && ev && !ev.rrule && ev.start && ev.end) {
      const start = atLocal(d, min).getTime();
      await updateEvent(ev.id, {
        start: new Date(start).toISOString(),
        end: new Date(start + Date.parse(ev.end) - Date.parse(ev.start)).toISOString(),
      });
    }
  };
  const cols = { gridTemplateColumns: `62px repeat(${days.length}, minmax(${week ? 104 : 0}px, 1fr))` };
  const hasTop = columns.some((c) => c.allDay.length || (week && c.anyTime.length));

  return (
    <div className="grid items-start gap-5 md:grid-cols-[268px_minmax(0,1fr)]">
      <section aria-label="To place" className="flex min-w-0 flex-col gap-2.5 max-md:order-2">
        <h2 className="px-1 text-[15px] font-semibold">
          {tray.length ? `Drag one onto the ${week ? 'week' : 'day'}` : 'Everything has a time'}
        </h2>
        {tray.map((g) => (
          <div key={g.name} className="flex flex-col gap-2.5">
            <h3 className="px-1 text-callout text-orv-text2">{g.name}</h3>
            <ul className="flex flex-col gap-2.5">
              {g.tasks.map((t) => {
                const len = t.durationMin ?? 30;
                const slot = freeOn(day).find((f) => f.end - f.start >= len);
                return (
                  <li
                    key={t.id}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData(DRAG_TASK, t.id)}
                    className={cn(
                      'group flex min-h-[42px] cursor-grab items-center gap-2.5 rounded-orv-md bg-orv-surface pl-3 pr-1 transition-shadow hover:shadow-orv active:cursor-grabbing',
                      g.overdue ? 'border-[1.5px] border-orv-warning-line' : 'border border-orv-line',
                    )}
                  >
                    <span
                      aria-hidden
                      className="size-[7px] shrink-0 rounded-full"
                      style={{ background: taskColour(t) }}
                    />
                    <button
                      type="button"
                      className="min-w-0 flex-1 break-words py-2 text-left text-[14px] font-medium leading-snug"
                      onClick={() => onOpenTask(t)}
                    >
                      {t.title}
                    </button>
                    <span className="relative grid size-8 shrink-0 place-items-center">
                      <GripVertical
                        size={15}
                        aria-hidden
                        className="text-orv-text3 group-focus-within:opacity-0 group-hover:opacity-0 [@media(hover:none)]:opacity-0"
                      />
                      <button
                        type="button"
                        disabled={!slot}
                        aria-label={`Place ${t.title}`}
                        title={
                          slot
                            ? `First free time: ${timeLabel(atLocal(day, slot.start))}`
                            : 'No free time left in your working hours that day'
                        }
                        onClick={() => slot && void place(t, atLocal(day, slot.start).getTime())}
                        className="absolute inset-0 grid place-items-center rounded-orv-sm text-orv-text2 opacity-0 hover:bg-orv-fill hover:text-orv-text focus:opacity-100 disabled:hover:bg-transparent group-hover:opacity-100 group-hover:disabled:opacity-40 [@media(hover:none)]:opacity-100 [@media(hover:none)]:disabled:opacity-40"
                      >
                        <CalendarPlus size={16} aria-hidden />
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>

      <div className="min-w-0 overflow-hidden rounded-[22px] border border-orv-line bg-orv-surface">
        <div ref={scroller} className="relative max-h-[max(420px,calc(100dvh-190px))] overflow-auto">
          <div className="sticky top-0 z-20 min-w-fit border-b border-orv-line bg-orv-surface">
            {week ? (
              <div className="grid" style={cols} role="list" aria-label="Week">
                <span />
                {days.map((d) => (
                  <button
                    key={d}
                    role="listitem"
                    type="button"
                    onClick={() => onPickDay(d)}
                    aria-label={`Open ${dayTitle(d, { weekday: 'long', day: 'numeric', month: 'long' })}`}
                    className="flex flex-col items-center gap-1 py-2.5 hover:bg-orv-raised"
                  >
                    <span className="text-callout text-orv-text2">{dayTitle(d, { weekday: 'short' })}</span>
                    <span
                      className={cn(
                        'tabular grid size-[34px] place-items-center rounded-orv-md text-[16px] font-semibold',
                        d === today && 'bg-orv-inverse text-orv-on-inverse',
                      )}
                    >
                      {Number(d.slice(8))}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            {hasTop ? (
              <div
                className={cn('grid', week && 'border-t border-orv-line')}
                style={cols}
                aria-label="All day"
              >
                <span className="py-2 pr-2.5 text-right text-caption text-orv-text2">All day</span>
                {columns.map((c) => (
                  <div
                    key={c.day}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setHover({ day: c.day, min: null });
                    }}
                    onDragLeave={() => setHover(null)}
                    onDrop={(e) => void drop(e, c.day, null)}
                    className={cn(
                      'flex min-w-0 gap-1 p-1',
                      week ? 'flex-col border-l border-orv-line' : 'flex-wrap',
                      hover?.day === c.day && hover.min === null && 'bg-orv-selected',
                    )}
                  >
                    {c.allDay.map((i) => (
                      <button
                        key={`${i.eventId}-${i.occurrence ?? ''}`}
                        type="button"
                        onClick={() => onEdit(draftFrom(events, i))}
                        className="min-h-6 max-w-full truncate rounded-orv-xs px-2 text-left text-caption"
                        style={tint(calendarColour(i.calendarId))}
                      >
                        {i.title}
                      </button>
                    ))}
                    {(week ? c.anyTime : []).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        draggable
                        onDragStart={(e) => e.dataTransfer.setData(DRAG_TASK, t.id)}
                        onClick={() => onOpenTask(t)}
                        className="min-h-6 max-w-full truncate rounded-orv-xs border border-orv-line px-2 text-left text-caption"
                      >
                        {t.title}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <div className="relative grid min-w-fit" style={{ ...cols, height: 24 * HOUR_PX }}>
            <div aria-hidden className="relative">
              {Array.from({ length: 23 }, (_, h) => (
                <span
                  key={h}
                  className="tabular absolute right-2.5 -translate-y-1/2 whitespace-nowrap text-caption text-orv-text2"
                  style={{ top: (h + 1) * HOUR_PX }}
                >
                  {timeLabel(atLocal(first, (h + 1) * 60)).replace(':00', '')}
                </span>
              ))}
            </div>
            {columns.map((c) => (
              <div key={c.day} className="relative border-l border-orv-line" data-day={c.day}>
                {Array.from({ length: 23 }, (_, h) => (
                  <div
                    key={h}
                    aria-hidden
                    className="absolute inset-x-0 border-t border-orv-line"
                    style={{ top: (h + 1) * HOUR_PX }}
                  />
                ))}
                {!week
                  ? freeOn(c.day).map((f) => (
                      <div
                        key={`free-${f.start}`}
                        data-testid="free-time"
                        className="absolute inset-x-1 rounded-orv-md border border-dashed border-orv-line-strong"
                        style={{
                          top: (f.start / 60) * HOUR_PX + 1,
                          height: ((f.end - f.start) / 60) * HOUR_PX - 2,
                        }}
                      >
                        {((f.end - f.start) / 60) * HOUR_PX >= 24 ? (
                          <span className="tabular absolute right-2.5 top-1 text-caption text-orv-text2">
                            Free, {durationLabel(f.end - f.start)}
                          </span>
                        ) : null}
                      </div>
                    ))
                  : null}

                {/* the drop surface: drag a task here to give it a time; double-click to add an event */}
                <div
                  role="presentation"
                  data-testid="river"
                  className="absolute inset-0"
                  onDragOver={(e) => {
                    e.preventDefault();
                    setHover({ day: c.day, min: minutesAt(e) });
                  }}
                  onDragLeave={() => setHover(null)}
                  onDrop={(e) => void drop(e, c.day, minutesAt(e))}
                  onDoubleClick={(e) => onEdit(newDraft(c.day, minutesAt(e), settings))}
                />
                {hover?.day === c.day && hover.min !== null ? (
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-x-1 z-10 rounded-orv-sm border-2 border-orv-accent-fill bg-orv-accent-soft"
                    style={{ top: (hover.min / 60) * HOUR_PX, height: HOUR_PX / 2 }}
                  >
                    <span className="tabular ml-2 text-caption font-semibold text-orv-accent-ink">
                      {timeLabel(atLocal(c.day, hover.min))}
                    </span>
                  </div>
                ) : null}

                {c.blocks.map((b) => {
                  const task = b.kind === 'task' ? tasks.find((t) => t.id === b.id) : undefined;
                  const ev =
                    b.kind === 'event'
                      ? instances.find((i) => `e-${i.eventId}-${i.occurrence ?? ''}` === b.key)
                      : undefined;
                  const width = 100 / (b.cols ?? 1);
                  const height = Math.max(20, ((b.end - b.start) / 60) * HOUR_PX - 2);
                  const lines = Math.max(1, Math.floor((height - 6) / 16));
                  const past = c.day < today || (c.day === today && b.end <= minutesOf(now));
                  return (
                    <button
                      key={b.key}
                      type="button"
                      draggable={b.kind === 'task' ? !b.done : !ev?.seriesId}
                      onDragStart={(e) =>
                        e.dataTransfer.setData(b.kind === 'task' ? DRAG_TASK : DRAG_EVENT, b.id)
                      }
                      onClick={() =>
                        task ? onOpenTask(task) : ev ? onEdit(draftFrom(events, ev)) : undefined
                      }
                      aria-label={`${b.title}, ${timeLabel(atLocal(c.day, b.start))} to ${timeLabel(atLocal(c.day, b.end))}${b.kind === 'task' ? ', task' : ''}${b.done ? ', done' : ''}`}
                      className={cn(
                        'absolute overflow-hidden rounded-[9px] px-2.5 py-[3px] text-left text-caption font-medium leading-4 transition-shadow hover:shadow-orv',
                        (b.done || past) && 'opacity-60',
                      )}
                      style={{
                        ...tint(
                          b.kind === 'event' ? calendarColour(ev?.calendarId ?? null) : taskColour(task),
                        ),
                        top: (b.start / 60) * HOUR_PX + 1,
                        height,
                        left: `calc(${(b.col ?? 0) * width}% + 3px)`,
                        width: `calc(${width}% - 6px)`,
                      }}
                    >
                      <span
                        className={cn('line-clamp-(--lines) break-words', b.done && 'line-through')}
                        style={{ '--lines': week ? lines : Math.max(1, lines - 1) } as React.CSSProperties}
                      >
                        {b.title}
                        {!week && lines === 1 ? `, ${timeLabel(atLocal(c.day, b.start))}` : ''}
                      </span>
                      {!week && lines > 1 ? (
                        <span className="tabular block font-normal">
                          {timeLabel(atLocal(c.day, b.start))} to {timeLabel(atLocal(c.day, b.end))}
                        </span>
                      ) : null}
                    </button>
                  );
                })}

                {c.day === today ? (
                  <div
                    aria-label={`Now, ${timeLabel(now)}`}
                    className="pointer-events-none absolute inset-x-0 z-10 flex -translate-y-1/2 items-center"
                    style={{ top: (minutesOf(now) / 60) * HOUR_PX }}
                  >
                    <span className="-ml-1 size-2 rounded-full bg-orv-danger" />
                    <span className="h-0.5 flex-1 bg-orv-danger" />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
        {!settings && !week ? (
          <p className="border-t border-orv-line px-4 py-2 text-callout text-orv-text2">
            Set your working hours in Today settings to see your free time here.
          </p>
        ) : null}
      </div>
    </div>
  );
}

// ================================================================== the month

function MonthView({ day, onPickDay }: { day: string; onPickDay(d: string): void }) {
  const { tasks, calendars } = useToday();
  const grid = monthGrid(day);
  const instances = useInstances(grid[0]!, shiftDay(grid[41]!, 1));
  const month = day.slice(0, 7);
  const today = localDay(new Date());
  const colourOf = (id: string | null) => calendars.find((c) => c.id === id)?.colour ?? 'sky';
  return (
    <Glass className="p-2">
      <div className="grid grid-cols-7 gap-1 pb-1 text-center text-label uppercase text-orv-text2">
        {grid.slice(0, 7).map((d) => (
          <span key={d}>{dayTitle(d, { weekday: 'short' })}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1" role="grid" aria-label="Month">
        {grid.map((d) => {
          const items = [
            ...instances
              .filter((i) => allDayOn(i, d) || onDay(i, d))
              .map((i) => ({
                key: `${i.eventId}${i.occurrence}`,
                title: i.title,
                colour: labelColour(colourOf(i.calendarId)),
              })),
            ...tasks
              .filter((t) => !t.completedAt && taskDay(t) === d)
              .map((t) => ({ key: t.id, title: t.title, colour: 'var(--orv-accent-fill)' })),
          ];
          return (
            <button
              key={d}
              role="gridcell"
              onClick={() => onPickDay(d)}
              aria-label={`${dayTitle(d, { weekday: 'long', day: 'numeric', month: 'long' })}${items.length ? `, ${items.length} items` : ''}`}
              className={cn(
                'flex min-h-20 flex-col gap-0.5 rounded-orv-sm p-1 text-left hover:bg-orv-fill',
                d.slice(0, 7) !== month && 'opacity-45',
              )}
            >
              <span
                className={cn(
                  'tabular flex size-6 items-center justify-center rounded-full text-caption font-semibold',
                  d === today && 'bg-orv-accent-fill text-orv-on-accent',
                )}
              >
                {Number(d.slice(8))}
              </span>
              {items.slice(0, 3).map((it) => (
                <span
                  key={it.key}
                  className="truncate rounded-[3px] px-1 text-[11px] leading-[16px]"
                  style={{ boxShadow: `inset 2px 0 0 ${it.colour}` }}
                >
                  {it.title}
                </span>
              ))}
              {items.length > 3 ? (
                <span className="tabular px-1 text-[11px] text-orv-text2">+{items.length - 3} more</span>
              ) : null}
            </button>
          );
        })}
      </div>
    </Glass>
  );
}

// ================================================================== plan my day

/** Runs `planDay` for a day (spec 0002 / 0026 §1): nothing changes until the plan is accepted. */
export function usePlanDay() {
  const { settings, events, calendars, tasks } = useToday();
  const toast = useToast();
  return (day: string): Plan | null => {
    if (!settings) {
      toast({
        title: 'Set your working hours first',
        body: 'Today settings → Working hours.',
        tone: 'danger',
      });
      return null;
    }
    return planFromRecords({
      date: day,
      now: new Date(),
      settings,
      events,
      hiddenCalendars: new Set(calendars.filter((c) => !c.visible).map((c) => c.id)),
      tasks,
    });
  };
}

export function PlanSheet({ plan, onClose }: { plan: Plan | null; onClose(): void }) {
  const { updateTask } = useToday();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const accept = async () => {
    if (!plan) return;
    setBusy(true);
    for (const p of plan.placed) {
      await updateTask(p.taskId, {
        scheduledStart: p.start,
        durationMin: Math.round((Date.parse(p.end) - Date.parse(p.start)) / 60_000),
      });
    }
    setBusy(false);
    toast({
      title: `Planned ${plan.placed.length} task${plan.placed.length === 1 ? '' : 's'}`,
      tone: 'success',
    });
    onClose();
  };
  return (
    <Sheet open={!!plan} onClose={onClose} title="Your plan">
      {plan ? (
        <div className="flex flex-col gap-3">
          {plan.hours.length ? (
            <p className="text-callout text-orv-text2">
              Inside your working hours ({plan.hours.map((h) => `${h.start}–${h.end}`).join(', ')}), around
              your events, with your gaps. Nothing changes until you accept.
            </p>
          ) : null}
          {plan.placed.length ? (
            <ol className="flex flex-col gap-2" aria-label="Placed">
              {plan.placed.map((p) => (
                <li
                  key={p.taskId}
                  className="flex gap-3 rounded-orv-md border border-orv-line bg-orv-raised p-3"
                >
                  <span className="tabular w-16 shrink-0 text-[13px] font-semibold text-orv-accent-ink">
                    {timeLabel(new Date(p.start))}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-medium">{p.title}</span>
                    <span className="block text-callout text-orv-text2">{p.reason}</span>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-callout text-orv-text2">Nothing to place for this day.</p>
          )}
          {plan.unplaced.length ? (
            <div aria-label="Didn’t fit">
              <Label>Didn’t fit</Label>
              <ul className="mt-1 flex flex-col gap-1">
                {plan.unplaced.map((u) => (
                  <li key={u.taskId} className="text-[13px]">
                    <span className="font-medium">{u.title}</span>
                    <span className="text-orv-text2"> — {u.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Not now
            </Button>
            <Button onClick={() => void accept()} disabled={!plan.placed.length} loading={busy}>
              <Sparkles size={14} /> Accept plan
            </Button>
          </div>
        </div>
      ) : null}
    </Sheet>
  );
}

// ================================================================== creating and editing events

export interface EventDraft {
  /** the stored row being edited (null = new) */
  id: string | null;
  /** when editing one occurrence of a series */
  seriesId: string | null;
  occurrence: string | null;
  isOverride: boolean;
  title: string;
  allDay: boolean;
  date: string;
  endDate: string;
  startTime: string;
  endTime: string;
  rrule: string;
  location: string;
  notes: string;
  calendarId: string | null;
  timeZone: string;
}

function newDraft(day: string, minutes: number, settings: TodaySettingsFields | null): EventDraft {
  return {
    id: null,
    seriesId: null,
    occurrence: null,
    isOverride: false,
    title: '',
    allDay: false,
    date: day,
    endDate: shiftDay(day, 1),
    startTime: hhmm(minutes),
    endTime: hhmm(Math.min(24 * 60 - 1, minutes + 60)),
    rrule: '',
    location: '',
    notes: '',
    calendarId: null,
    timeZone: settings?.timeZone ?? browserZone(),
  };
}

export function draftFrom(events: CalEvent[], i: Instance): EventDraft {
  const row = events.find((e) => e.id === i.eventId)!;
  const series = i.seriesId ? (events.find((e) => e.id === i.seriesId) ?? row) : row;
  const s = i.start ? new Date(i.start) : null;
  const e = i.end ? new Date(i.end) : null;
  return {
    id: row.id,
    seriesId: i.seriesId,
    occurrence: i.occurrence,
    isOverride: !!row.recurringEventId,
    title: row.title,
    allDay: row.allDay,
    date: i.allDay ? i.startDate! : localDay(s!),
    endDate: i.allDay ? i.endDate! : shiftDay(localDay(s!), 1),
    startTime: s ? hhmm(minutesOf(s)) : '09:00',
    endTime: e ? hhmm(minutesOf(e)) : '10:00',
    rrule: series.rrule ?? '',
    location: row.location,
    notes: row.notes,
    calendarId: row.calendarId,
    timeZone: row.timeZone,
  };
}

function fieldsOf(d: EventDraft): Partial<CalEvent> {
  const start = d.allDay ? null : atLocal(d.date, toMinutes(d.startTime));
  let end = d.allDay ? null : atLocal(d.date, toMinutes(d.endTime));
  if (start && end && end <= start) end = new Date(end.getTime() + 86_400_000); // ends after midnight
  return {
    title: d.title.trim(),
    allDay: d.allDay,
    start: start?.toISOString() ?? null,
    end: end?.toISOString() ?? null,
    startDate: d.allDay ? d.date : null,
    endDate: d.allDay ? (d.endDate > d.date ? d.endDate : shiftDay(d.date, 1)) : null,
    location: d.location,
    notes: d.notes,
    calendarId: d.calendarId,
    timeZone: d.timeZone,
  };
}
const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export function EventSheet({ draft, onClose }: { draft: EventDraft | null; onClose(): void }) {
  const { events, calendars, addEvent, updateEvent, removeEvent } = useToday();
  const toast = useToast();
  const [d, setD] = useState<EventDraft | null>(draft);
  const [scope, setScope] = useState<'one' | 'all'>('one');
  useEffect(() => {
    setD(draft);
    setScope('one');
  }, [draft]);
  const writable = calendars.filter((c) => c.writable);
  const inSeries = !!d?.seriesId;
  const problem = d ? (d.title.trim() ? eventProblem(fieldsOf(d)) : 'Give it a name') : null;

  const save = async () => {
    if (!d || problem) return;
    const f = fieldsOf(d);
    if (!d.id) {
      await addEvent({ ...(f as CalEvent), rrule: d.rrule || null });
    } else if (!inSeries) {
      await updateEvent(d.id, { ...f, rrule: d.rrule || null });
    } else if (scope === 'one') {
      // one occurrence: the change becomes (or updates) its own event pointing at the series
      if (d.isOverride) await updateEvent(d.id, f);
      else
        await addEvent({
          ...(f as CalEvent),
          rrule: null,
          recurringEventId: d.seriesId,
          originalStart: d.occurrence,
        });
    } else {
      // the whole series: move it by the same amount this occurrence moved
      const series = events.find((e) => e.id === d.seriesId)!;
      const patch: Partial<CalEvent> = {
        title: f.title,
        location: f.location,
        notes: f.notes,
        calendarId: f.calendarId,
        rrule: d.rrule || null,
      };
      if (!series.allDay && d.occurrence && series.start && series.end && f.start && f.end) {
        const delta = Date.parse(f.start) - Date.parse(d.occurrence);
        patch.start = new Date(Date.parse(series.start) + delta).toISOString();
        patch.end = new Date(
          Date.parse(series.start) + delta + (Date.parse(f.end) - Date.parse(f.start)),
        ).toISOString();
      }
      await updateEvent(series.id, patch);
    }
    toast({ title: d.id ? 'Event saved' : 'Event added', body: f.title, tone: 'success' });
    onClose();
  };

  const remove = async () => {
    if (!d?.id) return;
    if (inSeries && scope === 'one') {
      const series = events.find((e) => e.id === d.seriesId);
      if (series && d.occurrence)
        await updateEvent(series.id, { exdates: [...series.exdates, d.occurrence] });
      if (d.isOverride) await removeEvent(d.id);
    } else {
      const seriesId = d.seriesId ?? d.id;
      for (const e of events.filter((x) => x.recurringEventId === seriesId)) await removeEvent(e.id);
      await removeEvent(seriesId);
    }
    toast({ title: 'Event deleted', body: d.title });
    onClose();
  };

  const presets = d ? repeatPresets(d.date) : [];
  const custom = d && d.rrule && !presets.some((p) => p.value === d.rrule);

  return (
    <Sheet
      open={!!draft}
      onClose={onClose}
      title={draft?.id ? 'Event' : 'New event'}
      footer={
        d ? (
          <>
            {d.id ? (
              <Button type="button" variant="ghost" onClick={() => void remove()}>
                Delete
              </Button>
            ) : null}
            <Button type="submit" form="event-form" disabled={!!problem}>
              Save
            </Button>
          </>
        ) : undefined
      }
    >
      {d ? (
        <form
          id="event-form"
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field label="Title">
            {(id) => (
              <Input
                id={id}
                autoFocus
                value={d.title}
                maxLength={500}
                onChange={(e) => setD({ ...d, title: e.target.value })}
              />
            )}
          </Field>
          <div className="flex items-center justify-between">
            <span className="text-[14px]">All day</span>
            <Switch checked={d.allDay} onChange={(v) => setD({ ...d, allDay: v })} label="All day" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Date">
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  value={d.date}
                  onChange={(e) => setD({ ...d, date: e.target.value })}
                />
              )}
            </Field>
            {d.allDay ? (
              <Field label="Last day">
                {(id) => (
                  <Input
                    id={id}
                    type="date"
                    value={shiftDay(d.endDate, -1)}
                    min={d.date}
                    onChange={(e) => setD({ ...d, endDate: shiftDay(e.target.value, 1) })}
                  />
                )}
              </Field>
            ) : (
              <>
                <Field label="Starts">
                  {(id) => (
                    <Input
                      id={id}
                      type="time"
                      value={d.startTime}
                      onChange={(e) => {
                        const len = toMinutes(d.endTime) - toMinutes(d.startTime);
                        const s = toMinutes(e.target.value || '00:00');
                        setD({
                          ...d,
                          startTime: e.target.value,
                          endTime: hhmm(Math.min(24 * 60 - 1, s + Math.max(15, len))),
                        });
                      }}
                    />
                  )}
                </Field>
                <Field label="Ends">
                  {(id) => (
                    <Input
                      id={id}
                      type="time"
                      value={d.endTime}
                      onChange={(e) => setD({ ...d, endTime: e.target.value })}
                    />
                  )}
                </Field>
              </>
            )}
          </div>
          <Field label="Repeat">
            {(id) => (
              <select
                id={id}
                value={d.rrule}
                disabled={inSeries && scope === 'one'}
                onChange={(e) => setD({ ...d, rrule: e.target.value })}
                className="field-ring h-10 w-full rounded-orv-md px-3 text-[14px]"
              >
                {presets.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
                {custom ? <option value={d.rrule}>{describeRepeat(d.rrule)}</option> : null}
              </select>
            )}
          </Field>
          {writable.length ? (
            <Field label="Calendar">
              {(id) => (
                <select
                  id={id}
                  value={d.calendarId ?? ''}
                  onChange={(e) => setD({ ...d, calendarId: e.target.value || null })}
                  className="field-ring h-10 w-full rounded-orv-md px-3 text-[14px]"
                >
                  <option value="">ORVYN</option>
                  {writable.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          ) : null}
          <Field label="Where">
            {(id) => (
              <Input
                id={id}
                value={d.location}
                maxLength={500}
                onChange={(e) => setD({ ...d, location: e.target.value })}
              />
            )}
          </Field>
          <Field label="Notes">
            {(id) => (
              <textarea
                id={id}
                value={d.notes}
                rows={2}
                onChange={(e) => setD({ ...d, notes: e.target.value })}
                className="field-ring w-full rounded-orv-md px-3 py-2 text-[14px]"
              />
            )}
          </Field>
          {inSeries ? (
            <div className="flex items-center gap-2">
              <Badge>Repeats</Badge>
              <Segmented
                label="Change"
                value={scope}
                onChange={(v) => setScope(v as 'one' | 'all')}
                options={[
                  { value: 'one', label: 'Only this one' },
                  { value: 'all', label: 'All of them' },
                ]}
              />
            </div>
          ) : null}
          {problem && d.title.trim() ? <p className="text-callout text-orv-danger">{problem}</p> : null}
        </form>
      ) : null}
    </Sheet>
  );
}
