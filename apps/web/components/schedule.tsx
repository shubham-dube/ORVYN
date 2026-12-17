'use client';

import type { CalEvent } from '@orvyn/contracts';
import { expandEvents, type Instance } from '@orvyn/today-plan';
import {
  CalendarClock,
  ChevronDown,
  ChevronUp,
  EllipsisVertical,
  EyeOff,
  PartyPopper,
  Video,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Glass, Label, useToast } from '@/components/ui/bits';
import { cn } from '@/lib/cn';
import { localDay, useToday } from '@/lib/today';
import { hm, joinLink } from '@/lib/work';
import { draftFrom, type EventDraft, EventSheet } from './today-calendar';

/**
 * Meetings in the list and the board (spec 0012 M). The state comes from the clock, never stored: upcoming →
 * starting soon (10 min) → now (time left, a progress line) → ended, folded under "Earlier today". A meeting ends
 * by itself; it is not a task.
 */
export type MeetingState = 'upcoming' | 'soon' | 'now' | 'ended';
type State = MeetingState;
export interface Meeting {
  i: Instance;
  event: CalEvent | undefined;
  colour: string;
  /** the calendar's name, for the meta line */
  calendar: string | null;
  start: number;
  end: number;
}

export const stateAt = (m: Pick<Meeting, 'start' | 'end'>, now: number): State =>
  now >= m.end ? 'ended' : now >= m.start ? 'now' : m.start - now < 10 * 60_000 ? 'soon' : 'upcoming';
export const rel = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m < 1
    ? 'less than a minute'
    : m < 60
      ? `${m} min`
      : m % 60
        ? `${Math.floor(m / 60)} h ${m % 60} min`
        : `${m / 60} h`;
};
export const time = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(i);
  }, [ms]);
  return now;
}

/** Today's timed meetings from visible calendars, in order, and the all-day ones. */
export function useTodayMeetings() {
  return useDayMeetings(localDay(new Date()));
}

/** A day's timed meetings (any part of them on that day) from visible calendars, in order, and the all-day ones. */
export function useDayMeetings(day: string) {
  const { events, calendars } = useToday();
  return useMemo(() => {
    const hidden = new Set(calendars.filter((c) => !c.visible).map((c) => c.id));
    const d0 = new Date(`${day}T00:00`);
    const d1 = new Date(d0.getTime() + 86_400_000);
    const all = expandEvents(events, d0, d1, hidden);
    const colourOf = new Map(calendars.map((c) => [c.id, c.colour]));
    const calName = new Map(calendars.map((c) => [c.id, c.name]));
    const byId = new Map(events.map((e) => [e.id, e]));
    const timed: Meeting[] = all
      .filter((i) => !i.allDay && i.start && i.end)
      .map((i) => ({
        i,
        event: byId.get(i.eventId) ?? (i.seriesId ? byId.get(i.seriesId) : undefined),
        colour: `var(--orv-label-${colourOf.get(i.calendarId ?? '') ?? 'sky'})`,
        calendar: calName.get(i.calendarId ?? '') ?? null,
        start: Date.parse(i.start!),
        end: Date.parse(i.end!),
      }))
      .sort((a, b) => a.start - b.start);
    return { timed, allDay: all.filter((i) => i.allDay && i.startDate! <= day && i.endDate! > day) };
  }, [events, calendars, day]);
}

/** Google's public-holiday calendars: one per connected account, so the same holiday shows up once per account. */
export const HOLIDAYS = /#holiday@group\.v\.calendar\.google\.com$/;

/** Hide every public-holiday calendar (they repeat once per connected Google account). */
export function useHideHolidays() {
  const { calendars, saveCalendar } = useToday();
  const toast = useToast();
  const holiday = new Set(calendars.filter((c) => HOLIDAYS.test(c.externalId ?? '')).map((c) => c.id));
  const hide = async () => {
    for (const c of calendars.filter((c) => holiday.has(c.id) && c.visible))
      await saveCalendar(c.id, { visible: false });
    toast({
      title: 'Public holidays hidden',
      body: 'Turn them back on in Settings → Calendars',
      tone: 'success',
    });
  };
  return { holiday, hide };
}

