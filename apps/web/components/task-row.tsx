'use client';

import {
  closedLabel,
  REOPEN_FIELDS,
  SKIP_LABEL,
  skipFields,
  type SkipReason,
  type Task,
} from '@orvyn/contracts';
import { checklistProgress, describeRepeat } from '@orvyn/today-plan';
import { Check, FlagTriangleRight, ListChecks, Repeat, SkipForward, StickyNote } from 'lucide-react';
import { motion } from 'motion/react';
import { type ReactNode, useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { cn } from '@/lib/cn';
import { addDays } from '@/lib/day-timeline';
import { atTime, onDay, placeAt, SOMEDAY } from '@/lib/task-moves';
import { localDay, taskDay, taskMoment, useToday } from '@/lib/today';
import { dayWords, deadlineTone, hm } from '@/lib/work';
import { colourOf, PriorityFlag } from './task-views';
import { SkipButton } from './today/move-skip';

export interface RowCtx {
  now: Date;
  selecting: boolean;
  picked: string[];
  onOpen(t: Task): void;
  onHold(t: Task): void;
}

export const clockWords = (ms: number) =>
  new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

const OUTCOME_WORDS = (t: Task, now: Date) => {
  const day = taskDay(t) ?? t.deadline;
  return day && day < localDay(now) ? 'Done, a little late' : 'Done on time';
};

/**
 * Finishing, moving and skipping (spec 0033 §3–4). Each one is a tap with an Undo, in a toast, or handed back to a
 * `quiet` caller that shows its own.
 */
export function useTaskActions({ quiet }: { quiet?: boolean } = {}) {
  const { updateTask } = useToday();
  const toast = useToast();
  /** Undo puts back everything these touch; for a repeating task that also brings this occurrence back. */
  const change = async (t: Task, fields: Partial<Task>, said: string) => {
    const before: Partial<Task> = {
      dueDate: t.dueDate,
      dueAt: t.dueAt,
      scheduledStart: t.scheduledStart,
      moves: t.moves,
      completedAt: t.completedAt,
      skipped: t.skipped,
      skipReason: t.skipReason,
      ...(t.rrule ? { checklist: t.checklist } : {}),
      ...('durationMin' in fields ? { durationMin: t.durationMin } : {}),
    };
    const undo = () => void updateTask(t.id, before);
    await updateTask(t.id, fields);
    if (!quiet) toast({ title: said, body: t.title, action: { label: 'Undo', run: undo } });
    return undo;
  };
  const words = (day: string, now: Date) => {
    const w = dayWords(day, now);
    return `Moved to ${/^(Today|Tomorrow)$/.test(w) ? w.toLowerCase() : w}`;
  };
  const finish = (t: Task) => {
    const now = new Date();
    return change(
      t,
      { completedAt: now.toISOString(), skipped: false, skipReason: null },
      OUTCOME_WORDS(t, now),
    );
  };
  const reopen = (t: Task) => updateTask(t.id, REOPEN_FIELDS);
  const moveTo = (t: Task, day: string) => {
    const now = new Date();
    return change(t, onDay(t, day, now), words(day, now));
  };
  const moveAt = (t: Task, ms: number) => change(t, atTime(ms), `Moved to ${clockWords(ms)}`);
  return {
    finish,
    reopen,
    toggleDone: async (t: Task) => void (await (t.completedAt ? reopen(t) : finish(t))),
    moveTo,
    moveAt,
    tomorrow: (t: Task) => moveTo(t, addDays(localDay(new Date()), 1)),
    /** dropped on the calendar */
    place: (t: Task, ms: number) =>
      change(t, { ...placeAt(t, ms), durationMin: t.durationMin ?? 30 }, `Moved to ${clockWords(ms)}`),
    anyTime: (t: Task, day: string) =>
      change(t, { dueDate: day, dueAt: null, scheduledStart: null }, words(day, new Date())),
    someday: (t: Task) => change(t, SOMEDAY, 'Waiting in your Inbox'),
    skip: (t: Task, reason: SkipReason | null) =>
      change(t, skipFields(new Date(), reason), 'Skipped. It counts in Review.'),
  };
}

/** The 20 px square checkbox: line-strong border; done fills ink-grey with a check (spec 0026 §4). */
export function TaskCheck({
  task,
  onToggle,
  tone,
}: {
  task: Task;
  onToggle(): Promise<void> | void;
  /** overdue rows use the warning colour for the box */
  tone?: 'warning';
}) {
  const done = !!task.completedAt;
  const [settling, setSettling] = useState(false);
  const on = done || settling;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={`${done ? 'Mark not done' : 'Complete'} ${task.title}`}
      onClick={async (e) => {
        e.stopPropagation();
        if (!done) {
          setSettling(true);
          await new Promise((r) => setTimeout(r, 260));
        }
        await onToggle();
        setSettling(false);
      }}
      className="group/check -m-2 grid size-9 shrink-0 place-items-center"
    >
      <span
        className={cn(
          'grid size-5 place-items-center rounded-orv-xs border-[1.75px] transition-colors duration-150',
          on
            ? 'border-transparent bg-orv-text2 text-orv-surface'
            : task.status === 'doing'
              ? 'border-orv-accent-fill'
              : tone === 'warning'
                ? 'border-orv-warning'
                : 'border-orv-line-strong group-hover/check:border-orv-text3',
        )}
      >
        {on ? (
          <motion.span initial={{ scale: 0.4 }} animate={{ scale: 1 }} transition={{ duration: 0.16 }}>
            <Check size={13} strokeWidth={3.2} aria-hidden />
          </motion.span>
        ) : task.status === 'doing' ? (
          <span className="size-2 rounded-[2px] bg-orv-accent-fill" />
        ) : null}
      </span>
    </button>
  );
}

