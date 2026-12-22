'use client';

import type { Project, Task } from '@orvyn/contracts';
import {
  allTags,
  describeQuery,
  EMPTY_QUERY,
  isEmptyQuery,
  type TaskQuery,
  type When,
} from '@orvyn/today-plan';
import { Bookmark, Search, SlidersHorizontal, X } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useMemo, useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { colourOf, toQuery } from '@/components/task-views';
import { cn } from '@/lib/cn';
import { useToday } from '@/lib/today';

/**
 * Finding tasks (spec 0033 §3): a search field that is always in the header (/ puts the cursor in it), a Filters
 * button inside it that opens chips for when, priority, project and tag (F), and a row under the header with the
 * saved filters and what is narrowing the list now, each one off with a tap.
 */

const WHEN: [When, string][] = [
  ['any', 'Any time'],
  ['overdue', 'Overdue'],
  ['today', 'Today'],
  ['week', 'Next 7 days'],
  ['later', 'Later'],
  ['none', 'No date'],
];
const PRIORITY_CHIP: Record<number, string> = {
  1: 'Low priority and up',
  2: 'Medium priority and up',
  3: 'High priority',
};
const PRIORITY: [number, string][] = [
  [0, 'Any'],
  [1, 'Low and up'],
  [2, 'Medium and up'],
  [3, 'High only'],
];

const filterCount = (q: TaskQuery) =>
  (q.projectId ? 1 : 0) + (q.tag ? 1 : 0) + (q.minPriority ? 1 : 0) + (q.when !== 'any' ? 1 : 0);

