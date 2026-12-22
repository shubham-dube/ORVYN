'use client';

import type { AttentionItem, HomeView } from '@orvyn/contracts';
import { expandEvents } from '@orvyn/today-plan';
import {
  ArrowDownToLine,
  ArrowRight,
  CalendarClock,
  CheckCheck,
  CircleDollarSign,
  FileClock,
  GitPullRequest,
  Hand,
  ListTodo,
  Mail,
  Rocket,
  Sparkles,
  Video,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { SkyIcon } from '@/components/brief';
import { MailRow } from '@/components/inbox';
import { Glass, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useTodayMaybe } from '@/lib/today';

/** Home (spec 0017 A): everything the server knows in one call. */
export function useHome() {
  const [home, setHome] = useState<HomeView | null>(null);
  const load = useCallback(() => api<HomeView>('/home').then(setHome), []);
  useEffect(() => {
    void load().catch(() => undefined);
    const t = setInterval(() => void load().catch(() => undefined), 5 * 60_000);
    return () => clearInterval(t);
  }, [load]);
  return { home, reload: load };
}

const hm = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const mins = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60 ? `${m % 60}m` : ''}`.trim() : `${m} min`;
};
const joinUrl = (s: string) =>
  /https:\/\/(meet\.google\.com|[\w.-]*zoom\.us|teams\.microsoft\.com|teams\.live\.com)\/\S+/i.exec(s)?.[0] ??
  null;

/** The top (WebHome board): the date and time, the greeting, one line built from what is known, the weather. */
export function HomeHero({ now, first, home }: { now: Date; first: string; home: HomeView | null }) {
  const h = now.getHours();
  const hello =
    h < 5
      ? 'Good night'
      : h < 12
        ? 'Good morning'
        : h < 17
          ? 'Good afternoon'
          : h < 22
            ? 'Good evening'
            : 'Good night';
  const w = home?.brief?.weather;
  const today = useTodayMaybe();
  const summary = useMemo(() => {
    const parts: ReactNode[] = [];
    const needs = home?.needsYou.length ?? 0;
    if (needs)
      parts.push(
        <span key="n" className="font-medium text-orv-text">
          {needs === 1 ? '1 thing needs you' : `${needs} things need you`}
        </span>,
      );
    if (today?.ready) {
      const day = new Date(now);
      day.setHours(0, 0, 0, 0);
      const end = day.getTime() + 86_400_000;
      const left = today.tasks.filter((t) => {
        if (t.completedAt) return false;
        const at = t.scheduledStart ?? t.dueAt;
        const d = at ? Date.parse(at) : t.dueDate ? Date.parse(`${t.dueDate}T12:00:00`) : null;
        return d !== null && d < end;
      }).length;
      parts.push(
        <span key="t">
          {left ? `${left} ${left === 1 ? 'task' : 'tasks'} left today` : 'no tasks left today'}
        </span>,
      );
      const hidden = new Set(today.calendars.filter((c) => !c.visible).map((c) => c.id));
      const next = expandEvents(today.events, now, new Date(end), hidden).find(
        (e) => !e.allDay && e.start && Date.parse(e.start) > now.getTime(),
      );
      if (next?.start)
        parts.push(
          <span key="e">
            next: <span className="font-medium text-orv-text">{next.title}</span> in{' '}
            {mins(Date.parse(next.start) - now.getTime())}
          </span>,
        );
    }
    return parts;
  }, [home, today, now]);
  return (
    <header className="flex flex-wrap items-end justify-between gap-5 pt-1">
      <div className="flex min-w-0 max-w-3xl flex-col gap-2">
        <p className="text-[14px] font-medium text-orv-text2">
          {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} ·{' '}
          <span className="tabular">{hm(now)}</span>
        </p>
        <h1 className="text-[34px] font-semibold leading-[1.1] tracking-[-0.03em] md:text-display">
          {hello}
          {first ? `, ${first}` : ''}
        </h1>
        {summary.length ? (
          <p className="text-[16px] leading-relaxed text-orv-text2 md:text-[17px]">
            {summary.map((x, i) => (
              <span key={i}>
                {i ? (i === summary.length - 1 ? ', and ' : ', ') : ''}
                {x}
              </span>
            ))}
            .
          </p>
        ) : null}
        {home?.brief?.line ? (
          <Link
            href="/brief"
            className="flex max-w-2xl items-start gap-2 text-[14px] leading-relaxed text-orv-text2 hover:text-orv-text"
          >
            <Sparkles size={15} className="mt-0.5 shrink-0 text-orv-accent-fill" aria-hidden />
            <span>{home.brief.line}</span>
          </Link>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {w ? (
          <span className="inline-flex h-10 items-center gap-1.5 rounded-orv-md border border-orv-line bg-orv-surface px-3 text-[13px] shadow-orv-sm">
            <SkyIcon code={w.code} size={16} className="text-orv-warning" />
            <span className="tabular font-semibold">{w.now ?? w.high}°</span>
            <span className="text-orv-text2">
              {w.sky} · {w.place}
            </span>
          </span>
        ) : null}
        <Link
          href="/brief"
          className="inline-flex h-10 items-center gap-2 rounded-orv-md border border-orv-line bg-orv-surface px-3.5 text-[14px] font-medium shadow-orv-sm transition-colors hover:border-orv-line-strong"
        >
          <Sparkles size={16} className="text-orv-accent-fill" aria-hidden /> Read my brief
        </Link>
      </div>
    </header>
  );
}

/** "Your day" (WebHome board): today's events on a 6 am – midnight ribbon, the past dimmed, a now line. */
export function DayRibbon({ now }: { now: Date }) {
  const today = useTodayMaybe();
  const [track, setTrack] = useState(0);
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setTrack(e?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const v = useMemo(() => {
    if (!today?.ready) return null;
    const d0 = new Date(now);
    d0.setHours(0, 0, 0, 0);
    const d1 = new Date(d0.getTime() + 86_400_000);
    const hidden = new Set(today.calendars.filter((c) => !c.visible).map((c) => c.id));
    const colour = new Map(today.calendars.map((c) => [c.id, c.colour]));
    const ev = expandEvents(today.events, d0, d1, hidden)
      .filter((e) => !e.allDay && e.start && e.end)
      .map((e) => ({
        key: `${e.eventId}-${e.occurrence}`,
        title: e.title,
        s: Date.parse(e.start!),
        e: Date.parse(e.end!),
        hue: `var(--orv-label-${colour.get(e.calendarId ?? '') ?? 'sky'})`,
      }))
      .sort((a, b) => a.s - b.s);
    return { ev, d0: d0.getTime() };
  }, [today, now]);
  if (!v || !v.ev.length) return null;
  const FROM = 6;
  const SPAN = 18; // 6 am → midnight
  const pos = (t: number) => Math.min(100, Math.max(0, (((t - v.d0) / 3_600_000 - FROM) / SPAN) * 100));
  const nowPct = pos(now.getTime());
  const booked = v.ev.reduce((m, x) => m + (x.e - x.s), 0) / 60_000;
  const next = v.ev.find((x) => x.s > now.getTime());
  return (
    <section aria-label="Your day" className="card flex flex-col gap-3 px-5 pb-3.5 pt-4">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className="text-[15px] font-semibold">Your day</h2>
        <span className="tabular text-callout text-orv-text2">
          {v.ev.length} {v.ev.length === 1 ? 'event' : 'events'} · {mins(booked * 60_000)} booked
          {next ? (
            <>
              {' '}
              · next: <span className="font-medium text-orv-text">{next.title}</span> in{' '}
              {mins(next.s - now.getTime())}
            </>
          ) : null}
        </span>
      </div>
      {/* a band on top holds the now marker, so it never sits on an event's title */}
      <div ref={measure} className="relative h-[84px] overflow-hidden rounded-orv-md bg-orv-sunken">
        <div aria-hidden className="absolute inset-y-0 left-0 bg-orv-fill" style={{ width: `${nowPct}%` }} />
        {v.ev.map((x) => {
          // a block too narrow to read is a coloured sliver: its title would only show as "Lu…" (the tooltip names it)
          const roomy = ((pos(x.e) - pos(x.s)) / 100) * track >= 72;
          return (
            <div
              key={x.key}
              title={`${x.title} · ${hm(new Date(x.s))}`}
              className={cn(
                'absolute bottom-2.5 top-[26px] flex flex-col justify-center gap-px overflow-hidden rounded-orv-sm',
                roomy ? 'px-2' : '',
              )}
              style={{
                left: `${pos(x.s)}%`,
                width: `max(6px, calc(${pos(x.e) - pos(x.s)}% - 2px))`,
                background: `color-mix(in srgb, ${x.hue} var(--orv-tile-mix), var(--orv-surface))`,
                borderLeft: `3px solid ${x.hue}`,
                opacity: x.e < now.getTime() ? 0.6 : 1,
              }}
            >
              {roomy ? (
                <>
                  <span className="truncate text-caption font-semibold">{x.title}</span>
                  <span className="tabular truncate text-[11px] text-orv-text2">{hm(new Date(x.s))}</span>
                </>
              ) : null}
            </div>
          );
        })}
        {nowPct > 0 && nowPct < 100 ? (
          <>
            <div
              aria-hidden
              className="absolute bottom-0 top-[18px] w-0.5 -translate-x-1/2 bg-orv-accent-fill"
              style={{ left: `${nowPct}%` }}
            />
            <span
              className="tabular absolute top-1.5 -translate-x-1/2 rounded-orv-full bg-orv-accent-fill px-1.5 text-[11px] font-semibold leading-[16px] text-orv-on-accent"
              style={{ left: `${nowPct}%` }}
            >
              {hm(now)}
            </span>
          </>
        ) : null}
      </div>
      <div aria-hidden className="tabular flex justify-between text-[11px] text-orv-text2">
        <span>6 am</span>
        <span>9</span>
        <span>12 pm</span>
        <span>3</span>
        <span>6 pm</span>
        <span>9</span>
        <span>12 am</span>
      </div>
    </section>
  );
}

/** What's on now (with time left), or the next thing with a countdown — and Join when it has a link. */
export function NowNext({ now }: { now: Date }) {
  const today = useTodayMaybe();
  const v = useMemo(() => {
    if (!today?.ready) return null;
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start.getTime() + 86_400_000);
    const hidden = new Set(today.calendars.filter((c) => !c.visible).map((c) => c.id));
    const ev = expandEvents(today.events, start, end, hidden).filter((e) => !e.allDay && e.start && e.end);
    const t = now.getTime();
    const current = ev.find((e) => Date.parse(e.start!) <= t && Date.parse(e.end!) > t) ?? null;
    const next = ev.find((e) => Date.parse(e.start!) > t) ?? null;
    const task = today.tasks
      .filter((x) => !x.completedAt && (x.scheduledStart ?? x.dueAt))
      .map((x) => ({ x, at: Date.parse((x.scheduledStart ?? x.dueAt)!) }))
      .filter(({ at }) => at > t && at < end.getTime())
      .sort((a, b) => a.at - b.at)[0];
    return { current, next, task };
  }, [today, now]);
  if (!v || (!v.current && !v.next && !v.task)) return null;
  const tile = (
    label: string,
    title: string,
    sub: string,
    tone: 'live' | 'next' | 'task',
    link: string | null,
  ) => (
    <div
      className={cn(
        'relative flex min-w-0 flex-1 items-center gap-3 overflow-hidden rounded-orv-lg px-4 py-3',
        tone === 'live'
          ? 'border border-orv-line bg-orv-surface shadow-orv'
          : 'border border-orv-line bg-orv-surface shadow-orv',
      )}
    >
      <span
        className={cn(
          'grid h-10 w-10 shrink-0 place-items-center rounded-orv-sm',
          tone === 'live'
            ? 'bg-orv-success-soft text-orv-success'
            : tone === 'next'
              ? 'bg-orv-accent-soft text-orv-accent-ink'
              : 'bg-orv-sunken text-orv-text2',
        )}
      >
        {tone === 'task' ? <ListTodo size={18} /> : <CalendarClock size={18} />}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            'flex items-center gap-1.5 text-label uppercase',
            tone === 'live' ? 'text-orv-success' : 'text-orv-text2',
          )}
        >
          {tone === 'live' ? (
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-orv-success" />
          ) : null}
          {label}
        </span>
        <span className="block truncate text-[15px] font-semibold">{title}</span>
        <span className="block truncate text-[12.5px] text-orv-text2">{sub}</span>
      </span>
      {link ? (
        <a href={link} target="_blank" rel="noreferrer">
          <Button size="sm" variant="primary">
            <Video size={14} /> Join
          </Button>
        </a>
      ) : null}
    </div>
  );
  return (
    <section aria-label="Now and next" className="flex flex-col gap-2 sm:flex-row">
      {v.current
        ? tile(
            'Now',
            v.current.title,
            `ends in ${mins(Date.parse(v.current.end!) - now.getTime())}${v.current.location ? ` · ${v.current.location}` : ''}`,
            'live',
            joinUrl(v.current.location),
          )
        : null}
      {v.next
        ? tile(
            Date.parse(v.next.start!) - now.getTime() < 15 * 60_000 ? 'Starting soon' : 'Next',
            v.next.title,
            `${hm(new Date(v.next.start!))} · in ${mins(Date.parse(v.next.start!) - now.getTime())}`,
            'next',
            Date.parse(v.next.start!) - now.getTime() < 30 * 60_000 ? joinUrl(v.next.location) : null,
          )
        : null}
      {!v.current && v.task
        ? tile(
            'Next task',
            v.task.x.title,
            `${hm(new Date(v.task.at))} · in ${mins(v.task.at - now.getTime())}`,
            'task',
            null,
          )
        : null}
    </section>
  );
}

const KIND_ICON: Record<AttentionItem['kind'], ReactNode> = {
  mail: <Mail size={16} />,
  ipo: <Rocket size={16} />,
  review: <GitPullRequest size={16} />,
  due: <CircleDollarSign size={16} />,
  payments: <Wallet size={16} />,
  overdue: <ListTodo size={16} />,
  expiring: <FileClock size={16} />,
  drop: <ArrowDownToLine size={16} />,
};

/** One ranked list of what waits on me, across every module, each with one tap to act. */
export function NeedsYou({ home, reload }: { home: HomeView | null; reload(): void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  if (!home) return <Glass level="pane" className="skeleton h-40" />;
  const items = home.needsYou;
  const act = async (i: AttentionItem) => {
    setBusy(i.id);
    try {
      if (i.kind === 'mail' && i.act?.kind === 'done') {
        await api(`/inbox/items/${i.id.slice(5)}/act`, { method: 'POST', body: { action: 'done' } });
      } else if (i.kind === 'ipo') {
        const decision = i.act?.kind === 'apply' ? 'applying' : 'applied';
        await api(`/ipo/issues/${i.id.slice(4)}/decision`, { method: 'PUT', body: { decision } });
        toast({ title: decision === 'applying' ? 'Added to Today' : 'Marked applied', tone: 'success' });
      }
      reload();
    } finally {
      setBusy(null);
    }
  };
  return (
    <Glass level="pane" as="section" aria-label="Needs you" className="flex flex-col gap-1 p-5">
      <div className="flex items-center gap-2 px-1 pb-1">
        <span className="grid size-[26px] shrink-0 place-items-center rounded-orv-sm bg-orv-accent-soft text-orv-accent-ink">
          <Hand size={15} aria-hidden />
        </span>
        <h2 className="flex-1 text-[15px] font-semibold">Needs you</h2>
        {items.length ? (
          <span className="tabular text-caption text-orv-text2">
            {items.filter((i) => i.urgency === 0).length
              ? `${items.filter((i) => i.urgency === 0).length} today`
              : `${items.length} waiting`}
          </span>
        ) : null}
      </div>
      {!items.length ? (
        <div className="flex items-center gap-3 rounded-orv-md bg-orv-success-soft px-4 py-4">
          <CheckCheck size={20} className="text-orv-success" />
          <p className="text-[14px]">Nothing is waiting on you. Enjoy the quiet.</p>
        </div>
      ) : (
        <ul className="flex flex-col">
          {items.map((i) => {
            const inner = (
              <>
                <span
                  aria-hidden
                  className={cn(
                    'absolute bottom-2.5 left-0 top-2.5 w-1 rounded-full',
                    i.urgency === 0 ? 'bg-orv-danger' : i.urgency === 1 ? 'bg-orv-warning' : 'bg-orv-line',
                  )}
                />
                <span
                  className={cn(
                    'grid h-9 w-9 shrink-0 place-items-center rounded-orv-sm',
                    i.urgency === 0
                      ? 'bg-orv-danger-soft text-orv-danger'
                      : i.urgency === 1
                        ? 'bg-orv-warning-soft text-orv-warning'
                        : 'bg-orv-sunken text-orv-text2',
                  )}
                >
                  {KIND_ICON[i.kind]}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold">{i.title}</span>
                  <span className="block truncate text-[12.5px] text-orv-text2">{i.line}</span>
                </span>
              </>
            );
            return (
              <li
                key={i.id}
                className="group relative flex items-center gap-3 rounded-orv-md py-2.5 pl-3 pr-1 hover:bg-orv-fill"
              >
                {i.url ? (
                  <a
                    href={i.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex min-w-0 flex-1 items-center gap-3"
                  >
                    {inner}
                  </a>
                ) : (
                  <Link href={i.href} className="flex min-w-0 flex-1 items-center gap-3">
                    {inner}
                  </Link>
                )}
                {i.act && i.act.kind !== 'open' ? (
                  <Button
                    size="sm"
                    variant={i.act.kind === 'apply' ? 'primary' : 'ghost'}
                    loading={busy === i.id}
                    onClick={() => void act(i)}
                  >
                    {i.act.kind === 'apply' ? <Hand size={13} /> : <CheckCheck size={13} />} {i.act.label}
                  </Button>
                ) : (
                  <Link
                    href={i.href}
                    aria-label={`Open ${i.title}`}
                    className="grid size-8 place-items-center rounded-orv-sm text-orv-text3 group-hover:text-orv-text"
                  >
                    <ArrowRight size={15} />
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {home.more ? <p className="px-2 pt-1 text-[12px] text-orv-text2">and {home.more} more</p> : null}
    </Glass>
  );
}

/** The top of the smart inbox: the catch-up and the three that matter most. */
export function InboxPreview({ home, reload }: { home: HomeView | null; reload(): void }) {
  const ib = home?.inbox;
  if (!ib) return null;
  return (
    <Glass level="pane" as="section" aria-label="Mail" className="flex flex-col gap-1 p-4">
      <div className="flex items-center gap-2 px-1">
        <span data-module="mail" className="tile size-[26px] !rounded-orv-sm">
          <Mail size={15} aria-hidden />
        </span>
        <h2 className="flex-1 text-[15px] font-semibold">Mail that matters</h2>
        <Link href="/mail" className="text-callout text-orv-text2 hover:text-orv-text">
          {ib.important} important →
        </Link>
      </div>
      {ib.catchUp ? (
        <p className="mx-1 mt-1 flex items-start gap-1.5 rounded-orv-sm bg-orv-tile px-3 py-2 text-[13.5px] leading-relaxed">
          <Sparkles size={13} className="mt-1 shrink-0 text-orv-accent-fill" /> {ib.catchUp}
        </p>
      ) : null}
      <div className="flex flex-col">
        {ib.top.map((m) => (
          <MailRow
            key={m.id}
            m={m}
            accounts={[...new Set(ib.top.map((x) => x.account))]}
            onChanged={reload}
            compact
          />
        ))}
      </div>
    </Glass>
  );
}

/** Open IPOs with their countdown, and the markets. */
export function LiveCard({ home }: { home: HomeView | null }) {
  if (!home || (!home.ipos.length && !home.markets.length)) return null;
  const today = new Date().toLocaleDateString('en-CA');
  return (
    <Glass level="pane" as="section" aria-label="Live" className="flex flex-col gap-3 p-4">
      <div className="flex items-center gap-2 px-1">
        <span data-module="ipo" className="tile size-[26px] !rounded-orv-sm">
          <Rocket size={15} aria-hidden />
        </span>
        <h2 className="flex-1 text-[15px] font-semibold">Live</h2>
        <Link href="/ipo" className="text-callout text-orv-text2 hover:text-orv-text">
          IPO desk →
        </Link>
      </div>
      {home.markets.length ? (
        <div className="grid grid-cols-2 gap-2">
          {home.markets.map((m) => (
            <div key={m.name} className="rounded-orv-md bg-orv-fill/60 px-3 py-2">
              <p className="text-[11.5px] text-orv-text2">{m.name}</p>
              <p className="text-[15px] font-semibold tabular-nums">{m.last.toLocaleString('en-IN')}</p>
              <p
                className={cn(
                  'text-[12px] font-medium tabular-nums',
                  m.changePct >= 0 ? 'text-orv-success' : 'text-orv-danger',
                )}
              >
                {m.changePct >= 0 ? '▲' : '▼'} {Math.abs(m.changePct).toFixed(2)}%
              </p>
            </div>
          ))}
        </div>
      ) : null}
      {home.ipos.map((i) => (
        <Link
          key={i.id}
          href={`/ipo/${i.id}`}
          className="flex items-center gap-3 rounded-orv-md px-1 py-1 hover:bg-orv-fill/60"
        >
          {i.logo ? (
            <img
              src={i.logo}
              alt=""
              referrerPolicy="no-referrer"
              className="h-9 w-9 shrink-0 rounded-orv-sm border border-orv-line bg-orv-surface object-contain p-0.5"
            />
          ) : (
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-orv-sm bg-orv-accent-soft font-semibold text-orv-accent-ink">
              {i.name[0]}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-medium">{i.name}</span>
            <span className="block text-[12px] text-orv-text2">
              {i.closeDate === today
                ? 'Last day · 5 pm'
                : i.closeDate
                  ? `Closes ${new Date(`${i.closeDate}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' })}`
                  : 'Open'}
              {i.gmpPct !== null ? ` · GMP ${i.gmpPct.toFixed(0)}%` : ''}
              {i.decision === 'applying' ? ' · you’ll apply' : i.decision === 'applied' ? ' · applied' : ''}
            </span>
          </span>
          {i.closeDate === today ? (
            <span className="h-2 w-2 animate-pulse rounded-full bg-orv-danger" />
          ) : null}
        </Link>
      ))}
    </Glass>
  );
}
