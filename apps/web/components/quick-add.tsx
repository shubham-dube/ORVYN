'use client';

import { looksUnread, type Parsed } from '@orvyn/today-parse';
import { ArrowUp, CalendarDays, CornerDownLeft, Inbox, Info, Maximize2, Plus, Sparkles } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Sheet, useToast } from '@/components/ui/bits';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { spring } from '@/lib/motion';
import { smartParse, taskFields } from '@/lib/smart-task';
import { localDay, useToday } from '@/lib/today';
import { dayWords } from '@/lib/work';
import { TaskChips } from './task-chips';
import type { NewTask } from './task-sheet';

/**
 * Quick add (spec 0012 A4/A5): type it the way you'd say it. What ORVYN understood shows as chips (× reads it
 * literally); no day written → the Inbox, shown as a faint chip with a day picker. ⤢ (or Shift+Enter) opens the
 * full form with everything carried over.
 */
const PLACEHOLDERS = [
  'Add a task…  “dentist fri 11 for 45m”',
  'Add a task…  “call mom tmr 6pm for 15m !!”',
  'Add a task…  “review PR fri 3-4pm @work”',
  'Add a task…  “pay rent every 1st !”',
];

export function QuickAdd({
  onExpand,
  defaultDay,
  seed,
}: {
  onExpand(t: NewTask): void;
  /** the day picked on Today: a task with no day written lands there (not in the Inbox) when it isn't today */
  defaultDay?: string;
  /** text to start from (a free gap's + gives "at 3pm"); the caret goes to the start so the title comes first */
  seed?: { text: string; n: number };
}) {
  const { addTask, addProject, projects, settings } = useToday();
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [focused, setFocused] = useState(false);
  const [day, setDay] = useState<string | null>(null);
  const [tips, setTips] = useState(false);
  const [literal, setLiteral] = useState<{ range: [number, number]; text: string }[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const [hint, setHint] = useState(0);
  useEffect(() => {
    if (title || focused) return;
    const t = setInterval(() => setHint((h) => (h + 1) % PLACEHOLDERS.length), 4500);
    return () => clearInterval(t);
  }, [title, focused]);
  useEffect(() => {
    if (!seed) return;
    setTitle(` ${seed.text}`);
    setTimeout(() => {
      input.current?.focus();
      input.current?.setSelectionRange(0, 0);
    }, 30);
  }, [seed]);
  const otherDay = defaultDay && defaultDay !== localDay(new Date()) ? defaultDay : null;
  const liveKey = JSON.stringify(
    literal.filter((l) => title.slice(l.range[0], l.range[1]) === l.text).map((l) => l.range),
  );
  const parsed = useMemo(
    () =>
      title.trim()
        ? smartParse(title, {
            timeZone: settings?.timeZone,
            projects,
            literal: JSON.parse(liveKey) as [number, number][],
          })
        : null,
    [title, settings?.timeZone, projects, liveKey],
  );
  const wroteDay = !!parsed?.spans.some((sp) => sp.kind === 'date' || sp.kind === 'repeat');
  // on another day, words without a date (even "at 3pm") mean that day
  const impliedDay = !day && otherDay && !wroteDay ? otherDay : null;
  const hasDay = !!(parsed?.dueAt || parsed?.dueDate || day || impliedDay);

  const fieldsOf = (p: Parsed): NewTask => {
    const f = taskFields(p);
    const wrote = p.spans.some((sp) => sp.kind === 'date' || sp.kind === 'repeat');
    const into = day ?? (otherDay && !wrote ? otherDay : null);
    if (into) {
      if (p.dueAt) {
        const t = new Date(p.dueAt).toTimeString().slice(0, 5);
        f.dueAt = new Date(`${into}T${t}`).toISOString();
        f.dueDate = null;
      } else {
        f.dueDate = into;
      }
    }
    return { ...f, _newProject: p.projectName };
  };

  const reset = () => {
    setTitle('');
    setLiteral([]);
    setDay(null);
  };

  const submit = async () => {
    if (!parsed) return;
    let read: Parsed = parsed;
    if (looksUnread(parsed) && navigator.onLine) {
      read = await api<Parsed>('/today/parse', {
        method: 'POST',
        body: { text: title, ai: true, literal: JSON.parse(liveKey) as [number, number][] },
      }).catch(() => parsed);
    }
    const { _newProject, ...f } = fieldsOf(read);
    if (_newProject) f.projectId = await addProject(_newProject);
    await addTask({ ...f, source: 'typed' });
    const when = f.dueAt ? localDay(new Date(f.dueAt)) : f.dueDate;
    toast({
      title: when ? `Added for ${dayWords(when).toLowerCase()}` : 'In your Inbox',
      body: f.title,
      tone: 'success',
    });
    reset();
    input.current?.focus();
  };

  const expand = () => {
    onExpand(parsed ? fieldsOf(parsed) : { title: title.trim() });
    reset();
  };

  return (
    <div
      className={cn(
        'field-ring flex flex-col rounded-orv-md shadow-orv-sm',
        focused && 'shadow-none',
      )}
    >
      <form
        className="flex h-12 items-center gap-1.5 pl-3.5 pr-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <span className={title ? 'text-orv-accent-ink' : 'text-orv-text2'} aria-hidden>
          {title.trim() ? <Sparkles size={18} /> : <Plus size={18} />}
        </span>
        <input
          ref={input}
          id="quick-add-input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.shiftKey) {
              e.preventDefault();
              expand();
            }
            if (e.key === 'Escape') {
              if (title) reset();
              else input.current?.blur();
            }
          }}
          placeholder={
            otherDay ? `Add to ${dayWords(otherDay)}…  “call the bank at 4pm”` : PLACEHOLDERS[hint]
          }
          aria-label="New task"
          maxLength={500}
          className="h-full min-w-0 flex-1 bg-transparent pl-1.5 text-[16px] outline-none placeholder:text-orv-text3 md:text-[15px]"
        />
        {!title ? (
          <button
            type="button"
            aria-label="How to write it"
            onClick={() => setTips(true)}
            className="grid size-[34px] place-items-center rounded-orv-sm text-orv-text2 transition-colors hover:bg-orv-fill hover:text-orv-text"
          >
            <Info size={17} />
          </button>
        ) : null}
        <button
          type="button"
          aria-label={title ? 'Open the full form (Shift+Enter)' : 'New task with all the details'}
          title="Full form (⇧Enter)"
          onClick={expand}
          className="grid size-[34px] place-items-center rounded-orv-sm text-orv-text2 transition-colors hover:bg-orv-fill hover:text-orv-text"
        >
          <Maximize2 size={16} />
        </button>
        <AnimatePresence>
          {title.trim() ? (
            <motion.button
              type="submit"
              aria-label="Add task"
              initial={{ scale: 0.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.6, opacity: 0 }}
              transition={spring.snappy}
              className="grid size-[34px] place-items-center rounded-orv-sm bg-orv-accent-fill text-orv-on-accent"
            >
              <ArrowUp size={17} />
            </motion.button>
          ) : null}
        </AnimatePresence>
      </form>
      {title.trim() ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-orv-line px-3.5 py-2">
          {parsed?.spans.length && parsed.title !== title.trim() ? (
            <span className="mr-1 text-callout font-medium">{parsed.title}</span>
          ) : null}
          <TaskChips
            parsed={parsed}
            projects={projects}
            onRemove={(range, text) => setLiteral((l) => [...l, { range, text }])}
          />
          {day || impliedDay ? (
            <span className="inline-flex h-7 items-center gap-1 rounded-orv-sm bg-orv-accent-soft pl-2 pr-1 text-caption font-semibold text-orv-accent-ink">
              <CalendarDays size={13} aria-hidden /> {dayWords((day ?? impliedDay)!)}
              {day ? (
                <button
                  type="button"
                  aria-label="Clear the day"
                  onClick={() => setDay(null)}
                  className="grid size-5 place-items-center rounded-orv-xs hover:bg-orv-fill"
                >
                  ×
                </button>
              ) : null}
            </span>
          ) : null}
          {!hasDay ? (
            <label className="relative inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-orv-sm border border-dashed border-orv-line-strong px-2 text-caption text-orv-text2 hover:border-orv-accent-fill hover:text-orv-text">
              <Inbox size={13} aria-hidden /> Inbox · pick a day
              <input
                type="date"
                aria-label="Pick a day"
                className="absolute inset-0 cursor-pointer opacity-0"
                onChange={(e) => setDay(e.target.value || null)}
              />
            </label>
          ) : null}
          <span className="ml-auto hidden text-caption text-orv-text3 md:inline">
            <kbd className="orv-kbd">Enter</kbd> add · <kbd className="orv-kbd">⇧Enter</kbd> details
          </span>
        </div>
      ) : focused ? (
        <p className="border-t border-orv-line px-3.5 py-2 text-caption text-orv-text3">
          when · time · for 30m · !! · @project · #tag · by fri · // notes
        </p>
      ) : null}
      <QuickAddTips
        open={tips}
        onClose={() => setTips(false)}
        onUse={(s) => {
          setTitle(s);
          setTips(false);
          setTimeout(() => input.current?.focus(), 50);
        }}
      />
    </div>
  );
}

