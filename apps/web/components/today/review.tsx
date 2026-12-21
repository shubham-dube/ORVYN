'use client';

import { SKIP_LABEL, type Task } from '@orvyn/contracts';
import {
  type DayPart,
  type Outcome,
  OUTCOMES,
  type RangeReview,
  type ReviewRange,
  type TodayReview,
} from '@orvyn/today-plan';
import { type ReactNode, useEffect, useState } from 'react';
import { Empty, Skeleton } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { useTaskActions } from '@/components/task-row';
import { colourOf } from '@/components/task-views';
import { cn } from '@/lib/cn';
import { arcPath } from '@/lib/day-arc';
import { useSync } from '@/lib/sync';
import { taskDay, taskMoment, useToday } from '@/lib/today';
import { useCached } from '@/lib/work';

export const OUTCOME: Record<Outcome, { name: string; caption: string; colour: string }> = {
  on_time: { name: 'On time', caption: 'done on time', colour: 'var(--orv-on-time)' },
  late: { name: 'Late', caption: 'done late', colour: 'var(--orv-late)' },
  skipped: { name: 'Skipped', caption: 'skipped', colour: 'var(--orv-skipped)' },
};
const PART: Record<DayPart, { name: string; words: string }> = {
  morning: { name: 'Morning', words: 'In the morning' },
  midday: { name: 'Midday', words: 'Around midday' },
  evening: { name: 'Evening', words: 'In the evening' },
  night: { name: 'After 8 PM', words: 'After 8 PM' },
};
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const WEEKDAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** The Review, kept for offline and read again shortly after anything changes. */
export function useReview() {
  const { version } = useSync();
  const r = useCached<TodayReview>('today.review', '/today/review', 60_000);
  const { reload } = r;
  useEffect(() => {
    if (!version) return;
    // the change has to reach the server first
    const t = setTimeout(() => void reload(), 1500);
    return () => clearTimeout(t);
  }, [version]);
  return r;
}

