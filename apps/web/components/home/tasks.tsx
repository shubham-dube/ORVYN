'use client';

import { type DashTask, type HomeDash, REOPEN_FIELDS } from '@orvyn/contracts';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useTaskActions } from '@/components/task-row';
import { useToast } from '@/components/ui/bits';
import { useToday } from '@/lib/today';
import { Ic } from './icons';
import { hhmm } from './words';

/** Ticks made here and not yet in the server's answer: the ring and the list move at once. */
export function useTicks(t: HomeDash['tasks'], reload: () => Promise<unknown>) {
  const { tasks, updateTask } = useToday();
  const { finish, reopen } = useTaskActions({ quiet: true });
  const toast = useToast();
  const [set, setSet] = useState<Record<string, boolean>>({});
  // an answer that says the same as the tick takes over from it
  useEffect(() => {
    setSet((s) => {
      const keep = Object.entries(s).filter(([id, on]) => t?.rows.some((r) => r.id === id && r.done !== on));
      return keep.length === Object.keys(s).length ? s : Object.fromEntries(keep);
    });
  }, [t]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const toggle = async (r: DashTask, done: boolean) => {
    setSet((s) => ({ ...s, [r.id]: !done }));
    const mine = tasks.find((x) => x.id === r.id);
    // the server's answer can be on screen before the tasks themselves are here; the tick is saved by its id then
    const undo = mine
      ? done
        ? await reopen(mine)
        : await finish(mine)
      : (await updateTask(
          r.id,
          done ? REOPEN_FIELDS : { ...REOPEN_FIELDS, completedAt: new Date().toISOString() },
        ),
        () => void updateTask(r.id, REOPEN_FIELDS));
    if (!done)
      toast({
        title: 'Done',
        body: r.title,
        action: {
          label: 'Undo',
          run: () => {
            setSet((s) => ({ ...s, [r.id]: false }));
            undo?.();
          },
        },
      });
    // the change goes up first, then the page asks again
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void reload(), 2_500);
  };
  const rows = (t?.rows ?? []).map((r) => ({ ...r, done: set[r.id] ?? r.done }));
  const more = rows.filter((r, i) => r.done && !t!.rows[i]!.done).length;
  const less = rows.filter((r, i) => !r.done && t!.rows[i]!.done).length;
  const late = rows.filter((r, i) => r.done && !t!.rows[i]!.done && r.late).length;
  return {
    rows,
    toggle,
    done: (t?.done ?? 0) + more - less,
    total: t?.total ?? 0,
    overdue: Math.max(0, (t?.overdue ?? 0) - late),
  };
}

export function TodayCard({ t, most }: { t: ReturnType<typeof useTicks>; most: number }) {
  const rows = t.rows.slice(0, most);
  return (
    <section className="hd-c hd-pad flex flex-col" aria-label="Today">
      <div className="hd-row0 mb-1">
        <h2 className="hd-h">
          <Link href="/today">Today</Link>
        </h2>
        <span className="hd-k">{t.total ? `${t.done}/${t.total}` : ''}</span>
        <span className="flex-1" />
        <Link href="/today?plan=1" className="hd-pill">
          Plan my day
        </Link>
      </div>
      {rows.length ? (
        <div className="hd-list">
          {rows.map((r) => (
            <div key={r.id} className="min-h-[42px] gap-3 max-md:min-h-[46px]">
              <button
                type="button"
                role="checkbox"
                aria-checked={r.done}
                aria-label={`Complete ${r.title}`}
                className="hd-check"
                onClick={() => void t.toggle(r, r.done)}
              >
                <Ic name="check" size={12} width={3.2} />
              </button>
              <Link
                href="/today"
                className={r.done ? 'hd-cut flex-1 text-orv-text3 line-through' : 'hd-cut flex-1'}
              >
                {r.title}
              </Link>
              {r.late || r.atMin !== null || r.durationMin ? (
                <span
                  className="rounded-[7px] bg-orv-raised px-[7px] py-0.5 text-[12px] text-orv-text2"
                  data-tone={r.late ? 'warn' : undefined}
                >
                  {r.late ?? (r.atMin !== null ? hhmm(r.atMin) : `${r.durationMin} m`)}
                </span>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <div className="flex flex-1 items-center gap-2.5 py-4 text-orv-text2">
          <span className="text-orv-success">
            <Ic name="check" size={18} />
          </span>
          Nothing due today
        </div>
      )}
    </section>
  );
}
