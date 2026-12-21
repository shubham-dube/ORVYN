'use client';

import type { Task } from '@orvyn/contracts';
import { Check, Video } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { type Meeting, time, useDayMeetings, useNow } from '@/components/schedule';
import { useTaskActions } from '@/components/task-row';
import { colourOf } from '@/components/task-views';
import { cn } from '@/lib/cn';
import { type ArcItem, arcHours, arcPath, arcPoint, bigWords, upNext } from '@/lib/day-arc';
import { freeMinutes } from '@/lib/day-timeline';
import { localDay, taskDay, taskMoment, useToday } from '@/lib/today';
import { hm, joinLink } from '@/lib/work';

export interface DayItem extends ArcItem {
  task: Task | null;
  meeting: Meeting | null;
  link: string | null;
}

export const meetingJoin = (m: Meeting) =>
  joinLink(m.event?.location ?? m.i.location ?? '', m.event?.notes ?? '');

/** Everything with a time on a day: meetings, timed tasks, and the timed ones already closed. */
export function useDayItems(day: string): DayItem[] {
  const { tasks, projects } = useToday();
  const { timed } = useDayMeetings(day);
  return useMemo(
    () =>
      [
        ...timed.map((m) => ({
          key: `e-${m.i.eventId}-${m.i.occurrence}`,
          title: m.i.title,
          start: m.start,
          end: m.end,
          colour: m.colour,
          task: null,
          meeting: m,
          link: meetingJoin(m),
        })),
        ...tasks.flatMap((t) => {
          const start = taskMoment(t);
          if (start === null || taskDay(t) !== day || t.skipped) return [];
          return [
            {
              key: `t-${t.id}`,
              title: t.title,
              start,
              end: start + (t.durationMin ?? (t.scheduledStart ? 30 : 0)) * 60_000,
              colour: colourOf(projects.find((p) => p.id === t.projectId)),
              closed: !!t.completedAt,
              task: t,
              meeting: null,
              link: joinLink('', t.notes ?? ''),
            },
          ];
        }),
      ].sort((a, b) => a.start - b.start),
    [timed, tasks, projects, day],
  );
}

const ARC = { cx: 168, cy: 160, r: 146 };
const BUTTON =
  'inline-flex h-[46px] items-center gap-2 rounded-[15px] bg-orv-inverse px-6 text-[15px] font-semibold text-orv-on-inverse transition-opacity hover:opacity-90';

/**
 * The day as the sun's path (spec 0033 §2): meetings and timed tasks on a half circle, now as a white dot, the next
 * thing in the middle. The card is ink in both themes: it wears the night palette.
 */