/** All-day events as quiet chips; a public holiday offers to hide them all. */
export function AllDayChips({
  allDay,
  holiday,
  onHide,
}: {
  allDay: Instance[];
  holiday: Set<string>;
  onHide(): void;
}) {
  if (!allDay.length) return null;
  return (
    <div className="mb-1 flex flex-wrap gap-1.5">
      {allDay.map((a) =>
        a.calendarId && holiday.has(a.calendarId) ? (
          <button
            key={`${a.eventId}-${a.occurrence}`}
            type="button"
            onClick={onHide}
            title="Hide public holidays"
            aria-label={`${a.title}. Hide public holidays`}
            className="group inline-flex h-7 items-center gap-1.5 rounded-orv-sm bg-orv-warning-soft px-2.5 text-caption text-orv-warning"
          >
            <PartyPopper size={13} aria-hidden />
            {a.title}
            <EyeOff size={13} className="opacity-60 group-hover:opacity-100" aria-hidden />
          </button>
        ) : (
          <span
            key={`${a.eventId}-${a.occurrence}`}
            className="inline-flex h-7 items-center gap-1.5 rounded-orv-sm border border-orv-line bg-orv-surface px-2.5 text-caption"
          >
            <span className="text-orv-text2">All day</span> {a.title}
          </span>
        ),
      )}
    </div>
  );
}

export function ScheduleGroup({ onFollowUp, day }: { onFollowUp(title: string): void; day?: string }) {
  const { timed, allDay } = useDayMeetings(day ?? localDay(new Date()));
  const { events } = useToday();
  const { holiday, hide } = useHideHolidays();
  const now = useNow();
  const [showEnded, setShowEnded] = useState(false);
  const [draft, setDraft] = useState<EventDraft | null>(null);
  if (!timed.length && !allDay.length) return null;
  const ended = timed.filter((m) => stateAt(m, now) === 'ended');
  const ahead = timed.filter((m) => stateAt(m, now) !== 'ended');
  return (
    <Glass as="section" className="p-3 sm:p-4" aria-label="Schedule">
      <div className="mb-2 flex items-center gap-2 px-1">
        <CalendarClock size={14} className="text-orv-text2" aria-hidden />
        <Label>Schedule</Label>
        {ahead.length ? <span className="tabular text-caption text-orv-text2">{ahead.length}</span> : null}
        {!ahead.length && ended.length ? (
          <span className="text-caption text-orv-text2">That’s every meeting for the day.</span>
        ) : null}
      </div>
      <div className="px-1">
        <AllDayChips allDay={allDay} holiday={holiday} onHide={() => void hide()} />
      </div>
      <ul className="flex flex-col gap-0.5">
        {ahead.map((m) => (
          <MeetingRow
            key={`${m.i.eventId}-${m.i.occurrence}`}
            m={m}
            now={now}
            onOpen={() => setDraft(draftFrom(events, m.i))}
            onFollowUp={onFollowUp}
          />
        ))}
      </ul>
      {ended.length ? (
        <button
          type="button"
          aria-expanded={showEnded}
          onClick={() => setShowEnded((v) => !v)}
          className="mt-1 flex items-center gap-1.5 px-1 py-1 text-callout font-medium text-orv-text2 hover:text-orv-text"
        >
          {showEnded ? <ChevronUp size={14} /> : <ChevronDown size={14} />} Earlier ({ended.length})
        </button>
      ) : null}
      {showEnded ? (
        <ul className="flex flex-col gap-0.5">
          {ended.map((m) => (
            <MeetingRow
              key={`${m.i.eventId}-${m.i.occurrence}`}
              m={m}
              now={now}
              onOpen={() => setDraft(draftFrom(events, m.i))}
              onFollowUp={onFollowUp}
            />
          ))}
        </ul>
      ) : null}
      <EventSheet draft={draft} onClose={() => setDraft(null)} />
    </Glass>
  );
}

/** The words under a meeting's title: its state when it matters, else its length and calendar. */
export function meetingStatus(m: Meeting, now: number): string | null {
  const st = stateAt(m, now);
  return st === 'now'
    ? `Now · ends in ${rel(m.end - now)}`
    : st === 'soon'
      ? `In ${rel(m.start - now)}`
      : st === 'ended'
        ? 'Ended'
        : null;
}

/** Join: accent fill when the meeting is close or on, a soft accent before that (spec 0012 M). */
export function JoinButton({ href, strong }: { href: string; strong: boolean }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-orv-sm px-3 text-[13px] font-semibold transition-[filter]',
        strong
          ? 'bg-orv-accent-fill text-orv-on-accent hover:brightness-110'
          : 'bg-orv-accent-soft text-orv-accent-ink hover:brightness-95',
      )}
    >
      <Video size={14} aria-hidden /> Join
    </a>
  );
}

