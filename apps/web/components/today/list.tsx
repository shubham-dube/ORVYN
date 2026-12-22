'use client';

import { doneDayHeader, type Task } from '@orvyn/contracts';
import {
  AlarmClock,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Copy,
  History,
  Inbox,
  Sun,
  Video,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import {
  AllDayChips,
  JoinButton,
  LiveDot,
  type Meeting,
  MeetingProgress,
  meetingStatus,
  RowMenu,
  stateAt,
  time,
  useDayMeetings,
  useHideHolidays,
  useNow,
} from '@/components/schedule';
import { draftFrom, type EventDraft } from '@/components/today-calendar';
import { ClosedRow, type RowCtx, TaskRow, TimeCell } from '@/components/task-row';
import { cn } from '@/lib/cn';
import { tasksForDay } from '@/lib/day-timeline';
import { spring } from '@/lib/motion';
import { type Groups, localDay, taskDay, taskMoment, useToday } from '@/lib/today';
import { dayWords, hm } from '@/lib/work';
import { meetingJoin } from './day-arc';

/** A card with a title row and rows under hairlines. Overdue differs by its border alone (spec 0033 §3). */
export function Section({
  title,
  icon,
  count,
  warning,
  extra,
  children,
  empty,
}: {
  title: string;
  icon: ReactNode;
  count: number;
  warning?: boolean;
  extra?: ReactNode;
  children?: ReactNode;
  empty?: string;
}) {
  return (
    <section
      aria-label={`${title} section`}
      className={cn(
        'min-w-0 overflow-hidden rounded-[22px] bg-orv-surface',
        warning ? 'border-[1.5px] border-orv-warning-line' : 'border border-orv-line',
      )}
    >
      <div
        className={cn(
          'flex min-h-12 items-center gap-2.5 pl-[18px] pr-2.5',
          warning ? 'text-orv-warning' : 'text-orv-text',
        )}
      >
        {icon}
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {count ? <span className="tabular text-callout text-orv-text2">{count}</span> : null}
        <span className="flex-1" />
        {extra}
      </div>
      {children}
      {!count && empty ? (
        <p className="border-t border-orv-line px-[18px] py-4 text-callout text-orv-text2">{empty}</p>
      ) : null}
    </section>
  );
}

export function Rows({ label, tasks, row }: { label: string; tasks: Task[]; row(t: Task): ReactNode }) {
  if (!tasks.length) return null;
  return (
    <ul aria-label={label}>
      <AnimatePresence initial={false}>
        {tasks.map((t) => (
          <motion.li
            key={t.id}
            layout="position"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, x: 24 }}
            transition={spring.smooth}
            className="border-t border-orv-line"
          >
            {row(t)}
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

function MeetingRow({
  m,
  now,
  onOpen,
  onFollowUp,
}: {
  m: Meeting;
  now: number;
  onOpen(): void;
  onFollowUp(title: string): void;
}) {
  const toast = useToast();
  const st = stateAt(m, now);
  const link = meetingJoin(m);
  const status = meetingStatus(m, now);
  const place = m.event?.location && !link ? m.event.location : null;
  return (
    <li
      className={cn(
        'flex min-h-14 items-center gap-3.5 border-t border-orv-line py-1.5 pl-[18px] pr-2.5',
        st === 'ended' && 'opacity-55',
      )}
    >
      {/* the camera stands where a task's checkbox is, and the time follows, as on a task */}
      <span className="grid size-5 shrink-0 place-items-center">
        <Video size={18} aria-hidden className="text-orv-on-time" />
      </span>
      <TimeCell ms={m.start} />
      <div className="min-w-0 flex-1 py-1">
        <button
          type="button"
          onClick={onOpen}
          className="block max-w-full truncate text-left text-[15px] font-medium outline-none focus-visible:rounded-orv-xs focus-visible:ring-2 focus-visible:ring-orv-accent-fill"
        >
          {m.i.title}
        </button>
        <p className="tabular flex flex-wrap items-center gap-x-2 text-callout text-orv-text2">
          <span className="sm:hidden">{time(m.start)}</span>
          <span>{hm(Math.round((m.end - m.start) / 60_000))}</span>
          {status ? (
            <span
              className={cn(
                'inline-flex items-center gap-1.5',
                (st === 'now' || st === 'soon') && 'font-medium text-orv-accent-ink',
              )}
            >
              {st === 'now' ? <LiveDot /> : null}
              {status}
            </span>
          ) : null}
          {link ? (
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              className="max-w-full truncate text-orv-on-time underline underline-offset-2"
            >
              {link.replace(/^https?:\/\//, '').replace(/\?.*$/, '')}
            </a>
          ) : place ? (
            <span className="truncate">{place}</span>
          ) : null}
        </p>
        {st === 'now' ? <MeetingProgress m={m} now={now} /> : null}
      </div>
      {link && st !== 'ended' ? (
        <>
          <button
            type="button"
            aria-label={`Copy the link of ${m.i.title}`}
            title="Copy the link"
            onClick={() =>
              void navigator.clipboard
                .writeText(link)
                .then(() => toast({ title: 'Link copied', tone: 'success' }))
                .catch(() => toast({ title: 'Couldn’t copy the link', tone: 'danger' }))
            }
            className="grid size-9 shrink-0 place-items-center rounded-orv-sm text-orv-text2 transition-colors hover:bg-orv-fill hover:text-orv-text max-sm:hidden"
          >
            <Copy size={16} aria-hidden />
          </button>
          <JoinButton href={link} strong={st !== 'upcoming'} />
        </>
      ) : null}
      <RowMenu
        label={`More for ${m.i.title}`}
        items={[
          { label: 'Make a follow-up task', run: () => onFollowUp(`Follow up: ${m.i.title}`) },
          { label: 'Open the event', run: onOpen },
        ]}
      />
    </li>
  );
}

const byTime = (a: Task, b: Task) =>
  (taskMoment(a) ?? Infinity) - (taskMoment(b) ?? Infinity) || b.priority - a.priority;

/** Overdue, then the day: meetings and tasks in the order they come (spec 0033 §3). */
export function DayList({
  g,
  day,
  filtering,
  row,
  onSettle,
  onOpenEvent,
  onFollowUp,
}: {
  g: Pick<Groups, 'overdue' | 'today'>;
  day: string;
  filtering: boolean;
  row: RowCtx;
  onSettle(): void;
  onOpenEvent(d: EventDraft): void;
  onFollowUp(title: string): void;
}) {
  const { events } = useToday();
  const { timed, allDay } = useDayMeetings(day);
  const { holiday, hide } = useHideHolidays();
  const now = useNow();
  const [earlier, setEarlier] = useState(false);
  const isToday = localDay(row.now) === day;
  const name = isToday ? 'Today' : dayWords(day, row.now);
  const ended = timed.filter((m) => stateAt(m, now) === 'ended');
  const meetings = filtering ? [] : earlier || !isToday ? timed : timed.filter((m) => !ended.includes(m));
  const tasks = [...g.today].sort(byTime);
  // meetings and timed tasks read as one list; anything without a time comes after
  const items = [
    ...meetings.map((m) => ({ at: m.start, meeting: m, task: null })),
    ...tasks.map((t) => ({ at: taskMoment(t) ?? Infinity, meeting: null, task: t })),
  ].sort((a, b) => a.at - b.at || (a.meeting ? -1 : 1));
  return (
    <>
      {g.overdue.length ? (
        <Section
          title="Overdue"
          icon={<AlarmClock size={17} aria-hidden />}
          count={g.overdue.length}
          warning
          extra={
            <button
              type="button"
              onClick={onSettle}
              className="inline-flex h-9 items-center gap-1 rounded-orv-sm px-3 text-[13px] font-semibold hover:bg-orv-warning-soft"
            >
              Settle them<span className="max-sm:hidden"> one by one</span>
              <ChevronRight size={15} aria-hidden />
            </button>
          }
        >
          <Rows
            label="Overdue"
            tasks={g.overdue}
            row={(t) => <TaskRow task={t} row={row} tone="warning" dateCol />}
          />
        </Section>
      ) : null}
      <Section
        title={name}
        icon={isToday ? <Sun size={17} aria-hidden /> : <CalendarDays size={17} aria-hidden />}
        count={items.length}
        empty={
          filtering
            ? `Nothing matches ${isToday ? 'today' : 'that day'}.`
            : isToday
              ? 'Nothing left today. Add something above, or enjoy it.'
              : 'Nothing planned for that day yet.'
        }
        extra={
          !filtering && isToday && ended.length ? (
            <button
              type="button"
              aria-expanded={earlier}
              onClick={() => setEarlier((v) => !v)}
              className="tabular inline-flex h-9 items-center gap-1 rounded-orv-sm px-3 text-[13px] font-medium text-orv-text2 hover:bg-orv-fill"
            >
              {ended.length} earlier {ended.length === 1 ? 'meeting' : 'meetings'}
              <ChevronDown
                size={14}
                aria-hidden
                className={cn('transition-transform', earlier && 'rotate-180')}
              />
            </button>
          ) : null
        }
      >
        {!filtering && allDay.length ? (
          <div className="border-t border-orv-line px-[18px] pb-1.5 pt-2.5">
            <AllDayChips allDay={allDay} holiday={holiday} onHide={() => void hide()} />
          </div>
        ) : null}
        {items.length ? (
          <ul aria-label={name}>
            <AnimatePresence initial={false}>
              {items.map(({ meeting: m, task: t }) =>
                m ? (
                  <MeetingRow
                    key={`e-${m.i.eventId}-${m.i.occurrence}`}
                    m={m}
                    now={now}
                    onOpen={() => onOpenEvent(draftFrom(events, m.i))}
                    onFollowUp={onFollowUp}
                  />
                ) : (
                  <motion.li
                    key={t!.id}
                    layout="position"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, x: 24 }}
                    transition={spring.smooth}
                    className="border-t border-orv-line"
                  >
                    <TaskRow task={t!} row={row} day={day} timeCol />
                  </motion.li>
                ),
              )}
            </AnimatePresence>
          </ul>
        ) : null}
      </Section>
    </>
  );
}

const FEW = 8;

/** A long group shows its first rows; the rest is one tap away. */
function More({ tasks, label, row }: { tasks: Task[]; label: string; row(t: Task): ReactNode }) {
  const [all, setAll] = useState(false);
  const rest = tasks.length - FEW;
  return (
    <>
      <Rows label={label} tasks={all || rest <= 2 ? tasks : tasks.slice(0, FEW)} row={row} />
      {rest > 2 ? (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
          className="tabular h-11 w-full border-t border-orv-line text-[13px] font-medium text-orv-text2 hover:bg-orv-raised hover:text-orv-text"
        >
          {all ? 'Show fewer' : `Show ${rest} more`}
        </button>
      ) : null}
    </>
  );
}

/** Days from today to `day`, by the calendar. */
function daysFrom(day: string, now: Date) {
  const d = new Date(`${day}T12:00:00`);
  return Math.round(
    (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) -
      Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) /
      86_400_000,
  );
}

/** The two halves of a day's heading in Upcoming: "Tomorrow · Wed 23 Dec", "Friday · 25 Dec", "Mon 4 Jan · in 13 days". */
export function dayHeading(day: string, now: Date): [string, string] {
  const d = new Date(`${day}T12:00:00`);
  const n = daysFrom(day, now);
  const fmt = (o: Intl.DateTimeFormatOptions) =>
    d.toLocaleDateString('en-GB', {
      ...o,
      ...(o.month && d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
    });
  if (n === 1) return ['Tomorrow', fmt({ weekday: 'short', day: 'numeric', month: 'short' })];
  if (n < 7) return [fmt({ weekday: 'long' }), fmt({ day: 'numeric', month: 'short' })];
  return [
    fmt({ weekday: 'short', day: 'numeric', month: 'short' }),
    n < 60 ? `in ${n} days` : `in ${Math.round(n / 30)} months`,
  ];
}

/**
 * Upcoming, a day at a time (spec 0033 §3): a quiet heading per day, then that day's tasks with the time in the same
 * column as Today's, so a row never repeats its day. The first days show until there are about eight tasks; the rest
 * is one tap away.
 */
export function Upcoming({ tasks, row }: { tasks: Task[]; row: RowCtx }) {
  const [all, setAll] = useState(false);
  if (!tasks.length) return null;
  const days = new Map<string, Task[]>();
  for (const t of tasks) {
    const d = taskDay(t) ?? t.deadline ?? '';
    days.set(d, [...(days.get(d) ?? []), t]);
  }
  const groups = [...days.entries()];
  let cut = groups.length;
  for (let i = 0, n = 0; i < groups.length; i++) {
    n += groups[i]![1].length;
    if (n >= FEW) {
      cut = i + 1;
      break;
    }
  }
  const rest = groups.slice(cut);
  const restCount = rest.reduce((n, [, ts]) => n + ts.length, 0);
  const shown = all ? groups : groups.slice(0, cut);
  return (
    <Section title="Upcoming" icon={<CalendarDays size={17} aria-hidden />} count={tasks.length}>
      <ul aria-label="Upcoming">
        <AnimatePresence initial={false}>
          {shown.flatMap(([d, ts]) => {
            const [name, sub] = dayHeading(d, row.now);
            return [
              <motion.li
                key={`day-${d}`}
                role="none"
                layout="position"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={spring.smooth}
                className="flex h-9 items-center gap-2 border-t border-orv-line bg-orv-fill pl-[18px] pr-4"
              >
                <h3 className="text-[13px] font-semibold text-orv-text">{name}</h3>
                <span className="tabular text-[13px] text-orv-text2">{sub}</span>
                <span className="flex-1" />
                <span className="tabular text-caption text-orv-text3" aria-label={`${ts.length} tasks`}>
                  {ts.length}
                </span>
              </motion.li>,
              ...ts.map((t) => (
                <motion.li
                  key={t.id}
                  layout="position"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, x: 24 }}
                  transition={spring.smooth}
                  className="border-t border-orv-line"
                >
                  <TaskRow task={t} row={row} day={d} timeCol pull />
                </motion.li>
              )),
            ];
          })}
        </AnimatePresence>
      </ul>
      {restCount ? (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
          className="tabular h-11 w-full border-t border-orv-line text-[13px] font-medium text-orv-text2 hover:bg-orv-raised hover:text-orv-text"
        >
          {all
            ? 'Show fewer days'
            : `Show ${restCount} more, through ${dayHeading(rest[rest.length - 1]![0], row.now)[0]}`}
        </button>
      ) : null}
    </Section>
  );
}

/** Tasks with no day yet: in the side column as compact rows, or in the list when there is no side column. */
export function InboxCard({ tasks, row, compact }: { tasks: Task[]; row: RowCtx; compact?: boolean }) {
  if (!tasks.length) return null;
  return (
    <Section title="Inbox" icon={<Inbox size={17} aria-hidden />} count={tasks.length}>
      <More label="Inbox" tasks={tasks} row={(t) => <TaskRow task={t} row={row} pull compact={compact} />} />
    </Section>
  );
}

/** What was closed today: in the side panel, or last in the list when there is none. */
export function ClosedToday({ tasks, row, onHistory }: { tasks: Task[]; row: RowCtx; onHistory(): void }) {
  return (
    <Section
      title="Closed today"
      icon={<CheckCheck size={17} aria-hidden />}
      count={tasks.length}
      empty="Finished and skipped tasks land here."
      extra={
        <button
          type="button"
          onClick={onHistory}
          className="inline-flex h-9 items-center gap-1.5 rounded-orv-sm px-3 text-[13px] font-medium text-orv-text2 hover:bg-orv-fill"
        >
          <History size={14} aria-hidden /> Earlier days
        </button>
      }
    >
      <More label="Closed today" tasks={tasks} row={(t) => <ClosedRow task={t} row={row} />} />
    </Section>
  );
}

/** What was closed on a day that isn't today. */
export function ClosedOn({ tasks, day, row }: { tasks: Task[]; day: string; row: RowCtx }) {
  const { done } = tasksForDay(tasks, day);
  if (!done.length) return null;
  return (
    <Section title="Closed" icon={<CheckCheck size={17} aria-hidden />} count={done.length}>
      <Rows label="Closed" tasks={done} row={(t) => <ClosedRow task={t} row={row} />} />
    </Section>
  );
}

/** Everything closed, by day, newest first, a month at a time (spec 0012 A1). */
export function ClosedHistory({
  tasks,
  row,
  tz,
  onBack,
}: {
  tasks: Task[];
  row: RowCtx;
  tz: string;
  onBack(): void;
}) {
  const [days, setDays] = useState(30);
  const all = tasks
    .filter((t) => t.completedAt)
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
  const since = row.now.getTime() - days * 86_400_000;
  const shown = all.filter((t) => Date.parse(t.completedAt!) > since);
  const groups = new Map<string, Task[]>();
  for (const t of shown) {
    const k = doneDayHeader(t.completedAt!, row.now, tz);
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  return (
    <>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="ghost" onClick={onBack}>
          <ChevronRight size={15} className="rotate-180" aria-hidden /> Back to the list
        </Button>
        <h2 className="text-heading">Closed tasks</h2>
      </div>
      {!all.length ? (
        <p className="card p-5 text-callout text-orv-text2">Nothing closed yet. It’ll all be here, by day.</p>
      ) : null}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,360px),1fr))] items-start gap-4">
        {[...groups.entries()].map(([k, items]) => (
          <Section key={k} title={k} icon={<Check size={17} aria-hidden />} count={items.length}>
            <Rows label={k} tasks={items} row={(t) => <ClosedRow task={t} row={row} />} />
          </Section>
        ))}
      </div>
      {shown.length < all.length ? (
        <Button variant="ghost" className="self-center" onClick={() => setDays((d) => d + 60)}>
          <History size={15} /> Show older ({all.length - shown.length})
        </Button>
      ) : null}
    </>
  );
}