export function DayArc({ day, left, onOpen }: { day: string; left: number; onOpen(t: Task): void }) {
  const items = useDayItems(day);
  const now = useNow(30_000);
  const { toggleDone } = useTaskActions();
  const [picked, setPicked] = useState<string | null>(null);
  const [hot, setHot] = useState<string | null>(null);
  useEffect(() => setPicked(null), [day]);
  const isToday = localDay(new Date(now)) === day;
  const d0 = new Date(`${day}T00:00`).getTime();
  const { from, to } = arcHours(items, d0);
  const f = (ms: number) => Math.min(1, Math.max(0, ((ms - d0) / 3_600_000 - from) / (to - from)));
  const next = isToday ? upNext(items, now) : (items.find((i) => !i.closed) ?? null);
  const cur = items.find((i) => i.key === (picked ?? hot)) ?? next;
  const ahead = items.filter((i) => !i.closed && (!isToday || i.end > now || i.start > now));
  const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
  const free = freeMinutes(day, [{ start: hh(7), end: hh(23) }], ahead, isToday ? now : d0);
  const [nx, ny] = arcPoint(ARC, f(now));
  const dim = 'color-mix(in srgb, var(--orv-text3) 45%, var(--orv-surface))';
  return (
    <section
      aria-label="Your day"
      data-phase="night"
      className="rounded-[28px] border border-orv-line bg-orv-surface px-5 pb-3 pt-6 text-orv-text"
    >
      <div className="relative h-[186px]">
        <svg
          role="group"
          aria-label={`Your day from ${hour(from)} to ${hour(to)}`}
          viewBox="0 0 336 180"
          className="absolute left-1/2 top-0 h-[180px] w-[336px] -translate-x-1/2 overflow-visible"
          fill="none"
          strokeLinecap="round"
          strokeWidth={14}
        >
          <path d={arcPath(ARC, 0, 1)} stroke="var(--orv-line-strong)" />
          {isToday && f(now) > 0 ? <path d={arcPath(ARC, 0, f(now))} stroke={dim} /> : null}
          {items.map((i) => {
            const words = `${i.title}, ${time(i.start)}`;
            return (
              <path
                key={i.key}
                d={arcPath(ARC, f(i.start), f(i.end), 7)}
                stroke={i.colour}
                strokeWidth={cur?.key === i.key && (picked || hot) ? 20 : 14}
                strokeOpacity={i.closed || (isToday && i.end <= now && i.start <= now) ? 0.55 : 1}
                role="button"
                tabIndex={0}
                aria-label={words}
                aria-pressed={picked === i.key}
                className="cursor-pointer outline-none transition-[stroke-width] duration-200 focus-visible:[stroke-width:20]"
                onClick={() => setPicked(picked === i.key ? null : i.key)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  setPicked(picked === i.key ? null : i.key);
                }}
                onMouseEnter={() => setHot(i.key)}
                onMouseLeave={() => setHot(null)}
              >
                <title>{words}</title>
              </path>
            );
          })}
          {[3, 6, 9, 12, 15, 18, 21]
            .filter((h) => h - from >= 1.5 && to - h >= 1.5)
            .map((h) => {
              const [x, y] = arcPoint(ARC, (h - from) / (to - from), ARC.r - 18);
              return (
                <text
                  key={h}
                  x={x}
                  y={y + 4}
                  textAnchor="middle"
                  fill="var(--orv-text2)"
                  className="tabular text-[11px]"
                  strokeWidth={0}
                  aria-hidden
                >
                  {h % 12 || 12}
                </text>
              );
            })}
          {isToday ? (
            <g aria-hidden className="pointer-events-none">
              <circle cx={nx} cy={ny} r={12} fill="var(--orv-surface)" />
              <circle cx={nx} cy={ny} r={8} fill="var(--orv-inverse)" />
            </g>
          ) : null}
        </svg>
        <div className="pointer-events-none absolute inset-x-[52px] top-[74px] text-center">
          <p className="tabular text-[31px] font-semibold leading-[1.15] tracking-[-0.035em]">
            {cur ? (isToday ? bigWords(cur, now) : time(cur.start)) : 'All clear'}
          </p>
          <p className="line-clamp-2 pt-1 text-[15px] font-medium leading-tight">
            {cur?.title ?? (isToday ? 'Nothing else on the clock' : 'Nothing with a time')}
          </p>
          {cur ? (
            <p className="tabular text-callout text-orv-text2">
              {cur.end > cur.start ? `${time(cur.start)} to ${time(cur.end)}` : time(cur.start)}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex items-center gap-2.5 pb-4 pt-3.5">
        <p className="tabular flex-1 text-callout">
          {left} {isToday ? 'left today' : left === 1 ? 'task' : 'tasks'}
          <span className="block text-orv-text2">{free >= 15 ? `${hm(free)} free` : 'No free time'}</span>
        </p>
        {cur?.link && !cur.closed && (!isToday || cur.end > now) ? (
          <a href={cur.link} target="_blank" rel="noreferrer" className={BUTTON}>
            <Video size={18} aria-hidden /> Join meeting
          </a>
        ) : cur?.task && !cur.closed ? (
          <button type="button" className={BUTTON} onClick={() => void toggleDone(cur.task!)}>
            <Check size={18} aria-hidden /> Mark done
          </button>
        ) : null}
      </div>
      {ahead.length ? (
        // beside the list only: above it, the list itself comes right after
        <ul aria-label="Up next" className="max-[1179px]:hidden">
          {ahead.slice(0, 4).map((i) => (
            <li key={i.key} className="border-t border-orv-line">
              <button
                type="button"
                onClick={() => (i.task && picked === i.key ? onOpen(i.task) : setPicked(i.key))}
                className={cn(
                  'flex min-h-11 w-full items-center gap-3 rounded-orv-sm px-2.5 text-left text-[14px] transition-colors hover:bg-orv-fill',
                  picked === i.key && 'bg-orv-fill',
                )}
              >
                <span
                  aria-hidden
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ background: i.colour }}
                />
                <span className="min-w-0 flex-1 truncate">{i.title}</span>
                <span className="tabular text-orv-text2">
                  {isToday && i.start <= now ? 'Now' : time(i.start)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

const hour = (h: number) => `${h % 12 || 12} ${h % 24 < 12 ? 'AM' : 'PM'}`;
