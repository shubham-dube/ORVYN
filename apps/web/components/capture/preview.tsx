'use client';

import type { Candidate, CandidateKind, CaptureItem } from '@orvyn/capture';
import { formatMoney } from '@orvyn/contracts';
import { occurredAtFor } from '@orvyn/money';
import type { Parsed } from '@orvyn/today-parse';
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  CalendarRange,
  CheckSquare,
  Clock,
  CreditCard,
  Flag,
  FlagTriangleRight,
  Folder,
  Hash,
  Inbox,
  Link2,
  Repeat,
  Search,
  Sparkles,
  StickyNote,
  Sun,
  Timer,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { CatTile } from '@/components/money-bits';
import { becomes, KIND_LABEL, pickOf } from '@/lib/capture';
import type { Edits } from '@/lib/capture-make';
import { cn } from '@/lib/cn';
import { useMoneyMaybe } from '@/lib/money';
import { chipLabel } from '@/lib/smart-task';
import { localDay, useTodayMaybe } from '@/lib/today';
import { dayWords } from '@/lib/work';

export const KIND_ICON: Record<CandidateKind, LucideIcon> = {
  task: CheckSquare,
  expense: Wallet,
  income: Wallet,
  event: CalendarRange,
  note: StickyNote,
  link: Link2,
  ask: Sparkles,
  find: Search,
  go: ArrowRight,
};
/** The place colour of each kind (a small mark only). */
export const KIND_MODULE: Record<CandidateKind, string> = {
  task: 'today',
  expense: 'money',
  income: 'money',
  event: 'today',
  note: 'library',
  link: 'library',
  ask: 'assistant',
  find: 'core',
  go: 'core',
};

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const hostOf = (u: string) =>
  u
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .split(/[/?#]/)[0] ?? u;

/** The "Becomes" row (spec 0028 §B2): the router's pick selected, every other reading one click (or Tab) away. */
export function BecomesRow({
  item,
  picked,
  onPick,
}: {
  item: CaptureItem;
  picked: CandidateKind;
  onPick(k: CandidateKind): void;
}) {
  const kinds = becomes(item);
  if (!kinds.length) return null;
  return (
    <div role="radiogroup" aria-label="Becomes" className="flex flex-wrap items-center gap-1">
      <span className="mr-1.5 text-label uppercase text-orv-text3">Becomes</span>
      {kinds.map((c) => {
        const Icon = KIND_ICON[c.kind];
        const on = c.kind === picked;
        return (
          <button
            key={c.kind}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(c.kind)}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-orv-sm px-2.5 text-[13px] font-medium transition-colors duration-[120ms]',
              on
                ? 'bg-orv-inverse text-orv-on-inverse'
                : 'text-orv-text2 hover:bg-orv-fill hover:text-orv-text',
            )}
          >
            <Icon size={14} strokeWidth={on ? 2.2 : 1.9} aria-hidden />
            {KIND_LABEL[c.kind]}
          </button>
        );
      })}
      {kinds.length > 1 ? (
        <span className="ml-auto hidden text-caption text-orv-text3 md:inline">
          <kbd className="orv-kbd">Tab</kbd> to switch
        </span>
      ) : null}
    </div>
  );
}

function Chip({
  icon: Icon,
  children,
  tone = 'plain',
  title,
}: {
  icon?: LucideIcon;
  children: ReactNode;
  tone?: 'plain' | 'accent' | 'dashed';
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        'tabular inline-flex h-7 items-center gap-1.5 rounded-orv-sm px-2 text-caption font-semibold',
        tone === 'accent' && 'bg-orv-accent-soft text-orv-accent-ink',
        tone === 'plain' && 'border border-orv-line bg-orv-surface text-orv-text',
        tone === 'dashed' && 'border border-dashed border-orv-line-strong text-orv-text2',
      )}
    >
      {Icon ? <Icon size={13} aria-hidden /> : null}
      {children}
    </span>
  );
}

