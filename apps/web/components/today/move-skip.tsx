'use client';

import { SKIP_LABEL, SKIP_REASONS, type Task } from '@orvyn/contracts';
import { Archive, ArrowRight, CalendarDays, CalendarSearch, Coffee, SkipForward, Sunset } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { time, useDayMeetings } from '@/components/schedule';
import { useTaskActions } from '@/components/task-row';
import { cn } from '@/lib/cn';
import { type Place, places, tonightSlot } from '@/lib/task-moves';
import { localDay, taskDay, taskMoment, useToday } from '@/lib/today';

const ICON: Record<Place['key'], ReactNode> = {
  tonight: <Sunset size={18} aria-hidden />,
  tomorrow: <ArrowRight size={18} aria-hidden />,
  weekend: <Coffee size={18} aria-hidden />,
  week: <CalendarDays size={18} aria-hidden />,
  pick: <CalendarSearch size={18} aria-hidden />,
  someday: <Archive size={18} aria-hidden />,
};

/** The first free half hour this evening, around today's meetings and timed tasks. */
export function useTonight(task: Task | null): number | null {
  const { tasks } = useToday();
  const now = new Date();
  const today = localDay(now);
  const { timed } = useDayMeetings(today);
  const busy = [
    ...timed,
    ...tasks.flatMap((t) => {
      const s = taskMoment(t);
      return s === null || t.completedAt || t.id === task?.id || taskDay(t) !== today
        ? []
        : [{ start: s, end: s + (t.durationMin ?? 30) * 60_000 }];
    }),
  ];
  return tonightSlot(now, busy, task?.durationMin ?? 30);
}