/** The words after the title, joined by commas; quiet facts follow with a gap. */
function Meta({ task, row, day, timeCol }: { task: Task; row: RowCtx; day?: string; timeCol?: boolean }) {
  const { projects } = useToday();
  const project = projects.find((p) => p.id === task.projectId);
  const moment = taskMoment(task);
  const tday = taskDay(task) ?? null;
  const today = localDay(row.now);
  const late = !!tday && tday < today;
  const dl = deadlineTone(task.deadline, row.now);
  const prog = checklistProgress(task);
  const when = [
    tday && tday !== (day ?? today) ? dayWords(tday, row.now) : null,
    moment && !timeCol ? clockWords(moment) : null,
  ].filter(Boolean);
  const main = [...when, task.durationMin ? hm(task.durationMin) : null, project?.name ?? null].filter(
    Boolean,
  );
  const quiet: ReactNode[] = [];
  if (task.status === 'doing') quiet.push(<span key="doing">Doing</span>);
  if (task.rrule)
    quiet.push(
      <span key="r" className="inline-flex items-center gap-1">
        <Repeat size={12} aria-label="Repeats" /> {describeRepeat(task.rrule)}
      </span>,
    );
  if (task.moves) quiet.push(<span key="mv">Moved {task.moves === 1 ? 'once' : `${task.moves} times`}</span>);
  if (task.deadline)
    quiet.push(
      <span
        key="dl"
        className={cn(
          'inline-flex items-center gap-1',
          dl === 'past' ? 'font-medium text-orv-danger' : dl === 'near' ? 'font-medium text-orv-warning' : '',
        )}
      >
        <FlagTriangleRight size={12} aria-hidden /> by {dayWords(task.deadline, row.now)}
      </span>,
    );
  if (prog.total)
    quiet.push(
      <span
        key="cl"
        className="inline-flex items-center gap-1"
        aria-label={`${prog.done} of ${prog.total} steps done`}
      >
        <ListChecks size={12} aria-hidden /> {prog.done}/{prog.total}
      </span>,
    );
  if (task.notes.trim()) quiet.push(<StickyNote key="n" size={12} aria-label="Has notes" />);
  for (const tag of task.tags.slice(0, 2)) quiet.push(<span key={`#${tag}`}>#{tag}</span>);
  if (!main.length && !quiet.length && !(timeCol && moment)) return null;
  return (
    <span className="tabular flex flex-wrap items-center gap-x-2 gap-y-0.5 text-callout text-orv-text2">
      {main.length || (timeCol && moment) ? (
        <span className={cn('inline-flex min-w-0 items-center gap-1.5', late && 'text-orv-warning')}>
          {project ? (
            <span
              aria-hidden
              className="size-[7px] shrink-0 rounded-full"
              style={{ background: colourOf(project) }}
            />
          ) : null}
          <span className="min-w-0 break-words">
            {timeCol && moment ? (
              // the time column is hidden on a phone
              <span className="sm:hidden">{[clockWords(moment), ''].join(main.length ? ', ' : '')}</span>
            ) : null}
            {main.join(', ')}
          </span>
        </span>
      ) : null}
      {quiet}
    </span>
  );
}

/**
 * One open task, the same in every list (spec 0033 §3): checkbox, title, facts, and what to do with it on the right:
 * Do today or Tomorrow, and Skip. `narrow` keeps only the Move or skip icon.
 */
export function TaskRow({
  task,
  row,
  day,
  timeCol,
  tone,
  narrow,
}: {
  task: Task;
  row: RowCtx;
  /** the day being shown; the row only names a day when it differs */
  day?: string;
  /** a time (or "Any time") column on the left */
  timeCol?: boolean;
  tone?: 'warning';
  narrow?: boolean;
}) {
  const { finish, moveTo, tomorrow } = useTaskActions();
  const selected = row.picked.includes(task.id);
  const moment = taskMoment(task);
  const today = localDay(row.now);
  const [press, setPress] = useState<ReturnType<typeof setTimeout> | null>(null);
  const cancelPress = () => {
    if (press) clearTimeout(press);
    setPress(null);
  };
  return (
    <div
      data-row-id={task.id}
      aria-selected={row.selecting ? selected : undefined}
      onPointerDown={(e) => {
        if (e.pointerType === 'touch') setPress(setTimeout(() => row.onHold(task), 500));
      }}
      onPointerUp={cancelPress}
      onPointerLeave={cancelPress}
      onPointerCancel={cancelPress}
      className={cn(
        'relative flex min-h-14 items-center gap-3.5 py-1.5 pl-[18px] pr-2.5 transition-colors',
        selected ? 'bg-orv-selected' : 'hover:bg-orv-raised',
      )}
    >
      {timeCol ? (
        <span className="tabular w-[74px] shrink-0 whitespace-nowrap text-[14px] font-medium max-sm:hidden">
          {moment ? clockWords(moment) : 'Any time'}
        </span>
      ) : null}
      {row.selecting ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={selected}
          aria-label={`Select ${task.title}`}
          onClick={() => row.onOpen(task)}
          className="-m-2 grid size-9 shrink-0 place-items-center"
        >
          <span
            className={cn(
              'grid size-5 place-items-center rounded-orv-xs border-[1.75px] transition-colors',
              selected
                ? 'border-transparent bg-orv-accent-fill text-orv-on-accent'
                : 'border-orv-line-strong',
            )}
          >
            {selected ? <Check size={13} strokeWidth={3.2} /> : null}
          </span>
        </button>
      ) : (
        <TaskCheck task={task} tone={tone} onToggle={async () => void (await finish(task))} />
      )}
      <button
        type="button"
        data-row-open
        className="flex min-w-0 flex-1 flex-col items-start gap-0.5 py-1 text-left outline-none focus-visible:rounded-orv-xs focus-visible:ring-2 focus-visible:ring-orv-accent-fill"
        onClick={() => row.onOpen(task)}
        onContextMenu={(e) => {
          e.preventDefault();
          row.onHold(task);
        }}
      >
        <span className="line-clamp-2 break-words text-[15px] font-medium leading-snug text-orv-text">
          {task.title}
        </span>
        <Meta task={task} row={row} day={day} timeCol={timeCol} />
      </button>
      {task.priority >= 1 ? <PriorityFlag p={task.priority} /> : null}
      {!row.selecting ? (
        <span className="flex shrink-0 items-center gap-1">
          {!narrow ? (
            <button
              type="button"
              onClick={() => void (tone === 'warning' ? moveTo(task, today) : tomorrow(task))}
              title={tone === 'warning' ? undefined : 'Tomorrow (T)'}
              className={cn(
                'h-9 rounded-orv-sm px-3 text-[13px] font-medium transition-colors hover:bg-orv-fill hover:text-orv-text max-sm:hidden',
                tone === 'warning' ? 'text-orv-text' : 'text-orv-text2',
              )}
            >
              {tone === 'warning' ? 'Do today' : 'Tomorrow'}
            </button>
          ) : null}
          <SkipButton task={task} icon={narrow} fold />
        </span>
      ) : null}
    </div>
  );
}