const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
const dateWords = (day: string) =>
  new Date(`${day}T12:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

function Card({
  title,
  sub,
  aside,
  children,
  className,
}: {
  title: string;
  sub: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-label={title}
      className={cn('min-w-0 rounded-[22px] border border-orv-line bg-orv-surface p-5 sm:px-6', className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2 pb-4">
        <div>
          <h2 className="text-[17px] font-semibold tracking-[-0.01em]">{title}</h2>
          <p className="tabular pt-0.5 text-callout text-orv-text2" aria-live="polite">
            {sub}
          </p>
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** Share of closed tasks that were skipped, week by week. */
export function SkipTrend({ weeks, height = 104 }: { weeks: TodayReview['weeks']; height?: number }) {
  const top = Math.max(1, ...weeks.map((w) => w.pct));
  return (
    <>
      <ol className="flex items-end gap-1.5" style={{ height }}>
        {weeks.map((w, i) => {
          const last = i === weeks.length - 1;
          return (
            <li
              key={w.from}
              title={`${dateWords(w.from)} to ${dateWords(w.to)}: ${w.skipped} of ${w.total} skipped`}
              className="tabular flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5 text-caption"
            >
              <span className={last ? 'font-semibold text-orv-text' : 'font-normal text-orv-text2'}>
                {w.total ? `${w.pct}%` : '–'}
              </span>
              <span
                aria-hidden
                className="w-full max-w-6 rounded-orv-xs bg-orv-skipped"
                style={{ height: Math.max(4, (w.pct / top) * (height - 38)), opacity: last ? 1 : 0.4 }}
              />
            </li>
          );
        })}
      </ol>
      <p className="flex justify-between pt-2 text-callout text-orv-text2">
        <span>8 weeks ago</span>
        <span>This week</span>
      </p>
    </>
  );
}

const GAUGE = { cx: 168, cy: 166, r: 150 };

function Headline({
  r,
  days,
  setDays,
  out,
  setOut,
}: {
  r: RangeReview;
  days: ReviewRange;
  setDays(d: ReviewRange): void;
  out: Outcome | null;
  setOut(o: Outcome | null): void;
}) {
  const shown = out ?? 'on_time';
  let from = 0;
  const change = r.previousOnTime === null ? null : r.pct.on_time - r.previousOnTime;
  const sub =
    out === 'skipped' && r.oneIn
      ? `1 in every ${n(r.oneIn, 'task')}`
      : !out && change
        ? `${n(r.total, 'task')} closed, ${change > 0 ? 'up' : 'down'} ${Math.abs(change)} points`
        : `${n(r.total, 'task')} closed`;
  return (
    <section
      aria-label="How tasks ended"
      data-phase="night"
      className="flex flex-col rounded-[28px] border border-orv-line bg-orv-surface p-3.5 text-orv-text"
    >
      <div
        role="radiogroup"
        aria-label="Time range"
        className="flex gap-1 rounded-orv-md bg-orv-raised p-[3px]"
      >
        {(
          [
            [7, '7 days'],
            [28, '4 weeks'],
            [56, '8 weeks'],
          ] as const
        ).map(([d, name]) => (
          <button
            key={d}
            type="button"
            role="radio"
            aria-checked={days === d}
            onClick={() => setDays(d)}
            className={cn(
              'h-9 flex-1 whitespace-nowrap rounded-[11px] px-3 text-[13px] font-medium transition-colors',
              days === d ? 'bg-orv-inverse text-orv-on-inverse' : 'text-orv-text2 hover:text-orv-text',
            )}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="relative my-auto h-[190px] pt-0 max-sm:mt-5 sm:mt-6">
        <svg
          viewBox="0 0 336 184"
          role="img"
          aria-label={OUTCOMES.map((o) => `${OUTCOME[o].name} ${r.pct[o]}%`).join(', ')}
          className="absolute left-1/2 top-0 h-[184px] w-[336px] -translate-x-1/2 overflow-visible"
          fill="none"
          strokeLinecap="round"
        >
          {!r.total ? (
            <path d={arcPath(GAUGE, 0, 1)} stroke="var(--orv-line-strong)" strokeWidth={18} />
          ) : null}
          {OUTCOMES.map((o) => {
            const share = r.total ? r.tally[o] / r.total : 0;
            const d = share ? arcPath(GAUGE, from, from + share, 9) : null;
            from += share;
            return d ? (
              <path
                key={o}
                d={d}
                stroke={OUTCOME[o].colour}
                strokeWidth={out === o ? 24 : 18}
                strokeOpacity={out && out !== o ? 0.45 : 1}
                className="cursor-pointer transition-[stroke-width,stroke-opacity] duration-200"
                onClick={() => setOut(out === o ? null : o)}
              />
            ) : null;
          })}
        </svg>
        <div className="pointer-events-none absolute inset-x-0 top-[66px] text-center" aria-live="polite">
          <p className="tabular text-[64px] font-semibold leading-none tracking-[-0.05em]">{r.pct[shown]}%</p>
          <p className="pt-1.5 text-[15px] font-medium">{OUTCOME[shown].caption}</p>
          <p className="tabular text-callout text-orv-text2">{sub}</p>
        </div>
      </div>
      <div className="flex gap-1.5 pt-3.5">
        {OUTCOMES.map((o) => (
          <button
            key={o}
            type="button"
            aria-pressed={out === o}
            onClick={() => setOut(out === o ? null : o)}
            className={cn(
              'tabular min-w-0 flex-1 rounded-orv-md px-3 py-2.5 text-left text-callout transition-colors',
              out === o ? 'bg-orv-line-strong' : 'bg-orv-raised hover:bg-orv-line',
            )}
          >
            <span className="flex items-center gap-1.5 text-orv-text2">
              <span
                aria-hidden
                className="size-[9px] shrink-0 rounded-full"
                style={{ background: OUTCOME[o].colour }}
              />
              {OUTCOME[o].name}
            </span>
            <span className="block text-[22px] font-semibold tracking-[-0.02em]">{r.pct[o]}%</span>
            <span className="text-orv-text2">{n(r.tally[o], 'task')}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

const FIELD_H = 150;

/** One dot per closed task, stacked by day. */
function Field({ r, out, className }: { r: RangeReview; out: Outcome | null; className?: string }) {
  const [day, setDay] = useState<string | null>(null);
  const count = (t: RangeReview['tally']) => t.on_time + t.late + t.skipped;
  const top = Math.max(1, ...r.perDay.map((d) => count(d.tally)));
  const gap = top > 8 ? 2 : 4;
  const size = Math.max(4, Math.min(14, Math.floor(FIELD_H / top) - gap));
  const words = (d: RangeReview['perDay'][number]) =>
    `${d.day === r.perDay.at(-1)!.day ? 'Today' : dateWords(d.day)}: ${
      count(d.tally)
        ? OUTCOMES.filter((o) => d.tally[o])
            .map((o) => `${d.tally[o]} ${OUTCOME[o].name.toLowerCase()}`)
            .join(', ')
        : 'nothing closed'
    }`;
  const shown = r.perDay.find((d) => d.day === day);
  const facts = [
    [
      r.tally.skipped ? (r.skipsPerWeek < 1.5 ? 'Once' : `${Math.round(r.skipsPerWeek)} times`) : 'Never',
      r.tally.skipped
        ? r.skipsPerWeek < 0.75
          ? 'every week or two you skip one'
          : 'a week you skip one'
        : 'you skipped nothing',
    ],
    [r.oneIn ? `1 in ${r.oneIn}` : 'None', r.oneIn ? 'tasks ends up skipped' : 'ended up skipped'],
    [n(r.longestRun, 'day'), 'longest run without a skip'],
  ];
  return (
    <Card
      title="Every task you closed"
      sub={shown ? words(shown) : 'Each dot is one task'}
      className={cn('flex flex-col', className)}
      aside={
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-callout text-orv-text2">
          {OUTCOMES.map((o) => (
            <li key={o} className="flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-full" style={{ background: OUTCOME[o].colour }} />
              {OUTCOME[o].name}
            </li>
          ))}
        </ul>
      }
    >
      <div
        className="mt-auto flex items-stretch"
        style={{ height: FIELD_H + 4 }}
        onMouseLeave={() => setDay(null)}
      >
        {r.perDay.map((d) => (
          <button
            key={d.day}
            type="button"
            aria-label={words(d)}
            onMouseEnter={() => setDay(d.day)}
            onFocus={() => setDay(d.day)}
            onBlur={() => setDay(null)}
            onClick={() => setDay(d.day)}
            className={cn(
              'flex min-w-0 flex-1 cursor-default flex-col items-center justify-end rounded-orv-xs',
              day === d.day && 'bg-orv-sunken',
            )}
            style={{ gap }}
          >
            {(['skipped', 'late', 'on_time'] as const).flatMap((o) =>
              Array.from({ length: d.tally[o] }, (_, i) => (
                <span
                  key={`${o}${i}`}
                  aria-hidden
                  className="block aspect-square max-w-[calc(100%-2px)] shrink-0 rounded-full transition-opacity duration-200"
                  style={{ width: size, background: OUTCOME[o].colour, opacity: out && out !== o ? 0.16 : 1 }}
                />
              )),
            )}
          </button>
        ))}
      </div>
      <p className="mt-2 flex justify-between border-t border-orv-line pt-2 text-callout text-orv-text2">
        <span className="tabular">{dateWords(r.from)}</span>
        <span>Today</span>
      </p>
      <dl className="mt-4 flex flex-wrap gap-x-9 gap-y-3 border-t border-orv-line pt-4">
        {facts.map(([big, small]) => (
          <div key={small} className="flex flex-col-reverse">
            <dt className="text-callout text-orv-text2">{small}</dt>
            <dd className="tabular text-[22px] font-semibold tracking-[-0.02em]">{big}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

const STEPS = [0, 22, 42, 68, 100];

function WhenYouSkip({ review, className }: { review: TodayReview; className?: string }) {
  const { tasks } = useToday();
  const { moveAt } = useTaskActions();
  const i = review.insight;
  // something of mine that sits in the part of the day I lose, and still has an earlier evening ahead of it
  const now = Date.now();
  const six = (t: Task) => new Date(`${taskDay(t)}T18:00`).getTime();
  const next =
    i?.part === 'night'
      ? tasks
          .filter((t) => {
            const m = taskMoment(t);
            return !t.completedAt && m !== null && new Date(m).getHours() >= 20 && six(t) > now;
          })
          .sort((a, b) => taskMoment(a)! - taskMoment(b)!)[0]
      : undefined;
  return (
    <Card title="When you skip" sub="Number skipped, last 8 weeks" className={cn('flex flex-col', className)}>
      <table className="w-full flex-1 table-fixed border-separate border-spacing-1">
        <thead>
          <tr>
            <td className="w-[74px]" />
            {WEEKDAYS.map((d, k) => (
              <th
                key={d}
                scope="col"
                aria-label={WEEKDAY[k]}
                className="text-caption font-normal text-orv-text2"
              >
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {review.heat.map((h) => (
            <tr key={h.part}>
              <th scope="row" className="text-left text-callout font-normal text-orv-text2">
                {PART[h.part].name}
              </th>
              {h.days.map((c, k) => (
                <td
                  key={k}
                  title={`${WEEKDAY[k]}, ${PART[h.part].name.toLowerCase()}: ${c} skipped`}
                  className={cn(
                    'tabular h-[clamp(34px,5vw,66px)] rounded-[9px] text-center text-caption font-semibold',
                    c >= 4 ? 'text-orv-surface' : 'text-orv-text',
                  )}
                  style={{
                    background: c
                      ? `color-mix(in srgb, var(--orv-skipped) ${STEPS[Math.min(4, c)]}%, var(--orv-surface))`
                      : 'var(--orv-bg)',
                  }}
                >
                  {c || <span className="sr-only">0</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {i ? (
        <div className="mt-3.5 flex flex-wrap items-center gap-3 rounded-2xl bg-orv-skipped-soft px-4 py-3.5">
          <p className="tabular min-w-0 flex-[1_1_220px] text-[15px] leading-snug">
            {PART[i.part].words} you skip <b className="font-semibold">{i.pct}%</b> of tasks. The rest of the
            day, only <b className="font-semibold">{i.restPct}%</b>.
          </p>
          {next ? (
            <button
              type="button"
              onClick={() => void moveAt(next, six(next))}
              className="min-h-[42px] max-w-full truncate rounded-orv-md bg-orv-skipped-ink px-3.5 text-[13px] font-semibold text-orv-surface hover:opacity-90"
            >
              Move “{next.title.length > 24 ? `${next.title.slice(0, 23).trim()}…` : next.title}” to 6 PM
            </button>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

function WhyYouSkip({ r, className }: { r: RangeReview; className?: string }) {
  const top = r.reasons[0]?.count ?? 1;
  return (
    <Card title="Why you skip" sub="Reasons you gave" className={className}>
      {r.reasons.length ? (
        <ul className="flex flex-col gap-3">
          {r.reasons.map(({ reason, count }) => (
            <li key={reason ?? 'none'}>
              <p className="flex justify-between pb-1.5 text-[14px]">
                <span>{reason ? SKIP_LABEL[reason] : 'No reason'}</span>
                <span className="tabular text-callout text-orv-text2" title={n(count, 'task')}>
                  {Math.round((count / r.tally.skipped) * 100)}%
                </span>
              </p>
              <span aria-hidden className="block h-2 rounded-full bg-orv-sunken">
                <span
                  className="block h-2 rounded-full bg-orv-skipped"
                  style={{ width: `${(count / top) * 100}%` }}
                />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-callout text-orv-text2">Nothing skipped in this time.</p>
      )}
    </Card>
  );
}

function ByProject({ r }: { r: RangeReview }) {
  const { projects } = useToday();
  return (
    <Card title="By project" sub="Where tasks get done, and where they don’t">
      <ul>
        {r.projects.slice(0, 8).map((p) => {
          const project = projects.find((x) => x.id === p.projectId);
          const total = p.tally.on_time + p.tally.late + p.tally.skipped;
          const words = OUTCOMES.map((o) => `${p.tally[o]} ${OUTCOME[o].name.toLowerCase()}`).join(', ');
          return (
            <li
              key={p.projectId ?? 'none'}
              className="flex min-h-[46px] items-center gap-4 border-t border-orv-line text-[14px]"
            >
              <span className="flex w-[30%] min-w-0 items-center gap-2 font-medium">
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: colourOf(project) }}
                />
                <span className="truncate">{project?.name ?? 'No project'}</span>
              </span>
              <span role="img" aria-label={words} title={words} className="flex h-3 min-w-0 flex-1 gap-0.5">
                {OUTCOMES.filter((o) => p.tally[o]).map((o) => (
                  <span
                    key={o}
                    className="rounded-[4px]"
                    style={{ flexGrow: p.tally[o], background: OUTCOME[o].colour }}
                  />
                ))}
              </span>
              <span className="tabular w-[84px] shrink-0 text-right text-callout text-orv-text2">
                {Math.round((p.tally.skipped / total) * 100)}% skipped
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** A task that keeps moving, as hops along a line: one per time it was pushed to a later day. */
function KeepsMoving({ moved, onOpen }: { moved: TodayReview['moved']; onOpen(t: Task): void }) {
  const { tasks } = useToday();
  return (
    <Card title="Keeps getting moved" sub="Each hop is a time you pushed it to a later day">
      {moved.length ? (
        <ul>
          {moved.map((m) => {
            const hops = Math.min(6, m.moves);
            const w = 146 / Math.max(3, hops);
            const x = (k: number) => 160 - (hops - k) * w;
            const task = tasks.find((t) => t.id === m.taskId && !t.completedAt);
            return (
              <li key={m.taskId} className="border-t border-orv-line">
                <button
                  type="button"
                  disabled={!task}
                  onClick={() => task && onOpen(task)}
                  className="flex w-full flex-wrap items-center gap-x-3.5 gap-y-1 rounded-orv-sm py-2.5 text-left enabled:hover:bg-orv-raised"
                >
                  <span className="min-w-0 flex-[1_1_150px]">
                    <span className="block truncate text-[14px] font-medium">{m.title}</span>
                    <span className="tabular text-callout text-orv-text2">
                      Moved {m.moves === 1 ? 'once' : m.moves === 2 ? 'twice' : `${m.moves} times`}
                    </span>
                  </span>
                  <svg
                    aria-hidden
                    width="170"
                    height="40"
                    viewBox="0 0 170 40"
                    fill="none"
                    className="shrink-0"
                  >
                    <path d="M4 32 H166" stroke="var(--orv-line)" strokeWidth="2" strokeLinecap="round" />
                    {Array.from({ length: hops }, (_, k) => (
                      <g key={k}>
                        <path
                          d={`M${x(k)} 32 A${w / 2} ${Math.min(24, w * 0.55)} 0 0 1 ${x(k + 1)} 32`}
                          stroke="var(--orv-skipped)"
                          strokeWidth="2"
                        />
                        <circle cx={x(k)} cy="32" r="3.5" fill="var(--orv-skipped)" />
                      </g>
                    ))}
                    <circle
                      cx={x(hops)}
                      cy="32"
                      r="5"
                      fill="var(--orv-surface)"
                      stroke="var(--orv-skipped)"
                      strokeWidth="2"
                    />
                  </svg>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-callout text-orv-text2">Nothing open has been pushed back.</p>
      )}
    </Card>
  );
}

/** How tasks ended, how often I skip, when and why (spec 0033 §6). */
export function Review({ onOpen }: { onOpen(t: Task): void }) {
  const { data, error, reload } = useReview();
  const [days, setDays] = useState<ReviewRange>(28);
  const [out, setOut] = useState<Outcome | null>(null);
  if (!data)
    return error ? (
      <Empty title="The Review didn’t load" action={<Button onClick={() => void reload()}>Try again</Button>}>
        It needs a connection the first time. Your tasks are all here in the List.
      </Empty>
    ) : (
      <div className="grid gap-4 lg:grid-cols-[minmax(360px,1fr)_2.3fr]" aria-label="Loading the Review">
        <Skeleton className="h-96 rounded-[28px]" />
        <Skeleton className="h-96 rounded-[22px]" />
      </div>
    );
  const r = data.ranges.find((x) => x.days === days)!;
  if (!data.ranges.at(-1)!.total && !data.moved.length)
    return (
      <Empty title="Nothing to review yet">
        Finish or skip a task and it shows up here: what gets done on time, what slips, and how often you
        skip.
      </Empty>
    );
  return (
    <div className="flex flex-col gap-4" data-testid="review">
      <div className="grid gap-4 lg:grid-cols-[minmax(360px,1fr)_minmax(0,2.3fr)]">
        <Headline r={r} days={days} setDays={setDays} out={out} setOut={setOut} />
        <Field r={r} out={out} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <WhenYouSkip review={data} />
        <div className="flex min-w-0 flex-col gap-4">
          <Card title="How often you skip" sub="Share of closed tasks, week by week">
            <SkipTrend weeks={data.weeks} />
          </Card>
          <WhyYouSkip r={r} className="flex-1" />
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <ByProject r={r} />
        <KeepsMoving moved={data.moved} onOpen={onOpen} />
      </div>
    </div>
  );
}

/** The small one beside the List. */
export function SkipTrendCard() {
  const { data } = useReview();
  if (!data?.weeks.some((w) => w.total)) return null;
  return (
    <section
      aria-label="Skipped, week by week"
      className="rounded-[22px] border border-orv-line bg-orv-surface px-5 py-[18px]"
    >
      <h2 className="pb-2 text-[15px] font-semibold">Skipped, week by week</h2>
      <SkipTrend weeks={data.weeks} height={92} />
    </section>
  );
}