/** Move it, or skip it (spec 0033 §4): six places and five reasons, each one tap, each with an Undo. */
export function MoveOrSkip({ task, onDone }: { task: Task; onDone(): void }) {
  const { tasks } = useToday();
  const { moveTo, moveAt, someday, skip } = useTaskActions();
  const tonight = useTonight(task);
  const [picking, setPicking] = useState(false);
  const now = new Date();
  const planned = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of tasks) {
      const d = t.completedAt ? null : taskDay(t);
      if (d) m.set(d, (m.get(d) ?? 0) + 1);
    }
    return m;
  }, [tasks]);
  const say = (p: Place) => {
    if (p.key === 'tonight') return tonight ? `${time(tonight)} is free` : 'Evening is full';
    if (p.key === 'pick') return 'Calendar';
    if (p.key === 'someday') return 'To Inbox';
    const n = planned.get(p.day!) ?? 0;
    const date = new Date(`${p.day}T12:00`);
    if (p.key === 'week') return date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
    return n ? `${n} planned` : 'Nothing yet';
  };
  const go = (run: () => Promise<unknown>) => {
    onDone();
    void run();
  };
  return (
    <div className="flex flex-col gap-[18px]">
      {task.moves >= 2 ? (
        <p className="tabular rounded-orv-md bg-orv-skipped-soft px-3.5 py-2.5 text-callout text-orv-text">
          Moved {task.moves} times. It’s fine to let it go.
        </p>
      ) : null}
      <div>
        <p className="pb-2 text-[15px] font-semibold">
          Move it <span className="text-callout font-normal text-orv-text2">it stays on your list</span>
        </p>
        <div className="grid grid-cols-3 gap-2">
          {places(now, !!task.rrule).map((p) => (
            <button
              key={p.key}
              type="button"
              disabled={p.key === 'tonight' && !tonight}
              aria-expanded={p.key === 'pick' ? picking : undefined}
              onClick={() => {
                if (p.key === 'pick') return setPicking((v) => !v);
                go(() =>
                  p.key === 'tonight'
                    ? moveAt(task, tonight!)
                    : p.key === 'someday'
                      ? someday(task)
                      : moveTo(task, p.day!),
                );
              }}
              className="flex flex-col items-start gap-0.5 rounded-orv-md border border-orv-line bg-orv-raised px-3 pb-2.5 pt-3 text-left transition-colors hover:border-orv-line-strong disabled:opacity-50"
            >
              <span className="pb-1.5 text-orv-accent-fill">{ICON[p.key]}</span>
              <span className="text-[14px] font-medium leading-tight">{p.label}</span>
              <span className="tabular text-caption font-normal text-orv-text2">{say(p)}</span>
            </button>
          ))}
        </div>
        {picking ? (
          <div className="pt-2">
            <input
              type="date"
              aria-label="Day to move it to"
              autoFocus
              min={localDay(now)}
              className="field-ring h-10 w-full rounded-orv-md px-3 text-[14px] outline-none"
              onChange={(e) => {
                const day = e.target.value;
                // a year still being typed is not a choice yet
                if (/^2\d{3}-/.test(day) && day >= localDay(now)) go(() => moveTo(task, day));
              }}
            />
          </div>
        ) : null}
      </div>
      <div>
        <p className="pb-2 text-[15px] font-semibold">
          Skip it{' '}
          <span className="text-callout font-normal text-orv-text2">
            {task.rrule ? 'just this time, tap why' : 'closes it, tap why'}
          </span>
        </p>
        <div className="flex flex-wrap gap-2">
          {[...SKIP_REASONS, null].map((r) => (
            <button
              key={r ?? 'none'}
              type="button"
              onClick={() => go(() => skip(task, r))}
              className="h-10 rounded-orv-md border border-orv-skipped/40 bg-orv-surface px-3.5 text-[13px] font-medium text-orv-skipped-ink transition-colors hover:bg-orv-skipped-soft"
            >
              {r ? SKIP_LABEL[r] : 'No reason'}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const WIDTH = 372;

/** The button that opens Move or skip beside itself: a popover on a wide screen, a bottom sheet on a phone. */
export function SkipButton({
  task,
  icon,
  fold,
  className,
}: {
  task: Task;
  /** the icon alone, for narrow rows */
  icon?: boolean;
  /** the icon alone on a phone, with the word on wider screens */
  fold?: boolean;
  className?: string;
}) {
  const [at, setAt] = useState<{ x: number; top: number; bottom: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = () => {
    setAt(null);
    button.current?.focus({ preventScroll: true });
  };
  const show = () => {
    const r = button.current!.getBoundingClientRect();
    const x = Math.min(window.innerWidth - WIDTH - 12, Math.max(12, r.right - WIDTH));
    setAt({ x, top: r.top, bottom: r.bottom });
  };
  // under the button when the whole panel fits there, else over it, else as low as the window allows
  useLayoutEffect(() => {
    if (!at || !panel.current) return;
    const h = panel.current.offsetHeight;
    const floor = window.innerHeight - 12;
    const y =
      at.bottom + 6 + h <= floor
        ? at.bottom + 6
        : at.top - 6 - h >= 12
          ? at.top - 6 - h
          : Math.max(12, floor - h);
    panel.current.style.setProperty('--y', `${y}px`);
  }, [at]);
  useEffect(() => {
    if (!at) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    };
    const gone = () => setAt(null);
    panel.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', gone);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', gone);
    };
  }, [at]);
  return (
    <>
      <button
        ref={button}
        type="button"
        data-skip
        aria-haspopup="dialog"
        aria-expanded={!!at}
        aria-label={`Move or skip ${task.title}`}
        title="Move or skip (S)"
        onClick={show}
        className={cn(
          'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-orv-sm text-[13px] font-medium text-orv-text2 transition-colors hover:bg-orv-fill hover:text-orv-text',
          icon ? 'w-9' : fold ? 'px-3 max-sm:w-9 max-sm:px-0' : 'px-3',
          className,
        )}
      >
        <SkipForward size={icon ? 17 : 15} aria-hidden />
        {icon ? null : <span className={cn(fold && 'max-sm:hidden')}>Skip</span>}
      </button>
      {at
        ? createPortal(
            <div data-module="today" className="fixed inset-0 z-[65]">
              <button
                type="button"
                aria-hidden
                tabIndex={-1}
                onClick={close}
                className="absolute inset-0 cursor-default max-sm:bg-orv-scrim"
              />
              <div
                ref={panel}
                role="dialog"
                aria-modal="true"
                aria-label={`Move or skip ${task.title}`}
                className="absolute max-h-[calc(100dvh-1.5rem)] overflow-y-auto border border-orv-line bg-orv-surface p-[18px] shadow-orv-big max-sm:inset-x-0 max-sm:bottom-0 max-sm:rounded-t-orv-xl max-sm:pb-8 sm:w-[372px] sm:rounded-[22px] sm:left-(--x) sm:top-(--y)"
                style={{ '--x': `${at.x}px` } as React.CSSProperties}
              >
                <p className="pb-3.5 text-heading sm:hidden">{task.title}</p>
                <MoveOrSkip task={task} onDone={close} />
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