/** "On time", "Late", or "Skipped, no time" for a closed task. */
export function howEnded(t: Task): string {
  if (t.skipped) return t.skipReason ? `Skipped, ${SKIP_LABEL[t.skipReason].toLowerCase()}` : 'Skipped';
  const day = taskDay(t) ?? t.deadline;
  return day && t.completedAt && localDay(new Date(t.completedAt)) > day ? 'Late' : 'On time';
}

/** A task that is closed: how it ended, and Reopen. */
export function ClosedRow({ task, row }: { task: Task; row: RowCtx }) {
  const { reopen } = useTaskActions();
  const { settings } = useToday();
  const tz = settings?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const how = howEnded(task);
  const late = how === 'Late';
  return (
    <div
      data-row-id={task.id}
      className="flex min-h-[46px] items-center gap-3.5 py-1 pl-[18px] pr-2.5 transition-colors hover:bg-orv-raised"
    >
      {task.skipped ? (
        <SkipForward size={19} aria-hidden className="shrink-0 text-orv-skipped" />
      ) : (
        <Check
          size={19}
          aria-hidden
          className={cn('shrink-0', late ? 'text-orv-late' : 'text-orv-on-time')}
        />
      )}
      <button
        type="button"
        data-row-open
        onClick={() => row.onOpen(task)}
        title={closedLabel(task, row.now, tz, true)}
        className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 py-1.5 text-left"
      >
        <span className="min-w-0 max-w-full flex-[1_1_9rem] break-words text-[14px]">{task.title}</span>
        <span className="text-callout text-orv-text2">{how}</span>
      </button>
      <button
        type="button"
        aria-label={`Reopen ${task.title}`}
        onClick={() => void reopen(task)}
        className="h-9 shrink-0 rounded-orv-sm px-2.5 text-[13px] font-medium text-orv-text2 transition-colors hover:bg-orv-fill hover:text-orv-text"
      >
        Reopen
      </button>
    </div>
  );
}