/** A small menu for a row (⋯). */
export function RowMenu({
  label = 'More',
  items,
}: {
  label?: string;
  items: { label: string; run(): void; danger?: boolean }[];
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open]);
  return (
    <div className="relative">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="grid size-8 place-items-center rounded-orv-sm text-orv-text2 transition-colors hover:bg-orv-fill hover:text-orv-text"
      >
        <EllipsisVertical size={15} />
      </button>
      {open ? (
        <>
          <button
            type="button"
            aria-hidden
            tabIndex={-1}
            className="fixed inset-0 z-20 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div role="menu" className="glass-float absolute right-0 top-9 z-30 flex w-52 flex-col p-1">
            {items.map((it) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                className={cn(
                  'rounded-orv-sm px-3 py-2 text-left text-[14px] hover:bg-orv-fill',
                  it.danger && 'text-orv-danger',
                )}
                onClick={() => {
                  setOpen(false);
                  it.run();
                }}
              >
                {it.label}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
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
  onFollowUp(t: string): void;
}) {
  const st = stateAt(m, now);
  const join = m.event ? joinLink(m.event.location, m.event.notes) : joinLink(m.i.location ?? '', '');
  const status = meetingStatus(m, now);
  const live = st === 'soon' || st === 'now';
  return (
    <li
      className={cn(
        'relative flex items-center gap-3 rounded-orv-md border px-2 py-2 transition-colors',
        live ? 'border-orv-line bg-orv-raised' : 'border-transparent hover:bg-orv-fill',
        st === 'ended' && 'opacity-55',
      )}
    >
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <span className="flex w-16 shrink-0 flex-col whitespace-nowrap">
          <span className="tabular text-callout font-medium">{time(m.start)}</span>
          <span className="tabular text-caption text-orv-text2">{hm(Math.round((m.end - m.start) / 60_000))}</span>
        </span>
        <span aria-hidden className="h-9 w-1 shrink-0 rounded-full" style={{ background: m.colour }} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn('truncate text-[14px] font-medium', st === 'ended' && 'line-through')}>
            {m.i.title}
          </span>
          {status ? (
            <span
              className={cn(
                'flex items-center gap-1.5 text-callout',
                live ? 'font-medium text-orv-accent-ink' : 'text-orv-text2',
              )}
            >
              {st === 'now' ? <LiveDot /> : null}
              {status}
            </span>
          ) : m.event?.location && !join ? (
            <span className="truncate text-callout text-orv-text2">{m.event.location}</span>
          ) : null}
          {st === 'now' ? <MeetingProgress m={m} now={now} /> : null}
        </span>
      </button>
      {join && st !== 'ended' ? <JoinButton href={join} strong={st !== 'upcoming'} /> : null}
      <RowMenu
        items={[
          { label: 'Make a follow-up task', run: () => onFollowUp(`Follow up: ${m.i.title}`) },
          { label: 'Open the event', run: onOpen },
        ]}
      />
    </li>
  );
}

/** A small pulsing dot for "now" (still under reduce-motion). */
export function LiveDot() {
  return (
    <span className="relative flex size-2">
      <span className="absolute inline-flex size-full animate-ping rounded-full bg-orv-accent-fill opacity-50 motion-reduce:hidden" />
      <span className="relative inline-flex size-2 rounded-full bg-orv-accent-fill" />
    </span>
  );
}

/** How far into a meeting we are. */
export function MeetingProgress({ m, now }: { m: Pick<Meeting, 'start' | 'end' | 'colour'>; now: number }) {
  return (
    <span className="mt-1.5 block h-[3px] overflow-hidden rounded-full bg-orv-fill">
      <span
        className="block h-full rounded-full transition-[width] duration-1000"
        style={{
          width: `${Math.min(100, ((now - m.start) / (m.end - m.start)) * 100)}%`,
          background: m.colour,
        }}
      />
    </span>
  );
}

/** On the board: what's on now and the next two. */
export function ScheduleStrip({ day }: { day?: string }) {
  const { timed } = useDayMeetings(day ?? localDay(new Date()));
  const now = useNow();
  const ahead = timed.filter((m) => stateAt(m, now) !== 'ended').slice(0, 3);
  if (!ahead.length) return null;
  return (
    <div className="flex gap-2 overflow-x-auto pb-1" aria-label="Schedule">
      {ahead.map((m) => (
        <div
          key={`${m.i.eventId}-${m.i.occurrence}`}
          className="flex shrink-0 items-center gap-2.5 rounded-orv-md border border-orv-line bg-orv-surface px-3 py-2 shadow-orv-sm"
        >
          <span aria-hidden className="h-7 w-1 rounded-full" style={{ background: m.colour }} />
          <span className="flex flex-col">
            <span className="max-w-48 truncate text-[13px] font-medium">{m.i.title}</span>
            <span className="tabular text-caption text-orv-text2">
              {stateAt(m, now) === 'now'
                ? `Now · ${rel(m.end - now)} left`
                : `${time(m.start)} · ${hm(Math.round((m.end - m.start) / 60_000))}`}
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}