const ROWS: [string, string][] = [
  ['When', 'today · tmr · fri · next mon · 22 nov · in 3 days · kal · parso'],
  ['Time', '3pm · 3 PM · 3:30pm · 15:00 · at 6 · shaam 6 baje'],
  ['Duration', 'for 45m · 1h · 1h30 · 1.5h — or a range: 3-4pm'],
  ['Priority', '! low · !! medium · !!! high · p1 · urgent'],
  ['Project', '@work (a new name offers to make it)'],
  ['Tags', '#design #frontend'],
  ['Deadline', 'by fri · due 30 nov · deadline mon'],
  ['Repeat', 'every day · weekdays · every mon · every 1st'],
  ['Notes', 'everything after //'],
];
const EXAMPLES = [
  'call mom tmr 6pm for 15m !! @home // ask about the trip',
  'review PR fri 3-4pm @work #frontend by mon',
  'pay rent every 1st !',
];

export function QuickAddTips({
  open,
  onClose,
  onUse,
}: {
  open: boolean;
  onClose(): void;
  onUse(s: string): void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Write it the way you say it"
      subtitle="No day written → it waits in your Inbox. Tap a chip’s × to read those words literally."
    >
      <div className="flex flex-col gap-4">
        <code className="rounded-orv-md border border-orv-line bg-orv-sunken p-3 font-mono text-[12.5px]">
          what when time [for 30m] [!!] [@project] [#tag] [by fri] [// notes]
        </code>
        <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-2 text-[14px]">
          {ROWS.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="font-semibold">{k}</dt>
              <dd className="text-orv-text2">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-col gap-1.5">
          {EXAMPLES.map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => onUse(e)}
              className="flex items-center gap-2 rounded-orv-md border border-orv-line bg-orv-raised px-3 py-2 text-left font-mono text-[12.5px] transition-colors hover:border-orv-accent-fill"
            >
              <span className="flex-1">{e}</span>
              <CornerDownLeft size={14} className="text-orv-text3" aria-hidden />
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  );
}
