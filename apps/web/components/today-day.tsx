'use client';

import type { Task } from '@orvyn/contracts';
import type { Instance } from '@orvyn/today-plan';
import { workingRangesOn } from '@orvyn/contracts';
import { AlarmClock, CheckCheck, ChevronDown, Inbox, Plus } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { type DragEvent, type ReactNode, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import {
  anytimeOrder,
  buildTimeline,
  spanWords,
  type TimelineRow,
} from '@/lib/day-timeline';
import { spring } from '@/lib/motion';
import { localDay, taskMoment, useToday } from '@/lib/today';
import { hm, joinLink } from '@/lib/work';
import { WorkingOn } from './clickup';
import {
  AllDayChips,
  JoinButton,
  LiveDot,
  type Meeting,
  MeetingProgress,
  meetingStatus,
  RowMenu,
  stateAt,
  time,
  useDayMeetings,
  useHideHolidays,
} from './schedule';
import { DRAG_TASK, type RowCtx, TaskRow } from './task-row';

type Ev = Meeting & { key: string };

const roundUp = (ms: number, min: number) => Math.ceil(ms / (min * 60_000)) * min * 60_000;

/**
 * The Day view (spec 0026 §3): overdue (today), one timeline of events and timed tasks with the now line and free
 * gaps, Anytime (drag a task onto the timeline to give it a time), Working on (today), Done.
 */
export function DayView({
  day,
  row,
  overdue,
  open,
  done,
  inboxCount,
  onOpenEvent,
  onFollowUp,
  onAddAt,
  onPlanInbox,
  onMoveAllToToday,
}: {
  day: string;
  row: RowCtx;
  overdue: Task[];
  /** open tasks planned for the day */
  open: Task[];
  done: Task[];
  inboxCount: number;
  onOpenEvent(i: Instance): void;
  onFollowUp(title: string): void;
  onAddAt(ms: number): void;
  onPlanInbox(): void;
  onMoveAllToToday(): void;
}) {
  const { settings, updateTask } = useToday();
  const { timed, allDay } = useDayMeetings(day);
  const { holiday, hide } = useHideHolidays();
  const now = row.now.getTime();
  const isToday = day === localDay(row.now);
  const anytime = open.filter((t) => taskMoment(t) === null).sort(anytimeOrder);
  const rows = useMemo(
    () =>
      buildTimeline<Ev>({
        day,
        events: timed.map((m) => ({ ...m, key: `${m.i.eventId}-${m.i.occurrence}` })),
        tasks: open.filter((t) => taskMoment(t) !== null),
        now,
        working: settings ? workingRangesOn(settings, day) : undefined,
        minGap: 30,
      }),
    [day, timed, open, now, settings],
  );
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const place = async (id: string, start: number) => {
    const t = open.find((x) => x.id === id) ?? overdue.find((x) => x.id === id);
    if (!t) return;
    await updateTask(t.id, {
      scheduledStart: new Date(roundUp(start, 5)).toISOString(),
      dueDate: null,
      durationMin: t.durationMin ?? 30,
    });
  };
  const dropOn = (key: string, start: number) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TASK)) return;
      e.preventDefault();
      setOver(key);
    },
    onDragLeave: () => setOver((o) => (o === key ? null : o)),
    onDrop: (e: DragEvent) => {
      const id = e.dataTransfer.getData(DRAG_TASK);
      setOver(null);
      setDragging(false);
      if (id) void place(id, start);
    },
  });

  const hasTimeline = rows.some((r) => r.kind === 'event' || r.kind === 'task');
  const nothing = !open.length && !timed.length && !allDay.length && !overdue.length;
  const allDone = !open.length && !overdue.length && done.length > 0 && !timed.some((m) => stateAt(m, now) !== 'ended');

  return (
    <div className="flex flex-col gap-4" onDragEnd={() => setDragging(false)}>
      {isToday && overdue.length ? (
        <OverdueBanner tasks={overdue} row={row} onMoveAll={onMoveAllToToday} />
      ) : null}

      {nothing ? (
        <EmptyDay isToday={isToday} inboxCount={inboxCount} onPlanInbox={onPlanInbox} />
      ) : allDone ? (
        <AllDone count={done.length} />
      ) : null}

      {allDay.length || hasTimeline || rows.some((r) => r.kind === 'gap') ? (
        <section aria-label="Timeline" className="card px-2 py-2 sm:px-3">
          {allDay.length ? (
            <div className="px-2 pb-1 pt-1.5">
              <AllDayChips allDay={allDay} holiday={holiday} onHide={() => void hide()} />
            </div>
          ) : null}
          <ol className="flex flex-col">
            {rows.map((r) => (
              <li key={r.key}>
                {r.kind === 'now' ? (
                  <NowLine at={r.at} {...(dragging ? dropOn('now', roundUp(now, 15)) : {})} over={over === 'now'} />
                ) : r.kind === 'gap' ? (
                  <GapRow gap={r} onAdd={() => onAddAt(r.start)} over={over === r.key} {...dropOn(r.key, r.start)} />
                ) : (
                  <div
                    {...dropOn(r.key, r.end)}
                    className={cn('rounded-orv-md', over === r.key && 'ring-2 ring-inset ring-orv-accent-fill')}
                  >
                    {r.kind === 'event' ? (
                      <EventRow
                        m={r.event}
                        now={now}
                        onOpen={() => onOpenEvent(r.event.i)}
                        onFollowUp={onFollowUp}
                      />
                    ) : (
                      <TaskRow task={r.task} row={row} day={day} timeCol />
                    )}
                  </div>
                )}
              </li>
            ))}
          </ol>
          {!hasTimeline && !allDay.length ? (
            <p className="px-2 pb-2 pt-1 text-callout text-orv-text2">
              No meetings or timed tasks. Drag something from Anytime onto a free slot to give it a time.
            </p>
          ) : null}
        </section>
      ) : null}

      {anytime.length ? (
        <Block
          title="Anytime"
          count={anytime.length}
          hint={anytime.length && hasTimeline ? 'Drag onto the timeline to give it a time' : undefined}
        >
          <ul
            className="flex flex-col"
            aria-label="Anytime"
            onDragStart={() => setDragging(true)}
          >
            <AnimatePresence initial={false}>
              {anytime.map((t) => (
                <motion.li
                  key={t.id}
                  layout
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={spring.smooth}
                >
                  <TaskRow task={t} row={row} day={day} draggable />
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </Block>
      ) : null}

      {isToday ? <WorkingOn /> : null}

      {done.length ? <DoneBlock tasks={done} row={row} day={day} isToday={isToday} /> : null}
    </div>
  );
}

function Block({
  title,
  count,
  hint,
  children,
}: {
  title: string;
  count?: number;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="card px-2 py-2 sm:px-3">
      <header className="flex items-baseline gap-2 px-2 pb-1 pt-2">
        <h2 className="text-[13px] font-semibold text-orv-text2">{title}</h2>
        {count ? <span className="tabular text-caption text-orv-text3">{count}</span> : null}
        {hint ? <span className="ml-auto text-caption text-orv-text3 max-md:hidden">{hint}</span> : null}
      </header>
      {children}
    </section>
  );
}

function OverdueBanner({ tasks, row, onMoveAll }: { tasks: Task[]; row: RowCtx; onMoveAll(): void }) {
  const [all, setAll] = useState(false);
  const shown = all ? tasks : tasks.slice(0, 3);
  return (
    <section aria-label="Overdue" className="rounded-orv-lg bg-orv-warning-soft px-2 py-2 sm:px-3">
      <header className="flex items-center gap-2 px-2 pb-1 pt-1">
        <AlarmClock size={15} className="text-orv-warning" aria-hidden />
        <h2 className="text-[13px] font-semibold text-orv-warning">Overdue</h2>
        <span className="tabular text-caption text-orv-warning">{tasks.length}</span>
        <Button size="sm" variant="ghost" className="ml-auto !h-8 text-orv-warning" onClick={onMoveAll}>
          Move all to today
        </Button>
      </header>
      <ul className="flex flex-col" aria-label="Overdue tasks">
        {shown.map((t) => (
          <li key={t.id}>
            <TaskRow task={t} row={row} tone="warning" />
          </li>
        ))}
      </ul>
      {tasks.length > 3 ? (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="mx-2 mb-1 mt-0.5 text-callout font-medium text-orv-warning hover:underline"
        >
          {all ? 'Show fewer' : `+ ${tasks.length - 3} more`}
        </button>
      ) : null}
    </section>
  );
}

function NowLine({
  at,
  over,
  ...drop
}: {
  at: number;
  over?: boolean;
  onDragOver?(e: DragEvent): void;
  onDragLeave?(): void;
  onDrop?(e: DragEvent): void;
}) {
  return (
    <div
      {...drop}
      role="separator"
      aria-label={`Now, ${time(at)}`}
      className={cn('flex h-6 items-center gap-2 px-2', over && 'rounded-orv-sm bg-orv-accent-soft')}
    >
      <span className="tabular w-16 shrink-0 whitespace-nowrap text-caption font-semibold text-orv-accent-ink">{time(at)}</span>
      <span aria-hidden className="-ml-1 size-2 shrink-0 rounded-full bg-orv-accent-fill" />
      <span aria-hidden className="h-[1.5px] flex-1 rounded-full bg-orv-accent-fill" />
    </div>
  );
}

function GapRow({
  gap,
  onAdd,
  over,
  ...drop
}: {
  gap: Extract<TimelineRow, { kind: 'gap' }>;
  onAdd(): void;
  over: boolean;
  onDragOver(e: DragEvent): void;
  onDragLeave(): void;
  onDrop(e: DragEvent): void;
}) {
  return (
    <div {...drop} className="flex items-center gap-3 px-2 py-1">
      <span className="tabular w-16 shrink-0 whitespace-nowrap text-caption text-orv-text3">{time(gap.start)}</span>
      <div
        className={cn(
          'flex h-9 flex-1 items-center gap-2 rounded-orv-sm border border-dashed pl-3 pr-1 transition-colors',
          over ? 'border-orv-accent-fill bg-orv-accent-soft' : 'border-orv-line-strong',
        )}
      >
        <span className="flex-1 text-callout text-orv-text2">
          {over ? `Drop to start at ${time(roundUp(gap.start, 5))}` : `Free · ${spanWords(gap.minutes)}`}
        </span>
        <button
          type="button"
          onClick={onAdd}
          aria-label={`Add something at ${time(gap.start)}`}
          className="grid size-7 place-items-center rounded-orv-xs text-orv-text2 transition-colors hover:bg-orv-fill hover:text-orv-text"
        >
          <Plus size={15} />
        </button>
      </div>
    </div>
  );
}

function EventRow({
  m,
  now,
  onOpen,
  onFollowUp,
}: {
  m: Meeting;
  now: number;
  onOpen(): void;
  onFollowUp(t: string): void;
}) {
  const st = stateAt(m, now);
  const join = m.event ? joinLink(m.event.location, m.event.notes) : joinLink(m.i.location ?? '', '');
  const status = meetingStatus(m, now);
  const live = st === 'soon' || st === 'now';
  const meta = status ?? [hm(Math.round((m.end - m.start) / 60_000)), m.event?.location || m.calendar].filter(Boolean).join(' · ');
  return (
    <div
      className={cn(
        'group flex min-h-12 items-center gap-3 rounded-orv-md px-2 py-1.5 transition-colors',
        live ? 'bg-orv-raised ring-1 ring-inset ring-orv-line' : 'hover:bg-orv-fill',
        st === 'ended' && 'opacity-55 hover:opacity-100',
      )}
    >
      <button type="button" data-row-open onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <span className="tabular w-16 shrink-0 whitespace-nowrap text-callout text-orv-text2">{time(m.start)}</span>
        <span className="flex w-5 shrink-0 justify-center" aria-hidden>
          <span className="h-8 w-1 rounded-full" style={{ background: m.colour }} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-1">
          <span className="truncate text-[14px] font-medium">{m.i.title}</span>
          <span
            className={cn(
              'flex items-center gap-1.5 truncate text-callout',
              live ? 'font-medium text-orv-accent-ink' : 'text-orv-text2',
            )}
          >
            {st === 'now' ? <LiveDot /> : null}
            <span className="tabular truncate">{meta}</span>
          </span>
          {st === 'now' ? <MeetingProgress m={m} now={now} /> : null}
        </span>
      </button>
      {join && st !== 'ended' ? <JoinButton href={join} strong={st !== 'upcoming'} /> : null}
      <div className="opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
        <RowMenu
          items={[
            { label: 'Make a follow-up task', run: () => onFollowUp(`Follow up: ${m.i.title}`) },
            { label: 'Open the event', run: onOpen },
          ]}
        />
      </div>
    </div>
  );
}

function DoneBlock({ tasks, row, day, isToday }: { tasks: Task[]; row: RowCtx; day: string; isToday: boolean }) {
  const [open, setOpen] = useState(false);
  const title = isToday ? 'Done today' : 'Done';
  return (
    <section aria-label={`${title} section`} className="card px-2 py-1.5 sm:px-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 rounded-orv-sm px-2 py-2 text-left"
      >
        <CheckCheck size={15} className="text-orv-success" aria-hidden />
        <h2 className="text-[13px] font-semibold text-orv-text2">{title}</h2>
        <span className="tabular text-caption text-orv-text3">{tasks.length}</span>
        <ChevronDown
          size={15}
          className={cn('ml-auto text-orv-text2 transition-transform', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      {open ? (
        <ul className="flex flex-col pb-1" aria-label={title}>
          {tasks.map((t) => (
            <li key={t.id}>
              <TaskRow task={t} row={row} day={day} />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function EmptyDay({
  isToday,
  inboxCount,
  onPlanInbox,
}: {
  isToday: boolean;
  inboxCount: number;
  onPlanInbox(): void;
}) {
  return (
    <div className="card flex flex-col items-start gap-3 px-6 py-7">
      <p className="text-heading">Nothing planned{isToday ? '' : ' for this day'}.</p>
      <p className="text-callout text-orv-text2">
        Add something above{inboxCount ? `, or plan from your Inbox (${inboxCount}).` : '.'}
      </p>
      {inboxCount ? (
        <Button size="sm" variant="secondary" onClick={onPlanInbox}>
          <Inbox size={15} aria-hidden /> Plan from Inbox
        </Button>
      ) : null}
    </div>
  );
}

function AllDone({ count }: { count: number }) {
  return (
    <div className="card flex items-center gap-4 px-6 py-6">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-orv-success-soft text-orv-success">
        <CheckCheck size={20} aria-hidden />
      </span>
      <div>
        <p className="text-heading">All done for today</p>
        <p className="tabular text-callout text-orv-text2">
          {count} {count === 1 ? 'thing' : 'things'} finished. Enjoy the rest of it.
        </p>
      </div>
    </div>
  );
}
