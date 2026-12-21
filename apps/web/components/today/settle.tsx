'use client';

import type { Task } from '@orvyn/contracts';
import { ArrowRight, Check, SkipForward, Sun, Sunset, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { time } from '@/components/schedule';
import { clockWords, useTaskActions } from '@/components/task-row';
import { colourOf } from '@/components/task-views';
import { cn } from '@/lib/cn';
import { addDays } from '@/lib/day-timeline';
import { spring } from '@/lib/motion';
import { localDay, taskDay, taskMoment, useToday } from '@/lib/today';
import { dayWords } from '@/lib/work';
import { useTonight } from './move-skip';

/** Overdue tasks one at a time, full screen (spec 0033 §4): did it, today, tomorrow, or skip. */
export function Settle({ overdue, onClose }: { overdue: Task[]; onClose(): void }) {
  const { projects } = useToday();
  const { finish, moveTo, moveAt, skip } = useTaskActions({ quiet: true });
  const [undo, setUndo] = useState<(() => void) | null>(null);
  const card = overdue[0] ?? null;
  const tonight = useTonight(card);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.focus();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const project = projects.find((p) => p.id === card?.projectId);
  const moment = card ? taskMoment(card) : null;
  const day = card ? (taskDay(card) ?? card.deadline) : null;
  const today = localDay(new Date());
  // the card is paper on ink; in a dark theme it stays dark
  const dark = /dusk|night/.test(document.documentElement.dataset.phase ?? '');
  const act = async (run: (t: Task) => Promise<() => void>) => {
    if (!card) return;
    const back = await run(card);
    setUndo(() => back);
  };
  const big = (label: string, icon: ReactNode, run: (t: Task) => Promise<() => void>, colour: string) => (
    <button
      type="button"
      onClick={() => void act(run)}
      className="group flex flex-1 flex-col items-center gap-2.5 text-[14px] font-medium"
    >
      <span
        className="grid size-[68px] place-items-center rounded-[26px] text-orv-on-inverse transition-transform group-hover:scale-105 group-active:scale-95"
        style={{ background: colour }}
      >
        {icon}
      </span>
      {label}
    </button>
  );
  return createPortal(
    <div
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Settle overdue tasks"
      data-phase="night"
      data-module="today"
      className="fixed inset-0 z-[70] flex justify-center overflow-y-auto bg-orv-surface/90 backdrop-blur-2xl p-6 text-orv-text outline-none"
    >
      <div className="my-auto flex w-full max-w-[480px] flex-col">
        <div className="flex h-11 items-center gap-2">
          <p className="tabular flex-1 text-[15px] font-medium" aria-live="polite">
            {overdue.length ? `${overdue.length} ${overdue.length === 1 ? 'task' : 'tasks'} to settle` : ''}
          </p>
          {undo ? (
            <button
              type="button"
              onClick={() => {
                undo();
                setUndo(null);
              }}
              className="h-11 rounded-orv-md px-3.5 text-[14px] font-semibold text-orv-skipped hover:bg-orv-fill"
            >
              Undo
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="grid size-11 place-items-center rounded-orv-md hover:bg-orv-fill"
          >
            <X size={22} />
          </button>
        </div>
        {card && day ? (
          <>
            <div className="relative mt-10">
              {overdue.length > 2 ? (
                <span
                  aria-hidden
                  className="absolute inset-x-11 -top-[26px] h-20 rounded-orv-xl bg-orv-line-strong"
                />
              ) : null}
              {overdue.length > 1 ? (
                <span
                  aria-hidden
                  className="absolute inset-x-[22px] -top-[13px] h-20 rounded-orv-xl bg-orv-text3"
                />
              ) : null}
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.div
                  key={card.id}
                  data-phase={dark ? 'night' : 'day'}
                  initial={{ y: -14, scale: 0.96 }}
                  animate={{ y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 40 }}
                  transition={spring.smooth}
                  className={cn(
                    'relative rounded-[30px] p-[30px] text-orv-text',
                    dark ? 'border border-orv-line-strong bg-orv-raised' : 'bg-orv-surface',
                  )}
                >
                  {project ? (
                    <p className="flex items-center gap-2 text-orv-text2">
                      <span
                        aria-hidden
                        className="size-2.5 rounded-full"
                        style={{ background: colourOf(project) }}
                      />
                      {project.name}
                    </p>
                  ) : null}
                  <h2 className="mb-2.5 mt-3 line-clamp-4 text-balance break-words text-[clamp(1.6rem,6vw,2.4rem)] font-semibold leading-[1.1] tracking-[-0.04em]">
                    {card.title}
                  </h2>
                  <p className="tabular text-[16px] font-medium text-orv-warning">
                    Was due {dayWords(day).replace(/^Yesterday/, 'yesterday')}
                    {moment ? `, ${clockWords(moment)}` : ''}
                  </p>
                  {card.moves ? (
                    <p className="tabular pt-1 text-orv-text2">
                      Moved {card.moves === 1 ? 'once' : `${card.moves} times`} already
                    </p>
                  ) : null}
                  {tonight ? (
                    <button
                      type="button"
                      onClick={() => void act((t) => moveAt(t, tonight))}
                      className="mt-6 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-orv-skipped-soft px-4 text-[15px] font-semibold text-orv-skipped-ink hover:brightness-95"
                    >
                      <Sunset size={18} aria-hidden /> You’re free tonight at {time(tonight)}, do it then
                    </button>
                  ) : null}
                </motion.div>
              </AnimatePresence>
            </div>
            <div className="flex pt-8">
              {big('I did it', <Check size={27} aria-hidden />, finish, 'var(--orv-on-time)')}
              {big('Do today', <Sun size={27} aria-hidden />, (t) => moveTo(t, today), 'var(--orv-inverse)')}
              {big(
                'Tomorrow',
                <ArrowRight size={27} aria-hidden />,
                (t) => moveTo(t, addDays(today, 1)),
                'var(--orv-text2)',
              )}
              {big('Skip', <SkipForward size={27} aria-hidden />, (t) => skip(t, null), 'var(--orv-skipped)')}
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-3 py-24 text-center">
            <span className="grid size-[88px] place-items-center rounded-[34px] bg-orv-on-time text-orv-on-inverse">
              <Check size={42} aria-hidden />
            </span>
            <h2 className="pt-3 text-[28px] font-semibold tracking-[-0.03em]">Nothing hanging over you</h2>
            <button
              type="button"
              onClick={onClose}
              className="mt-3 h-12 rounded-[15px] bg-orv-inverse px-6 font-semibold text-orv-on-inverse"
            >
              Back to today
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