/** A chip that is a native select (category, account): one click to change it. */
function SelectChip({
  icon,
  label,
  value,
  options,
  onChange,
  aria,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange(v: string): void;
  aria: string;
}) {
  return (
    <label className="relative inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-orv-sm border border-orv-line bg-orv-surface px-2 text-caption font-semibold transition-colors hover:border-orv-line-strong">
      {icon}
      {label}
      <select
        aria-label={aria}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="absolute inset-0 cursor-pointer opacity-0"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

const SPAN_ICON: Partial<Record<string, LucideIcon>> = {
  repeat: Repeat,
  duration: Timer,
  priority: Flag,
  project: Folder,
  tag: Hash,
  deadline: FlagTriangleRight,
  notes: StickyNote,
};

function TaskChips({
  p,
  inbox,
  edits,
  onEdit,
}: {
  p: Parsed;
  inbox: boolean;
  edits: Edits;
  onEdit(e: Edits): void;
}) {
  const today = useTodayMaybe();
  const projects = today?.projects ?? [];
  const day = p.dueAt ? localDay(new Date(p.dueAt)) : p.dueDate;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {inbox ? (
        // undated → Inbox, with a one-tap Today (spec 0012 A5, 0028 §A)
        <span className="inline-flex h-7 overflow-hidden rounded-orv-sm border border-orv-line text-caption font-semibold">
          {(
            [
              [false, 'Inbox', Inbox],
              [true, 'Today', Sun],
            ] as const
          ).map(([v, label, Icon]) => (
            <button
              key={label}
              type="button"
              tabIndex={-1}
              aria-pressed={!!edits.today === v}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onEdit({ ...edits, today: v })}
              className={cn(
                'inline-flex items-center gap-1.5 px-2 transition-colors',
                !!edits.today === v
                  ? 'bg-orv-accent-soft text-orv-accent-ink'
                  : 'text-orv-text2 hover:bg-orv-fill',
              )}
            >
              <Icon size={13} aria-hidden /> {label}
            </button>
          ))}
        </span>
      ) : (
        <Chip icon={CalendarDays} tone="accent">
          {day ? dayWords(day) : 'Today'}
        </Chip>
      )}
      {p.dueAt ? (
        <Chip icon={Clock} tone="accent">
          {time(p.dueAt)}
        </Chip>
      ) : null}
      {p.spans
        .filter((s) => s.kind !== 'date' && s.kind !== 'time' && !(s.kind === 'priority' && !p.priority))
        .map((s) => (
          <Chip key={`${s.kind}-${s.start}`} icon={SPAN_ICON[s.kind]} tone="accent">
            {chipLabel(s, p, projects)}
          </Chip>
        ))}
    </div>
  );
}

