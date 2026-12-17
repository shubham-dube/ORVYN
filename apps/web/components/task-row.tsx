'use client';

import { doneLabel, type Task } from '@orvyn/contracts';
import { checklistProgress } from '@orvyn/today-plan';
import { Check, ChevronsRight, FlagTriangleRight, ListChecks, Repeat, StickyNote, Timer } from 'lucide-react';
import { motion } from 'motion/react';
import { type DragEvent, useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { cn } from '@/lib/cn';
import { addDays } from '@/lib/day-timeline';
import { localDay, taskDay, taskMoment, useToday } from '@/lib/today';
import { dayWords, deadlineTone, hm } from '@/lib/work';
import { RowMenu } from './schedule';
import { colourOf, PriorityFlag } from './task-views';

export const DRAG_TASK = 'application/x-orvyn-task';

export interface RowCtx {
  now: Date;
  selecting: boolean;
  picked: string[];
  onOpen(t: Task): void;
  onHold(t: Task): void;
}

export const clockWords = (ms: number) =>
  new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** Done / not done, and "tomorrow" with an Undo (spec 0026 §4). */
export function useTaskActions() {
  const { updateTask } = useToday();
  const toast = useToast();
  const toggleDone = (t: Task) =>
    updateTask(t.id, { completedAt: t.completedAt ? null : new Date().toISOString() });
  const tomorrow = async (t: Task) => {
    const before = { dueDate: t.dueDate, dueAt: t.dueAt, scheduledStart: t.scheduledStart };
    const next = addDays(localDay(new Date()), 1);
    // a timed task keeps its time of day
    const at = t.dueAt ? new Date(t.dueAt) : null;
    const dueAt = at
      ? new Date(`${next}T${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`).toISOString()
      : null;
    await updateTask(t.id, { dueDate: dueAt ? null : next, dueAt, scheduledStart: null });
    toast({
      title: 'Moved to tomorrow',
      body: t.title,
      action: { label: 'Undo', run: () => void updateTask(t.id, before) },
    });
  };
  return { toggleDone, tomorrow };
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

/**
 * One task, the same in every view (spec 0026 §4): checkbox, title, a meta line joined by " · ", the priority flag on
 * the right; hover shows Tomorrow and ⋯. With `timeCol` it gets the timeline's 52 px time column.
 */
export function TaskRow({
  task,
  row,
  day,
  timeCol,
  tone,
  draggable,
}: {
  task: Task;
  row: RowCtx;
  /** the day being shown; the row only names a day when it differs */
  day?: string;
  /** the timeline: a time (or blank) column on the left */
  timeCol?: boolean;
  tone?: 'warning';
  /** Anytime rows can be dragged onto the timeline */
  draggable?: boolean;
}) {
  const { projects, settings, removeTask } = useToday();
  const { toggleDone, tomorrow } = useTaskActions();
  const tz = settings?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const done = !!task.completedAt;
  const selected = row.picked.includes(task.id);
  const project = projects.find((p) => p.id === task.projectId);
  const moment = taskMoment(task);
  const tday = taskDay(task);
  const shown = day ?? localDay(row.now);
  const dl = deadlineTone(task.deadline, row.now);
  const prog = checklistProgress(task);
  const past = !done && moment !== null && moment + (task.durationMin ?? 0) * 60_000 < row.now.getTime();
  const [press, setPress] = useState<ReturnType<typeof setTimeout> | null>(null);
  const cancelPress = () => {
    if (press) clearTimeout(press);
    setPress(null);
  };
  const meta: React.ReactNode[] = [];
  if (done) meta.push(<span key="done">{doneLabel(task.completedAt!, row.now, tz)}</span>);
  if (!done && task.status === 'doing')
    meta.push(
      <span key="doing" className="font-medium text-orv-accent-ink">
        Doing
      </span>,
    );
  if (!done && moment && !timeCol)
    meta.push(
      <span key="when" className={cn('tabular', moment < row.now.getTime() && 'text-orv-danger')}>
        {tday && tday !== shown ? `${dayWords(tday, row.now)}, ` : ''}
        {clockWords(moment)}
      </span>,
    );
  else if (!done && !moment && tday && tday !== shown)
    meta.push(
      <span key="day" className={cn(tday < localDay(row.now) && 'font-medium text-orv-warning')}>
        {dayWords(tday, row.now)}
      </span>,
    );
  if (task.durationMin)
    meta.push(
      <span key="dur" className="tabular inline-flex items-center gap-1">
        <Timer size={12} aria-hidden /> {hm(task.durationMin)}
      </span>,
    );
  if (task.deadline && !done)
    meta.push(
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
  if (project)
    meta.push(
      <span key="p" className="inline-flex items-center gap-1.5">
        <span aria-hidden className="size-[7px] rounded-full" style={{ background: colourOf(project) }} />
        {project.name}
      </span>,
    );
  if (prog.total)
    meta.push(
      <span
        key="cl"
        className="tabular inline-flex items-center gap-1"
        aria-label={`${prog.done} of ${prog.total} steps done`}
      >
        <ListChecks size={12} aria-hidden /> {prog.done}/{prog.total}
      </span>,
    );
  if (task.rrule) meta.push(<Repeat key="r" size={12} aria-label="Repeats" />);
  if (task.notes.trim()) meta.push(<StickyNote key="n" size={12} aria-label="Has notes" />);
  for (const tag of task.tags.slice(0, 2))
    meta.push(
      <span key={`#${tag}`} className="text-orv-text3">
        #{tag}
      </span>,
    );

  return (
    <div
      data-row-id={task.id}
      aria-selected={row.selecting ? selected : undefined}
      draggable={draggable && !row.selecting}
      onDragStart={
        draggable
          ? (e: DragEvent) => {
              e.dataTransfer.setData(DRAG_TASK, task.id);
              e.dataTransfer.effectAllowed = 'move';
            }
          : undefined
      }
      onPointerDown={(e) => {
        if (e.pointerType === 'touch') setPress(setTimeout(() => row.onHold(task), 500));
      }}
      onPointerUp={cancelPress}
      onPointerLeave={cancelPress}
      onPointerCancel={cancelPress}
      className={cn(
        'group relative flex min-h-11 items-center gap-3 rounded-orv-md px-2 py-1.5 transition-colors',
        selected ? 'bg-orv-selected ring-1 ring-inset ring-orv-accent-fill' : 'hover:bg-orv-fill',
        draggable && 'cursor-grab active:cursor-grabbing',
        (past || done) && !selected && 'opacity-55 hover:opacity-100',
      )}
    >
      {timeCol ? (
        <span className="tabular w-16 shrink-0 whitespace-nowrap text-callout text-orv-text2">
          {moment ? clockWords(moment) : ''}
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
              selected ? 'border-transparent bg-orv-accent-fill text-orv-on-accent' : 'border-orv-line-strong',
            )}
          >
            {selected ? <Check size={13} strokeWidth={3.2} /> : null}
          </span>
        </button>
      ) : (
        <TaskCheck task={task} tone={tone} onToggle={() => toggleDone(task)} />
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
        <span
          className={cn(
            'line-clamp-2 text-[14px] leading-snug',
            done ? 'text-orv-text2 line-through' : 'font-medium text-orv-text',
          )}
        >
          {task.title}
        </span>
        {meta.length ? (
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-callout text-orv-text2">
            {meta.flatMap((m, i) =>
              i
                ? [
                    <span key={`s${i}`} aria-hidden className="text-orv-text3">
                      ·
                    </span>,
                    m,
                  ]
                : [m],
            )}
          </span>
        ) : null}
      </button>
      {!row.selecting && !done ? (
        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 max-md:hidden">
          <button
            type="button"
            aria-label="Move to tomorrow"
            title="Tomorrow (T)"
            onClick={() => void tomorrow(task)}
            className="grid size-8 place-items-center rounded-orv-sm text-orv-text2 transition-colors hover:bg-orv-fill hover:text-orv-text"
          >
            <ChevronsRight size={16} />
          </button>
          <RowMenu
            label="More"
            items={[
              { label: 'Open', run: () => row.onOpen(task) },
              { label: 'Select', run: () => row.onHold(task) },
              {
                label: 'Delete',
                danger: true,
                run: () => {
                  if (confirm(`Delete “${task.title}”?`)) void removeTask(task.id);
                },
              },
            ]}
          />
        </div>
      ) : null}
      {task.priority >= 1 && !done ? <PriorityFlag p={task.priority} /> : null}
    </div>
  );
}
