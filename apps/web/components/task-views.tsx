'use client';

import type { Project, SavedFilter, Task } from '@orvyn/contracts';
import { REOPEN_FIELDS, skipFields } from '@orvyn/contracts';
import { checklistProgress, type TaskQuery, type When } from '@orvyn/today-plan';
import { CalendarDays, Check, EllipsisVertical, Flag, Folder, SkipForward, Trash2, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { cn } from '@/lib/cn';
import { spring } from '@/lib/motion';
import { localDay, taskDay, taskMoment, useToday } from '@/lib/today';
import { onDay, SOMEDAY } from '@/lib/task-moves';
import { dayWords, hm } from '@/lib/work';
import { usePick } from './pick';
import { howEnded, useTaskActions } from './task-row';
import { SkipButton } from './today/move-skip';

export const colourOf = (p?: Project | null) => `var(--orv-label-${p?.colour ?? 'slate'})`;

export const toQuery = (f: SavedFilter): TaskQuery => ({
  text: f.text,
  projectId: f.projectId,
  tag: f.tag,
  minPriority: f.minPriority,
  when: f.when as When,
});

/** The floating bar while selecting (spec 0012 A7): Done · Skip · When · Project · Priority · Delete. */
export function SelectBar({
  picked,
  clear,
  projects,
}: {
  picked: Task[];
  clear(): void;
  projects: Project[];
}) {
  const { updateTask, removeTask } = useToday();
  const toast = useToast();
  const { ask, picker } = usePick();
  const none = !picked.length;
  const each = async (fn: (t: Task) => Promise<void>, said: string) => {
    const n = picked.length;
    for (const t of picked) await fn(t);
    toast({ title: `${said} ${n}`, tone: 'success' });
    clear();
  };
  const act = (icon: React.ReactNode, label: string, run: () => void, tone?: string) => (
    <button
      type="button"
      disabled={none}
      onClick={run}
      className="flex min-w-16 flex-col items-center gap-0.5 rounded-orv-md px-2 py-1.5 text-[12px] font-medium transition-colors hover:bg-[color-mix(in_srgb,var(--orv-on-inverse)_12%,transparent)] disabled:opacity-40"
      style={tone ? { color: tone } : undefined}
    >
      {icon}
      {label}
    </button>
  );
  const now = new Date();
  const plus = (n: number) => localDay(new Date(now.getTime() + n * 86_400_000));
  return (
    <motion.div
      initial={{ y: 40, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: 40, opacity: 0 }}
      transition={spring.smooth}
      role="toolbar"
      aria-label="Selected tasks"
      className="fixed inset-x-4 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-lg items-center justify-around rounded-orv-xl bg-orv-inverse p-1.5 text-orv-on-inverse shadow-orv-float md:bottom-6"
    >
      {act(
        <Check size={18} />,
        'Done',
        () =>
          void each(
            (t) =>
              t.completedAt
                ? Promise.resolve()
                : updateTask(t.id, {
                    completedAt: new Date().toISOString(),
                    skipped: false,
                    skipReason: null,
                  }),
            'Done:',
          ),
      )}
      {act(
        <SkipForward size={18} />,
        'Skip',
        () =>
          void each(
            (t) => (t.completedAt ? Promise.resolve() : updateTask(t.id, skipFields(new Date(), null))),
            'Skipped',
          ),
      )}
      {act(<CalendarDays size={18} />, 'When', async () => {
        const v = await ask<string>(`Move ${picked.length} to…`, [
          { value: plus(0), label: 'Today' },
          { value: plus(1), label: 'Tomorrow' },
          { value: plus(7), label: 'In a week' },
          { value: '', label: 'No day (Inbox)' },
        ]);
        if (v !== null) await each((t) => updateTask(t.id, v ? onDay(t, v, new Date()) : SOMEDAY), 'Moved');
      })}
      {act(<Folder size={18} />, 'Project', async () => {
        const v = await ask<string>('Move to project', [
          ...projects.map((p) => ({ value: p.id, label: p.name, colour: colourOf(p) })),
          { value: '', label: 'No project' },
        ]);
        if (v !== null) await each((t) => updateTask(t.id, { projectId: v || null }), 'Moved');
      })}
      {act(<Flag size={18} />, 'Priority', async () => {
        const v = await ask<number>('Priority', [
          { value: 3, label: 'High', colour: 'var(--orv-danger)' },
          { value: 2, label: 'Medium', colour: 'var(--orv-warning)' },
          { value: 1, label: 'Low', colour: 'var(--orv-text3)' },
          { value: 0, label: 'None' },
        ]);
        if (v !== null) await each((t) => updateTask(t.id, { priority: v }), 'Updated');
      })}
      {act(<Trash2 size={18} />, 'Delete', () => {
        if (confirm(`Delete ${picked.length} ${picked.length === 1 ? 'task' : 'tasks'}?`))
          void each((t) => removeTask(t.id), 'Deleted');
      })}
      {picker}
    </motion.div>
  );
}

const COLUMNS = [
  { key: 'todo', name: 'To do', empty: 'All clear.' },
  { key: 'doing', name: 'Doing', empty: 'Drop what you’re on here.' },
  { key: 'done', name: 'Done', empty: 'Nothing finished yet.' },
  { key: 'skipped', name: 'Skipped', empty: 'Nothing skipped.' },
] as const;
type Col = (typeof COLUMNS)[number]['key'];

const columnOf = (t: Task): Col => (t.completedAt ? (t.skipped ? 'skipped' : 'done') : (t.status ?? 'todo'));

/** The board (spec 0033 §3): To do, Doing, and what was closed that day: Done and Skipped. Drag a card to move it. */
export function Board({
  tasks,
  projects,
  onOpen,
  day,
}: {
  tasks: Task[];
  projects: Project[];
  onOpen(t: Task): void;
  /** the day picked on Today: Done and Skipped show what was closed that day */
  day?: string;
}) {
  const { updateTask } = useToday();
  const { finish, skip } = useTaskActions();
  const [over, setOver] = useState<Col | null>(null);
  const today = day ?? localDay(new Date());
  const col = (k: Col) =>
    tasks
      .filter((t) => columnOf(t) === k && (!t.completedAt || localDay(new Date(t.completedAt)) === today))
      .sort((a, b) =>
        a.completedAt
          ? b.completedAt!.localeCompare(a.completedAt)
          : (taskDay(a) ?? '9999').localeCompare(taskDay(b) ?? '9999') ||
            (taskMoment(a) ?? Infinity) - (taskMoment(b) ?? Infinity) ||
            b.priority - a.priority,
      );
  const move = async (t: Task, k: Col) => {
    if (columnOf(t) === k) return;
    if (k === 'done') await finish(t);
    else if (k === 'skipped') await skip(t, null);
    else await updateTask(t.id, { status: k, ...(t.completedAt ? REOPEN_FIELDS : {}) });
  };
  return (
    <div className="grid snap-x grid-cols-[repeat(4,minmax(min(14.5rem,80vw),1fr))] gap-4 overflow-x-auto pb-2">
      {COLUMNS.map((c) => {
        const items = col(c.key);
        return (
          <section
            key={c.key}
            aria-label={`${c.name}, ${items.length} tasks`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(c.key);
            }}
            onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(null)}
            onDrop={(e) => {
              setOver(null);
              const id = e.dataTransfer.getData('application/x-orvyn-card');
              const t = tasks.find((x) => x.id === id);
              if (t) void move(t, c.key);
            }}
            className={cn(
              'flex min-h-72 min-w-0 snap-start flex-col gap-2.5 rounded-[18px] transition-[background-color,box-shadow]',
              over === c.key && 'bg-orv-selected ring-2 ring-inset ring-orv-accent-fill',
            )}
          >
            <h2 className="flex items-center gap-2 px-1 text-[15px] font-semibold">
              {c.name} <span className="tabular text-callout font-normal text-orv-text2">{items.length}</span>
            </h2>
            {items.map((t) => (
              <BoardCard
                key={t.id}
                task={t}
                project={projects.find((p) => p.id === t.projectId)}
                onOpen={onOpen}
                onMove={(k) => void move(t, k)}
              />
            ))}
            {!items.length ? (
              <p className="rounded-[18px] border border-dashed border-orv-line-strong px-4 py-6 text-center text-callout text-orv-text2">
                {c.empty}
              </p>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

function BoardCard({
  task,
  project,
  onOpen,
  onMove,
}: {
  task: Task;
  project?: Project;
  onOpen(t: Task): void;
  onMove(k: Col): void;
}) {
  const { finish } = useTaskActions();
  const [menu, setMenu] = useState(false);
  const prog = checklistProgress(task);
  const day = taskDay(task);
  const today = localDay(new Date());
  const moment = taskMoment(task);
  const overdue = !task.completedAt && !!day && day < today;
  const clock = moment
    ? new Date(moment).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : null;
  const facts = task.completedAt
    ? [howEnded(task), project?.name]
    : [
        day && day !== today ? dayWords(day) : null,
        clock ?? (day === today ? 'Any time' : null),
        task.durationMin ? hm(task.durationMin) : null,
        project?.name,
        task.deadline ? `by ${dayWords(task.deadline)}` : null,
        prog.total ? `${prog.done}/${prog.total} steps` : null,
      ];
  const words = facts.filter(Boolean).join(', ');
  return (
    <div
      draggable
      data-row-id={task.id}
      onDragStart={(e) => e.dataTransfer.setData('application/x-orvyn-card', task.id)}
      className={cn(
        'group relative cursor-grab rounded-[18px] bg-orv-surface px-4 pb-2 pt-3.5 transition-shadow hover:shadow-orv active:cursor-grabbing',
        overdue ? 'border-[1.5px] border-orv-warning-line' : 'border border-orv-line',
        task.completedAt && 'pb-3.5',
      )}
    >
      <button
        type="button"
        data-row-open
        onClick={() => onOpen(task)}
        className="flex w-full flex-col items-start gap-1 text-left"
      >
        <span className="line-clamp-3 break-words pr-6 text-[15px] font-medium leading-snug">
          {task.title}
        </span>
        {words ? (
          <span
            className={cn(
              'tabular flex items-baseline gap-1.5 text-callout',
              overdue ? 'text-orv-warning' : 'text-orv-text2',
            )}
          >
            {project ? (
              <span
                aria-hidden
                className="size-[7px] shrink-0 -translate-y-px rounded-full"
                style={{ background: colourOf(project) }}
              />
            ) : null}
            {words}
            {task.priority >= 2 ? <PriorityFlag p={task.priority} /> : null}
          </span>
        ) : null}
      </button>
      {!task.completedAt ? (
        <div className="-ml-2.5 flex gap-1 pt-1.5">
          <button
            type="button"
            aria-label={`Complete ${task.title}`}
            onClick={() => void finish(task)}
            className="inline-flex h-9 items-center gap-1.5 rounded-orv-sm px-2.5 text-[13px] font-medium transition-colors hover:bg-orv-fill"
          >
            <Check size={15} aria-hidden /> Done
          </button>
          <SkipButton task={task} className="px-2.5" />
        </div>
      ) : null}
      <button
        type="button"
        aria-label={`Move ${task.title} to`}
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu((v) => !v)}
        className="absolute right-2 top-2.5 grid size-8 place-items-center rounded-orv-xs text-orv-text2 opacity-0 transition-opacity hover:bg-orv-fill focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
      >
        <EllipsisVertical size={15} />
      </button>
      {menu ? (
        <div
          role="menu"
          className="glass-float absolute right-1 top-10 z-20 flex w-44 flex-col p-1"
          onMouseLeave={() => setMenu(false)}
        >
          {COLUMNS.filter((c) => c.key !== columnOf(task)).map((c) => (
            <button
              key={c.key}
              role="menuitem"
              className="rounded-orv-sm px-3 py-2 text-left text-[13.5px] hover:bg-orv-fill"
              onClick={() => {
                setMenu(false);
                onMove(c.key);
              }}
            >
              Move to {c.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function PriorityFlag({ p }: { p: number }) {
  return (
    <Flag
      size={13}
      aria-label={['', 'Low priority', 'Medium priority', 'High priority'][p]}
      className={p === 3 ? 'text-orv-danger' : p === 2 ? 'text-orv-warning' : 'text-orv-text3'}
    />
  );
}

/** Tags as chips with an input: Enter, comma or space adds one. */
export function TagsInput({
  value,
  onChange,
  suggestions,
}: {
  value: string[];
  onChange(t: string[]): void;
  suggestions: string[];
}) {
  const [text, setText] = useState('');
  const add = (raw: string) => {
    const t = raw.trim().replace(/^#/, '').slice(0, 40);
    if (t && !value.some((x) => x.toLowerCase() === t.toLowerCase()) && value.length < 20)
      onChange([...value, t]);
    setText('');
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5 rounded-orv-md field-ring p-2">
        {value.map((t) => (
          <span
            key={t}
            className="inline-flex h-6 items-center gap-1 rounded-orv-xs bg-orv-fill px-2 text-caption"
          >
            #{t}
            <button
              type="button"
              aria-label={`Remove tag ${t}`}
              onClick={() => onChange(value.filter((x) => x !== t))}
            >
              <X size={11} />
            </button>
          </span>
        ))}
        <input
          aria-label="Add tag"
          value={text}
          placeholder={value.length ? '' : 'Add a tag'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add(text);
            } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => add(text)}
          className="min-w-24 flex-1 bg-transparent text-[14px] outline-none"
        />
      </div>
      {suggestions.filter((s) => !value.some((v) => v.toLowerCase() === s.toLowerCase())).length ? (
        <div className="flex flex-wrap gap-1">
          {suggestions
            .filter((s) => !value.some((v) => v.toLowerCase() === s.toLowerCase()))
            .slice(0, 6)
            .map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => add(s)}
                className="h-6 rounded-orv-xs border border-dashed border-orv-line-strong px-2 text-caption text-orv-text2 hover:bg-orv-fill"
              >
                +#{s}
              </button>
            ))}
        </div>
      ) : null}
    </div>
  );
}

/** A checklist inside a task, with progress. */
export function ChecklistEditor({
  value,
  onChange,
}: {
  value: Task['checklist'];
  onChange(v: Task['checklist']): void;
}) {
  const [text, setText] = useState('');
  const done = value.filter((c) => c.done).length;
  return (
    <div className="flex flex-col gap-2" aria-label="Checklist">
      {value.length ? (
        <div className="flex items-center gap-2">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-orv-fill">
            <div
              className="h-full rounded-full bg-orv-accent-fill transition-[width]"
              style={{ width: `${(done / value.length) * 100}%` }}
            />
          </div>
          <span className="text-[12px] tabular-nums text-orv-text2">
            {done}/{value.length}
          </span>
        </div>
      ) : null}
      {value.map((c, i) => (
        <div key={c.id} className="flex items-center gap-2">
          <input
            type="checkbox"
            aria-label={`Done: ${c.text}`}
            checked={c.done}
            onChange={() => onChange(value.map((x, j) => (j === i ? { ...x, done: !x.done } : x)))}
          />
          <input
            aria-label={`Step ${i + 1}`}
            value={c.text}
            maxLength={300}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
            className={cn(
              'flex-1 bg-transparent text-[14px] outline-none',
              c.done && 'text-orv-text2 line-through',
            )}
          />
          <button
            type="button"
            aria-label={`Remove step ${i + 1}`}
            onClick={() => onChange(value.filter((_, j) => j !== i))}
          >
            <X size={13} className="text-orv-text3" />
          </button>
        </div>
      ))}
      <input
        aria-label="Add a step"
        value={text}
        placeholder="Add a step"
        maxLength={300}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const t = text.trim();
            if (t && value.length < 100)
              onChange([...value, { id: crypto.randomUUID().slice(0, 8), text: t, done: false }]);
            setText('');
          }
        }}
        className="h-9 rounded-orv-md field-ring px-3 text-[14px] outline-none"
      />
    </div>
  );
}