/** Exactly what Add will make (spec 0028 §B3). */
export function PreviewCard({
  item: _item,
  pick,
  edits,
  onEdit,
}: {
  item: CaptureItem;
  pick: Candidate;
  edits: Edits;
  onEdit(e: Edits): void;
}) {
  const money = useMoneyMaybe();
  const Icon = KIND_ICON[pick.kind];
  const shell = (title: ReactNode, body: ReactNode, where: string, icon: ReactNode = null) => (
    <div className="card flex items-start gap-3 p-3.5" data-testid="capture-preview">
      {icon ?? (
        <span data-module={KIND_MODULE[pick.kind]} className="tile size-9 shrink-0 !rounded-[11px]">
          <Icon size={17} aria-hidden />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-baseline gap-2">
          <div className="min-w-0 flex-1 text-[15px] font-semibold leading-snug">{title}</div>
          <span className="shrink-0 text-caption text-orv-text3">{where}</span>
        </div>
        {body}
      </div>
    </div>
  );

  switch (pick.kind) {
    case 'task':
      return shell(
        <span className="break-words">{pick.task.title}</span>,
        <>
          <TaskChips p={pick.task} inbox={pick.inbox} edits={edits} onEdit={onEdit} />
          {pick.unread ? (
            <p className="text-caption text-orv-text3">
              ORVYN will read the rest of the words when you add it.
            </p>
          ) : null}
        </>,
        pick.inbox && !edits.today ? 'Inbox' : 'Today',
      );
    case 'event': {
      const day = localDay(new Date(pick.start));
      return shell(
        <span className="break-words">{pick.title}</span>,
        <div className="flex flex-wrap gap-1.5">
          <Chip icon={CalendarDays} tone="accent">
            {dayWords(day)}
          </Chip>
          <Chip icon={Clock} tone="accent">
            {time(pick.start)} – {time(pick.end)}
          </Chip>
          <Chip icon={Timer}>
            {pick.durationMin >= 60 && pick.durationMin % 60 === 0
              ? `${pick.durationMin / 60} h`
              : `${pick.durationMin} min`}
          </Chip>
        </div>,
        'Calendar',
      );
    }
    case 'expense':
    case 'income': {
      const s = pick.spend;
      const cats = money?.categories.filter((c) => !c.archived) ?? [];
      const accounts = money?.accounts.filter((a) => !a.archived) ?? [];
      const catId = edits.categoryId !== undefined ? edits.categoryId : pick.categoryId;
      const accId = edits.accountId !== undefined ? edits.accountId : pick.accountId;
      const cat = cats.find((c) => c.id === catId) ?? null;
      const acc = accounts.find((a) => a.id === accId);
      const when = occurredAtFor(s, new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);
      const sameDay = localDay(when) === localDay(new Date());
      return shell(
        <span className="flex items-baseline gap-2">
          <span
            className={cn(
              'tabular text-[22px] font-semibold tracking-tight',
              pick.kind === 'income' && 'text-orv-success',
            )}
          >
            {pick.kind === 'income' ? '+' : ''}
            {formatMoney(s.amountMinor)}
          </span>
          {s.merchant ? (
            <span className="truncate text-[15px] font-medium text-orv-text2">{s.merchant}</span>
          ) : null}
        </span>,
        <div className="flex flex-wrap items-center gap-1.5">
          {cats.length ? (
            <SelectChip
              aria="Category"
              icon={<CatTile c={cat} size="sm" />}
              label={cat?.name ?? 'No category'}
              value={catId ?? ''}
              options={[
                { value: '', label: 'No category' },
                ...cats.map((c) => ({ value: c.id, label: c.name })),
              ]}
              onChange={(v) => onEdit({ ...edits, categoryId: v || null })}
            />
          ) : null}
          {accounts.length ? (
            <SelectChip
              aria="Account"
              icon={<CreditCard size={13} className="text-orv-text2" aria-hidden />}
              label={acc ? `${acc.name}${acc.last4 ? ` ••${acc.last4}` : ''}` : 'No account'}
              value={accId ?? ''}
              options={[
                { value: '', label: 'No account' },
                ...accounts.map((a) => ({
                  value: a.id,
                  label: `${a.name}${a.last4 ? ` ••${a.last4}` : ''}`,
                })),
              ]}
              onChange={(v) => onEdit({ ...edits, accountId: v || null })}
            />
          ) : null}
          <Chip icon={CalendarDays}>
            {sameDay ? 'Today' : dayWords(localDay(when))}
            {s.time ? ` · ${time(when.toISOString())}` : ''}
          </Chip>
          {s.note ? (
            <Chip icon={StickyNote}>{s.note.length > 28 ? `${s.note.slice(0, 27)}…` : s.note}</Chip>
          ) : null}
        </div>,
        pick.kind === 'income' ? 'Money · in' : 'Money',
        <span className="mt-0.5">
          <CatTile c={cat} />
        </span>,
      );
    }
    case 'note':
      return shell(
        <span className="break-words">{pick.title}</span>,
        pick.text.trim() !== pick.title.trim() ? (
          <p className="line-clamp-3 whitespace-pre-wrap text-small text-orv-text2">{pick.text}</p>
        ) : (
          <div className="flex gap-1.5">
            <Chip icon={BookOpen}>Notes</Chip>
          </div>
        ),
        'Library',
      );
    case 'link':
      return shell(
        <span className="break-words">{pick.title || hostOf(pick.url)}</span>,
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip icon={Link2}>{hostOf(pick.url)}</Chip>
          <Chip icon={pick.suggested === 'task' ? CheckSquare : BookOpen} tone="accent">
            {pick.suggested === 'task' ? 'A task to read it' : 'Kept in Library'}
          </Chip>
        </div>,
        pick.suggested === 'task' ? 'Inbox' : 'Library',
      );
    case 'ask':
      return shell(
        <span className="break-words">{pick.question}</span>,
        <p className="text-caption text-orv-text3">
          Answered right here from your own things. Nothing changes until you confirm.
        </p>,
        'Assistant',
      );
    case 'find':
      return shell(
        <span>Find “{pick.query}”</span>,
        <p className="text-caption text-orv-text3">Vault, tasks, Library and payments — results below.</p>,
        'Search',
      );
    case 'go':
      return shell(<span>Open {pick.label}</span>, null, pick.path);
  }
}

/** A short line for a row in the list of several (spec 0028 §B3). */
export function rowLine(item: CaptureItem, c: Candidate): { title: string; detail: string } {
  switch (c.kind) {
    case 'task': {
      const day = c.task.dueAt ? localDay(new Date(c.task.dueAt)) : c.task.dueDate;
      return {
        title: c.task.title,
        detail: day ? `${dayWords(day)}${c.task.dueAt ? ` · ${time(c.task.dueAt)}` : ''}` : 'Inbox',
      };
    }
    case 'event':
      return { title: c.title, detail: `${time(c.start)}–${time(c.end)}` };
    case 'expense':
    case 'income':
      return {
        title: c.spend.merchant || c.spend.note || item.text,
        detail: formatMoney(c.spend.amountMinor),
      };
    case 'note':
      return { title: c.title, detail: 'Library' };
    case 'link':
      return { title: c.title || hostOf(c.url), detail: c.suggested === 'task' ? 'Inbox' : 'Library' };
    case 'ask':
      return { title: c.question, detail: 'Ask' };
    case 'find':
      return { title: c.query, detail: 'Find' };
    case 'go':
      return { title: c.label, detail: 'Open' };
  }
}

/** Several things at once: one row each, its kind switchable (click or Tab) and removable. */
export function ManyList({
  items,
  picked,
  active,
  onPick,
  onRemove,
  onActive,
}: {
  items: CaptureItem[];
  picked: Record<string, CandidateKind>;
  active: number;
  onPick(item: CaptureItem, k: CandidateKind): void;
  onRemove(item: CaptureItem): void;
  onActive(i: number): void;
}) {
  return (
    <ul
      aria-label={`${items.length} things to add`}
      className="card flex flex-col divide-y divide-orv-line overflow-hidden"
      data-testid="capture-many"
    >
      {items.map((item, i) => {
        const c = pickOf(item, picked[item.text])!;
        const Icon = KIND_ICON[c.kind];
        const line = rowLine(item, c);
        const kinds = becomes(item);
        return (
          <li
            key={`${item.text}-${i}`}
            onMouseEnter={() => onActive(i)}
            className={cn('flex h-12 items-center gap-2.5 pl-3 pr-1.5', i === active && 'bg-orv-selected')}
          >
            <span data-module={KIND_MODULE[c.kind]} className="tile size-7 shrink-0 !rounded-[9px]">
              <Icon size={14} aria-hidden />
            </span>
            <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{line.title}</span>
            <span className="tabular shrink-0 text-caption text-orv-text2">{line.detail}</span>
            <label className="relative inline-flex h-7 shrink-0 cursor-pointer items-center rounded-orv-sm border border-orv-line px-2 text-caption font-semibold text-orv-text2 hover:border-orv-line-strong hover:text-orv-text">
              {KIND_LABEL[c.kind]}
              <select
                aria-label={`What “${line.title}” becomes`}
                tabIndex={-1}
                value={c.kind}
                onChange={(e) => onPick(item, e.target.value as CandidateKind)}
                className="absolute inset-0 cursor-pointer opacity-0"
              >
                {kinds.map((k) => (
                  <option key={k.kind} value={k.kind}>
                    {KIND_LABEL[k.kind]}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              tabIndex={-1}
              aria-label={`Remove “${line.title}”`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onRemove(item)}
              className="grid size-7 shrink-0 place-items-center rounded-orv-sm text-orv-text3 hover:bg-orv-fill hover:text-orv-text"
            >
              <X size={14} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