export function FindField({
  query,
  setQuery,
  tasks,
  projects,
  matches,
  inputRef,
  onFocus,
}: {
  query: TaskQuery;
  setQuery(q: TaskQuery): void;
  tasks: Task[];
  projects: Project[];
  /** open tasks the filters let through, shown in the panel */
  matches: number;
  inputRef: RefObject<HTMLInputElement | null>;
  onFocus?(): void;
}) {
  const [open, setOpen] = useState(false);
  const n = filterCount(query);
  return (
    <div className="relative max-md:min-w-0 max-md:flex-1 max-sm:basis-full">
      <div
        role="search"
        aria-label="Search and filter tasks"
        className="flex h-10 w-[240px] items-center gap-1.5 rounded-orv-md border border-orv-line-strong bg-orv-surface pl-3 pr-1 transition-[width,border-color] focus-within:w-[300px] focus-within:border-orv-accent-fill max-md:w-full max-md:focus-within:w-full"
      >
        <Search size={16} aria-hidden className="shrink-0 text-orv-text2" />
        <input
          ref={inputRef}
          aria-label="Search tasks"
          placeholder="Search tasks"
          value={query.text}
          onFocus={onFocus}
          onChange={(e) => setQuery({ ...query, text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            if (query.text) setQuery({ ...query, text: '' });
            else e.currentTarget.blur();
          }}
          className="peer min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-orv-text3"
        />
        {query.text ? (
          <button
            type="button"
            aria-label="Clear the search"
            onClick={() => {
              setQuery({ ...query, text: '' });
              inputRef.current?.focus();
            }}
            className="grid size-7 shrink-0 place-items-center rounded-orv-sm text-orv-text2 hover:bg-orv-fill hover:text-orv-text"
          >
            <X size={14} aria-hidden />
          </button>
        ) : (
          <span aria-hidden className="mr-1 peer-focus:hidden max-md:hidden">
            <kbd className="orv-kbd">/</kbd>
          </span>
        )}
        <span aria-hidden className="h-5 w-px shrink-0 bg-orv-line" />
        <button
          type="button"
          data-filters
          aria-label={n ? `Filters, ${n} on` : 'Filters'}
          aria-haspopup="dialog"
          aria-expanded={open}
          title="Filters (F)"
          onClick={() => setOpen((v) => !v)}
          className={cn(
            'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-orv-sm px-2 text-[13px] font-medium transition-colors hover:bg-orv-fill',
            n || open ? 'text-orv-accent-ink' : 'text-orv-text2 hover:text-orv-text',
          )}
        >
          <SlidersHorizontal size={15} aria-hidden />
          {n ? (
            <span className="tabular grid size-[18px] place-items-center rounded-full bg-orv-accent-fill text-[11px] font-semibold text-orv-on-accent">
              {n}
            </span>
          ) : null}
        </button>
      </div>
      {open ? (
        <FilterPanel
          query={query}
          setQuery={setQuery}
          tasks={tasks}
          projects={projects}
          matches={matches}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

function FilterPanel({
  query,
  setQuery,
  tasks,
  projects,
  matches,
  onClose,
}: {
  query: TaskQuery;
  setQuery(q: TaskQuery): void;
  tasks: Task[];
  projects: Project[];
  matches: number;
  onClose(): void;
}) {
  const tags = useMemo(() => allTags(tasks), [tasks]);
  const set = (p: Partial<TaskQuery>) => setQuery({ ...query, ...p });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  const live = projects.filter((p) => !p.archived);
  return (
    <>
      <button
        type="button"
        aria-hidden
        tabIndex={-1}
        className="fixed inset-0 z-20 cursor-default"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-label="Filters"
        className="absolute right-0 top-12 z-30 flex max-h-[min(560px,calc(100dvh-140px))] w-[min(380px,calc(100vw-24px))] flex-col rounded-[22px] border border-orv-line bg-orv-surface shadow-orv-big max-md:left-0 max-md:right-auto"
      >
        <div className="flex flex-col gap-4 overflow-y-auto p-4">
          <Chips<When>
            label="When"
            value={query.when}
            none="any"
            options={WHEN.map(([v, l]) => ({ value: v, label: l }))}
            onPick={(when) => set({ when })}
          />
          <Chips<number>
            label="Priority"
            value={query.minPriority}
            none={0}
            options={PRIORITY.map(([v, l]) => ({ value: v, label: l }))}
            onPick={(minPriority) => set({ minPriority })}
          />
          <Chips<string | null>
            label="Project"
            value={query.projectId}
            none={null}
            options={[
              { value: null, label: 'All projects' },
              { value: 'none', label: 'No project' },
              ...live.map((p) => ({
                value: p.id,
                label: p.name,
                dot: (
                  <span
                    aria-hidden
                    className="size-2 shrink-0 rounded-full"
                    style={{ background: colourOf(p) }}
                  />
                ),
              })),
            ]}
            onPick={(projectId) => set({ projectId })}
          />
          {tags.length ? (
            <Chips<string | null>
              label="Tag"
              value={query.tag}
              none={null}
              options={[
                { value: null, label: 'Any tag' },
                ...tags.map((t) => ({ value: t, label: `#${t}` })),
              ]}
              onPick={(tag) => set({ tag })}
            />
          ) : null}
        </div>
        <div className="flex items-center gap-2 border-t border-orv-line px-4 py-2.5">
          <span className="tabular flex-1 text-callout text-orv-text2">
            {matches} open {matches === 1 ? 'task' : 'tasks'}
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={!filterCount(query)}
            onClick={() => setQuery({ ...EMPTY_QUERY, text: query.text })}
          >
            Clear
          </Button>
          <Button size="sm" variant="primary" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </>
  );
}

/** One question as a row of chips; tapping the chosen one again goes back to "any". */
function Chips<T>({
  label,
  value,
  none,
  options,
  onPick,
}: {
  label: string;
  value: T;
  none: T;
  options: { value: T; label: string; dot?: ReactNode }[];
  onPick(v: T): void;
}) {
  return (
    <div>
      <h3 className="mb-2 text-caption font-semibold text-orv-text2">{label}</h3>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const on = o.value === value;
          return (
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onPick(on ? none : o.value)}
              className={cn(
                'inline-flex h-8 max-w-full items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors',
                on
                  ? 'border-transparent bg-orv-inverse text-orv-on-inverse'
                  : 'border-orv-line text-orv-text hover:bg-orv-fill',
              )}
            >
              {o.dot}
              <span className="truncate">{o.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Under the header, only when there is something to show: saved filters, one tap each, and every filter that is on
 * now as a chip that turns it off, with Save and Clear.
 */
export function FilterBar({
  query,
  setQuery,
  projects,
}: {
  query: TaskQuery;
  setQuery(q: TaskQuery): void;
  projects: Project[];
}) {
  const { filters, saveFilter, removeFilter } = useToday();
  const toast = useToast();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name;
  const filtering = !isEmptyQuery(query);
  if (!filtering && !filters.length) return null;
  const active = filters.find(
    (f) =>
      f.text === query.text &&
      f.projectId === query.projectId &&
      f.tag === query.tag &&
      f.minPriority === query.minPriority &&
      f.when === query.when,
  );
  const on: { label: string; off: Partial<TaskQuery> }[] = [];
  if (query.text.trim()) on.push({ label: `“${query.text.trim()}”`, off: { text: '' } });
  if (query.when !== 'any')
    on.push({ label: WHEN.find(([v]) => v === query.when)?.[1] ?? query.when, off: { when: 'any' } });
  if (query.minPriority)
    on.push({
      label: PRIORITY_CHIP[query.minPriority] ?? 'Priority',
      off: { minPriority: 0 },
    });
  if (query.projectId)
    on.push({
      label: query.projectId === 'none' ? 'No project' : (projectName(query.projectId) ?? 'A project'),
      off: { projectId: null },
    });
  if (query.tag) on.push({ label: `#${query.tag}`, off: { tag: null } });

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {filters.length ? (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Saved filters">
          <Bookmark size={15} aria-hidden className="mr-0.5 text-orv-text3" />
          {filters.map((f) => (
            <span
              key={f.id}
              className={cn(
                'inline-flex h-8 items-center rounded-full border text-[13px] font-medium transition-colors',
                active?.id === f.id
                  ? 'border-transparent bg-orv-inverse text-orv-on-inverse'
                  : 'border-orv-line bg-orv-surface hover:bg-orv-raised',
              )}
            >
              <button
                type="button"
                className="h-full pl-3 pr-1.5"
                aria-pressed={active?.id === f.id}
                title={describeQuery(f, projectName)}
                onClick={() => setQuery(active?.id === f.id ? EMPTY_QUERY : toQuery(f))}
              >
                {f.name}
              </button>
              <button
                type="button"
                aria-label={`Delete filter ${f.name}`}
                title="Delete this filter"
                className="grid h-full place-items-center pr-2.5 opacity-60 hover:text-orv-danger hover:opacity-100"
                onClick={() => void removeFilter(f.id)}
              >
                <X size={12} aria-hidden />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      {filters.length && on.length && !active ? (
        <span aria-hidden className="mx-1 h-5 w-px bg-orv-line" />
      ) : null}
      {!active
        ? on.map((c) => (
            <button
              key={c.label}
              type="button"
              aria-label={`Remove filter ${c.label}`}
              onClick={() => setQuery({ ...query, ...c.off })}
              className="inline-flex h-8 max-w-[220px] items-center gap-1.5 rounded-full bg-orv-accent-soft pl-3 pr-2 text-[13px] font-medium text-orv-accent-ink transition-opacity hover:opacity-80"
            >
              <span className="truncate">{c.label}</span>
              <X size={13} aria-hidden className="shrink-0" />
            </button>
          ))
        : null}
      {filtering && !active ? (
        naming ? (
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return;
              void saveFilter(null, { ...query, name: name.trim(), order: filters.length }).then(() => {
                toast({ title: 'Filter saved', body: name.trim(), tone: 'success' });
                setNaming(false);
                setName('');
              });
            }}
          >
            <Input
              aria-label="Filter name"
              autoFocus
              placeholder="Name this filter"
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setNaming(false)}
              className="h-8 w-48 text-[13px]"
            />
            <Button size="sm" type="submit" variant="primary" disabled={!name.trim()}>
              Save
            </Button>
            <Button size="sm" type="button" variant="ghost" onClick={() => setNaming(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setNaming(true)}>
            <Bookmark size={13} aria-hidden /> Save this filter
          </Button>
        )
      ) : null}
      {filtering ? (
        <Button size="sm" variant="ghost" onClick={() => setQuery(EMPTY_QUERY)}>
          Clear all
        </Button>
      ) : null}
    </div>
  );
}
