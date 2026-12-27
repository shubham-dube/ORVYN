'use client';

import type { DashIpoRow, DashNeed, HomeDash, HomeView } from '@orvyn/contracts';
import Link from 'next/link';
import { type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Avatar } from '@/components/ui/bits';
import { useTheme } from '@/components/theme-provider';
import { companyLetters, personColour } from '@/lib/ipo-look';
import { useSession } from '@/lib/session';
import { useShell } from '@/lib/shell';
import type { NeedsApi } from './data';
import { Ic, type IconName, skyIcon } from './icons';
import { chart, doFirst, hhmm, inr, left, phoneMeta, short, span } from './words';

/** The parts of the dashboard (spec 0038), sizes from its canvas; colours come from the place each part is about. */

export const cols = (n: number) => ({ '--span': n }) as React.CSSProperties;

// ------------------------------------------------------------------ the header

export function Top({ v }: { v: HomeView }) {
  const { me } = useSession();
  const { mode, setPreference } = useTheme();
  const shell = useShell();
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const away = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node))
        setMenu(false);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', away);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', away);
    };
  }, [menu]);
  const w = v.weather;
  const d = v.dash;
  const warm = w ? (v.evening ? (w.now ?? w.low) : (w.now ?? w.high)) : null;
  const night = d.nowMin >= 19 * 60 || d.nowMin < 6 * 60;
  const row =
    'flex h-9 w-full items-center gap-3 rounded-orv-sm px-3 text-left text-[14px] hover:bg-orv-fill';
  return (
    <header className="hd-top">
      <div className="min-w-0 flex-[1_1_180px]">
        <div className="hd-k">
          {d.date}
          {v.evening ? ` · ${hhmm(d.nowMin)}` : ''}
        </div>
        <h1>{d.hello}</h1>
      </div>
      <button type="button" className="hd-box hd-find" onClick={shell.openCommand}>
        <Ic name="search" />
        <span className="flex-1">Add, ask or find</span>
        <kbd>⌘K</kbd>
      </button>
      {w && warm !== null ? (
        <span
          className="hd-box gap-2 px-3 font-medium max-md:rounded-full"
          title={`${w.sky} in ${w.place}`}
          data-module="today"
        >
          <span className="hd-tint">
            <Ic name={skyIcon(w.code, night)} size={18} width={1.75} />
          </span>
          {Math.round(warm)}°<span className="hd-k hd-wide">{d.rainAt ? `rain ${d.rainAt}` : w.sky}</span>
        </span>
      ) : !w && !v.stale.includes('weather') ? (
        <Link href="/settings#morning" className="hd-box gap-2 px-3 hd-k max-md:rounded-full">
          <Ic name="cloud" size={18} width={1.75} /> <span className="hd-wide">Add your city</span>
          <span className="md:hidden">City</span>
        </Link>
      ) : null}
      <button
        type="button"
        className="hd-box hd-look w-10 justify-center text-orv-text3"
        aria-label={mode === 'dark' ? 'Light mode' : 'Dark mode'}
        onClick={() => setPreference(mode === 'dark' ? 'light' : 'dark')}
      >
        <Ic name={mode === 'dark' ? 'sun' : 'moon'} size={17} width={1.75} />
      </button>
      <div ref={box} className="relative">
        <button
          type="button"
          aria-label={shell.unread ? `Account, ${shell.unread} unread` : 'Account'}
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu((x) => !x)}
          className="relative block rounded-full"
        >
          <Avatar name={me?.name || me?.email || '?'} src={me?.avatarUrl} size={40} />
          {shell.unread ? (
            <span
              aria-hidden
              className="absolute right-0 top-0 size-2.5 rounded-full border-2 border-orv-bg bg-orv-danger"
            />
          ) : null}
        </button>
        {menu ? (
          <div
            role="menu"
            aria-label="Account"
            className="glass-float absolute right-0 top-12 z-50 flex w-56 flex-col p-1.5"
          >
            <button
              type="button"
              role="menuitem"
              className={row}
              onClick={() => {
                setMenu(false);
                shell.openBell();
              }}
            >
              <span className="flex-1">Notifications</span>
              {shell.unread ? <span className="hd-note text-orv-danger">{shell.unread}</span> : null}
            </button>
            {shell.more.map((p) => (
              <Link key={p.href} role="menuitem" href={p.href} className={row}>
                {p.label}
              </Link>
            ))}
          </div>
        ) : null}
      </div>
    </header>
  );
}

// ------------------------------------------------------------------ the four at the top

const Head = ({ k, children }: { k: string; children?: ReactNode }) => (
  <div className="flex items-center justify-between gap-2">
    <span className="hd-k hd-cut">{k}</span>
    {children}
  </div>
);

export function Safe({ s, month }: { s: NonNullable<HomeDash['safe']>; month: number }) {
  const over = s.allowMinor !== null && s.spentMinor > s.allowMinor;
  return (
    <section className="hd-c hd-s3 hd-stat" data-module="money" aria-label="Safe to spend">
      <Head k={s.allowMinor === null ? 'Spent today' : 'Safe to spend today'}>
        <Link href="/money" aria-label="Open Money" className="hd-tile hd-wide !size-[26px] !rounded-[8px]">
          <Ic name="money" size={14} />
        </Link>
      </Head>
      <div className="hd-big">{inr(s.allowMinor === null ? s.spentMinor : Math.max(0, s.allowMinor))}</div>
      <div className="hd-bar">
        <span
          style={{
            width: `${s.allowMinor ? Math.min(100, (s.spentMinor / s.allowMinor) * 100) : over ? 100 : 0}%`,
            ...(over ? { background: 'var(--orv-warning)' } : {}),
          }}
        />
      </div>
      <div className="hd-k mt-2 max-md:mt-1.5" data-tone={over ? 'warn' : undefined}>
        {s.allowMinor === null
          ? `${short(month)} this month`
          : `${inr(s.spentMinor)} spent${over ? `, ${short(s.spentMinor - s.allowMinor)} over` : ''}`}
      </div>
    </section>
  );
}

/** The evening's: what went today, against what it could take. */
export function Spent({ s }: { s: NonNullable<HomeDash['safe']> }) {
  const under = s.allowMinor === null ? null : s.allowMinor - s.spentMinor;
  return (
    <section className="hd-c hd-s3 hd-stat" data-module="money" aria-label="Spent today">
      <Head k="Spent today" />
      <div className="hd-big">{inr(s.spentMinor)}</div>
      <div className="hd-bar">
        <span
          style={{
            width: `${s.allowMinor ? Math.min(100, (s.spentMinor / s.allowMinor) * 100) : 0}%`,
            ...(under !== null && under < 0 ? { background: 'var(--orv-warning)' } : {}),
          }}
        />
      </div>
      <div
        className="hd-k mt-2 max-md:mt-1.5"
        data-tone={under === null ? undefined : under < 0 ? 'warn' : 'good'}
      >
        {under === null ? 'No budget set' : under < 0 ? `${inr(-under)} over` : `${inr(under)} under`}
      </div>
    </section>
  );
}

export function Next({ n, now }: { n: NonNullable<HomeDash['next']>; now: number }) {
  const e = n.event && (n.event.day === 1 || n.event.endMin > now) ? n.event : null;
  const on = !!e && e.day === 0 && e.startMin <= now;
  const faces = e?.people ?? [];
  return (
    <section className="hd-c hd-s3 hd-stat flex flex-col" data-module="today" aria-label="Next meeting">
      <Head
        k={
          !e
            ? 'Next'
            : on
              ? `Now · till ${hhmm(e.endMin)}`
              : `${e.day ? 'Tomorrow' : 'Next'} · ${hhmm(e.startMin)}`
        }
      >
        {e && !e.day ? (
          <span className="hd-note hd-tint whitespace-nowrap">
            {on ? `${left(e.endMin - now)} left` : `in ${left(e.startMin - now)}`}
          </span>
        ) : null}
      </Head>
      <div className="hd-cut mb-0.5 mt-2.5 text-[17px] font-semibold max-md:text-[15px]" title={e?.title}>
        {e ? e.title : 'Nothing planned'}
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        {faces.length ? (
          <div className="flex pl-1.5" title={faces.join(', ')}>
            {faces.slice(0, faces.length > 4 ? 3 : 4).map((p) => (
              <Face key={p} name={p} size={24} ring />
            ))}
            {faces.length > 4 ? (
              <span className="hd-face -ml-1.5 size-6 border-2 border-orv-surface bg-orv-text3 text-[10px]">
                +{faces.length - 3}
              </span>
            ) : null}
          </div>
        ) : (
          <span className="hd-k hd-cut">
            {e ? e.where || span(e.endMin - e.startMin) : `${span(n.freeMin)} free today`}
          </span>
        )}
        {e?.joinUrl ? (
          <a className="hd-pill p" href={e.joinUrl} target="_blank" rel="noreferrer">
            Join
          </a>
        ) : (
          <Link className="hd-pill" href="/today">
            {e ? 'Open' : 'Plan'}
          </Link>
        )}
      </div>
    </section>
  );
}

const Face = ({ name, size, ring, two }: { name: string; size: number; ring?: boolean; two?: boolean }) => (
  <span
    aria-hidden
    className={ring ? 'hd-face -ml-1.5 border-2 border-orv-surface' : 'hd-face'}
    style={{ width: size, height: size, background: personColour(name), fontSize: two ? 11 : 10 }}
  >
    {two ? companyLetters(name) : name.trim().charAt(0).toUpperCase()}
  </span>
);

export function Ring({ done, total, size = 64 }: { done: number; total: number; size?: number }) {
  const C = 2 * Math.PI * 26;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label={`${done} of ${total} tasks done`}
      style={{ flex: 'none' }}
    >
      <circle cx="32" cy="32" r="26" fill="none" stroke="var(--orv-sunken)" strokeWidth="7" />
      {done ? (
        <circle
          cx="32"
          cy="32"
          r="26"
          fill="none"
          stroke="var(--orv-accent)"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={`${((C * done) / Math.max(1, total)).toFixed(1)} ${C.toFixed(1)}`}
          transform="rotate(-90 32 32)"
          style={{ transition: 'stroke-dasharray 500ms var(--orv-ease-out)' }}
        />
      ) : null}
      <text x="32" y="37" textAnchor="middle" fontSize="15" fontWeight="600" fill="var(--orv-text)">
        {total ? `${done}/${total}` : '0'}
      </text>
    </svg>
  );
}

export function Tasks({ done, total, overdue }: { done: number; total: number; overdue: number }) {
  const n = total - done;
  return (
    <section
      className="hd-c hd-s3 hd-stat flex items-center gap-3.5 max-md:gap-2.5"
      data-module="today"
      aria-label="Tasks today"
    >
      <Ring done={done} total={total} />
      <div className="min-w-0">
        <div className="hd-k">Tasks today</div>
        <div className="my-1 text-[17px] font-semibold max-md:text-[15px]">
          {!total ? 'None due' : n ? `${n} to go` : 'All done'}
        </div>
        {overdue ? (
          <div className="text-[12px] text-orv-warning">{overdue} overdue</div>
        ) : (
          <div className="hd-k">{total ? 'on time' : 'a clear day'}</div>
        )}
      </div>
    </section>
  );
}

export function Closing({ i, now }: { i: NonNullable<HomeDash['ipo']>; now: number }) {
  const parts = Math.min(12, i.of);
  return (
    <Link
      href={`/ipo/${i.id}`}
      className="hd-c hd-s3 hd-stat block"
      data-module="ipo"
      aria-label={`${i.name} closes ${i.closes}`}
    >
      <Head k={`${i.name} · closes ${i.closes}`}>
        {i.gmpPct !== null ? <span className="hd-note hd-tint">{pc(i.gmpPct)}</span> : null}
      </Head>
      <div className="hd-big">{i.closesMin > now ? left(i.closesMin - now) : 'Closed'}</div>
      <div className="flex gap-1">
        {Array.from({ length: parts }, (_, x) => (
          <span
            key={x}
            className="h-1.5 flex-1 rounded-full"
            style={{
              background:
                x < Math.round((i.applied / i.of) * parts) ? 'var(--orv-accent)' : 'var(--orv-sunken)',
            }}
          />
        ))}
      </div>
      <div className="hd-k mt-2 max-md:mt-1.5">
        {i.applied} of {i.of} applied
      </div>
    </Link>
  );
}

export function CardDue({ d }: { d: NonNullable<HomeDash['due']> }) {
  const days = d.days < 0 ? 'late' : d.days === 0 ? 'today' : d.days === 1 ? 'tomorrow' : `in ${d.days} days`;
  return (
    <Link
      href="/money/cards"
      className="hd-c hd-s3 hd-stat block"
      data-module="money"
      aria-label={`${d.name} due ${days}`}
    >
      <Head k="Card due">
        <span className="hd-note" data-tone={d.days <= 1 ? 'warn' : undefined}>
          {days}
        </span>
      </Head>
      <div className="hd-big">{inr(d.amountMinor)}</div>
      <div className="hd-bar">
        <span
          style={{
            width: `${Math.max(4, 100 - Math.min(14, Math.max(0, d.days)) * 7)}%`,
            background: 'var(--orv-warning)',
          }}
        />
      </div>
      <div className="hd-k hd-cut mt-2">{d.name}</div>
    </Link>
  );
}

export function Focus({ min, bars }: { min: number; bars?: number[] }) {
  return (
    <Link href="/day" className="hd-c hd-s3 hd-stat block" data-module="core" aria-label="Focus">
      <Head k="Focus" />
      <div className="hd-big">{left(min)}</div>
      {bars ? (
        <div className="flex h-[22px] items-end gap-0.5" aria-hidden>
          {bars.map((b, i) => (
            <span
              key={i}
              className="flex-1 rounded-[2px] bg-orv-accent"
              style={{ height: `${Math.max(12, b)}%`, opacity: b < 50 ? 0.5 : 1 }}
            />
          ))}
        </div>
      ) : (
        <div className="hd-bar">
          <span style={{ width: `${Math.min(100, (min / 360) * 100)}%` }} />
        </div>
      )}
      <div className="hd-k mt-2">on your PC</div>
    </Link>
  );
}

export const pc = (p: number) => {
  const a = Math.abs(p);
  return `${p < 0 ? '−' : '+'}${a >= 10 || Number.isInteger(a) ? Math.round(a) : a.toFixed(1)}%`;
};

// ------------------------------------------------------------------ your day

export function DayLine({
  l,
  now,
  narrow,
}: {
  l: NonNullable<HomeDash['line']>;
  now: number;
  narrow: boolean;
}) {
  // a phone shows eight hours of it, the past a quarter
  const len = narrow ? 480 : l.toMin - l.fromMin;
  const from = narrow ? Math.min(Math.max(l.fromMin, now - 130), l.toMin - len) : l.fromMin;
  const x = (m: number) => ((m - from) / len) * 100;
  const step = len > 960 ? 180 : 120;
  const first = Math.ceil((from - (narrow ? 0 : l.fromMin % 60)) / 60) * 60;
  const hours: number[] = [];
  for (let h = narrow && (first / 60) % 2 === 0 ? first + 60 : first; h <= from + len; h += step)
    hours.push(h);
  const at = Math.min(100, Math.max(0, x(now)));
  const block = (s: { id: string; title: string; startMin: number; endMin: number }, focus: boolean) => (
    <Link
      href="/today"
      key={`${s.id}-${s.startMin}`}
      title={`${s.title} · ${hhmm(s.startMin)}–${hhmm(s.endMin)}`}
      data-module="core"
      className={focus ? 'hd-block f' : 'hd-block'}
      style={{
        left: `${x(s.startMin)}%`,
        width: `max(10px, calc(${((s.endMin - s.startMin) / len) * 100}% - 3px))`,
        top: narrow ? (focus ? 40 : 12) : focus ? 46 : 16,
        ...(narrow ? { height: 24, padding: '0 6px', fontSize: 11 } : {}),
      }}
    >
      {s.title}
    </Link>
  );
  const seen = <T extends { startMin: number; endMin: number }>(s: T) =>
    s.endMin > from && s.startMin < from + len;
  const free = l.meets.length + l.focus.length === 0;
  return (
    <section className="hd-c px-[18px] pb-3 pt-3.5 max-md:px-3.5" aria-label="Your day">
      <div className="mb-2.5 flex items-center gap-3.5">
        <h2 className="hd-h">Your day</h2>
        <span className="hd-k max-md:ml-auto">
          {free ? 'all yours' : l.freeMin ? `${span(l.freeMin)} free` : 'no gaps left'}
        </span>
        <span className="hd-wide flex-1" />
        <span className="hd-k hd-wide flex gap-3">
          <span data-module="today">
            <span className="mr-[5px] inline-block size-2 rounded-[3px] bg-orv-accent" />
            Meet
          </span>
          <span data-module="core">
            <span className="mr-[5px] inline-block size-2 rounded-[3px] border-[1.5px] border-dashed border-orv-accent" />
            Focus
          </span>
        </span>
      </div>
      <div className="hd-line">
        <div className="hd-past" style={{ width: `${at}%` }} />
        {hours.map((h) => (
          <span key={h}>
            <span className="hd-tick" style={{ left: `${x(h)}%` }} />
            <span className="hd-hour" style={{ left: `${x(h)}%` }}>
              {String((h / 60) % 24).padStart(2, '0')}
            </span>
          </span>
        ))}
        {l.meets.filter(seen).map((s) => block(s, false))}
        {l.focus.filter(seen).map((s) => block(s, true))}
        {l.pins
          .filter((p) => p.atMin >= from && p.atMin <= from + len)
          .map((p) => (
            <Link
              key={p.kind}
              href={p.kind === 'ipo' ? '/ipo' : '/money/cards'}
              title={p.title}
              aria-label={p.title}
              data-module={p.kind === 'ipo' ? 'ipo' : 'money'}
              className="hd-pin"
              style={{ left: `${x(p.atMin)}%` }}
            >
              <span>
                <Ic name={p.kind === 'ipo' ? 'ipo' : 'money'} size={11} width={2.5} />
              </span>
            </Link>
          ))}
        {at > 0 && at < 100 ? (
          <>
            <div className="hd-now" style={{ left: `${at}%` }} />
            <div className="hd-chip" style={{ left: `${at}%` }}>
              {hhmm(now)}
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ needs you

const GROUPS = [
  ['all', 'All'],
  ['money', 'Money'],
  ['mail', 'Mail'],
  ['ipo', 'IPO'],
  ['docs', 'Docs'],
  ['work', 'Work'],
] as const;
const LOOK: Record<DashNeed['icon'], { icon: IconName; module: string }> = {
  mail: { icon: 'mail', module: 'mail' },
  money: { icon: 'money', module: 'money' },
  bill: { icon: 'bill', module: 'warn' },
  drop: { icon: 'drop', module: 'core' },
  people: { icon: 'people', module: 'ipo' },
  shield: { icon: 'shield', module: 'library' },
  ipo: { icon: 'ipo', module: 'ipo' },
  code: { icon: 'code', module: 'devices' },
  spark: { icon: 'spark', module: 'core' },
};
const SHOWN = 6;

export function Needs({ d, api, span: s }: { d: HomeDash; api: NeedsApi; span: number }) {
  const shell = useShell();
  const [filter, setFilter] = useState<string>('all');
  const [all, setAll] = useState(false);
  const root = useRef<HTMLElement>(null);
  const live = d.needs.filter((n) => !api.gone.has(n.id));
  const first = d.first && !api.gone.has(d.first.id) ? d.first : null;
  const count = (g: string) => (g === 'all' ? live.length : live.filter((n) => n.group === g).length);
  const g = filter !== 'all' && !count(filter) && first?.group !== filter ? 'all' : filter;
  const rows = live.filter((n) => g === 'all' || n.group === g);
  const top = first && (g === 'all' || g === first.group) ? first : null;
  const shown = all ? rows : rows.slice(0, SHOWN);
  const total = live.length + (first && !live.length ? 1 : 0);
  const slim = s < 6;

  const list = useRef({ shown, top, api });
  list.current = { shown, top, api };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement;
      if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"]')) return;
      const els = [...(root.current?.querySelectorAll<HTMLElement>('[data-need]') ?? [])];
      const at = els.findIndex((x) => x.contains(document.activeElement));
      const k = e.key.toLowerCase();
      const go = (i: number) => {
        els[i]?.focus();
        els[i]?.scrollIntoView({ block: 'nearest' });
      };
      const { shown: ns, top: tp, api: a } = list.current;
      const one = at < 0 ? null : [...(tp ? [tp] : []), ...ns].find((n) => n.id === els[at]!.dataset.need);
      if (k === 'j') go(Math.min(at + 1, els.length - 1));
      else if (k === 'k') go(Math.max(at - 1, 0));
      else if ((k === 'e' || k === 's') && one) {
        // the next row takes the place of the one that goes
        const after = els[at + 1] ?? els[at - 1];
        if (k === 's') void a.snooze(one);
        else void a.act(one, one.act, one.act?.suggestions?.[0]?.categoryId);
        after?.focus();
      } else if (k === 'enter' && one && t === els[at]) a.open(one);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const button = (n: DashNeed, look: string) =>
    n.act ? (
      <button type="button" className={`hd-pill ${look}`} onClick={() => void api.act(n)}>
        {n.act.label}
      </button>
    ) : (
      <button type="button" className="hd-pill" onClick={() => api.open(n)}>
        Open
      </button>
    );
  const words = (n: DashNeed) => (
    <button
      type="button"
      tabIndex={-1}
      className="min-w-0 flex-1 rounded-orv-xs text-left"
      onClick={() => api.open(n)}
    >
      <span className="hd-cut block font-medium">{n.title}</span>
      <span className="hd-k hd-cut hd-meta1 block">{slim && n.when ? `${n.when} · ${n.meta}` : n.meta}</span>
      <span className="hd-k hd-cut hd-meta2" data-tone={n.tone}>
        {phoneMeta(n)}
      </span>
    </button>
  );

  return (
    <section ref={root} className="hd-c hd-sp hd-needs" style={cols(s)} aria-label="Needs you">
      <div className="flex flex-wrap items-center gap-2.5 px-2 pb-2.5">
        <h2 className="hd-h">Needs you</h2>
        {total ? (
          <span className="rounded-full bg-orv-inverse px-2 py-px text-[12px] font-semibold text-orv-on-inverse">
            {total}
          </span>
        ) : null}
        <span className="flex-1" />
        {live.length > 1 && !slim ? (
          <div role="tablist" aria-label="Filter" className="hd-segs">
            {GROUPS.filter(([id]) => id === 'all' || count(id)).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={g === id}
                onClick={() => setFilter(id)}
              >
                {label} <span>{count(id)}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {top ? (
        <div className="hd-first" data-need={top.id} tabIndex={-1}>
          <span className="hd-tile !size-[30px] !bg-orv-accent-fill !text-orv-on-accent">
            <Ic name="spark" size={15} />
          </span>
          <button
            type="button"
            tabIndex={-1}
            className="min-w-0 flex-1 text-left"
            onClick={() => api.open(top)}
          >
            <span className="hd-cut block font-semibold text-orv-accent-ink">
              <span className="hd-meta1">{doFirst(top.title)}</span>
              <span className="hd-meta2">{top.title}</span>
            </span>
            <span className="hd-k hd-cut block">{top.meta}</span>
          </button>
          {button(top, 'i')}
          {top.act?.kind !== 'approved' ? <Snooze n={top} api={api} /> : null}
        </div>
      ) : null}

      {shown.length ? (
        <div className="flex flex-1 flex-col">
          {shown.map((n) => {
            const look = LOOK[n.icon];
            const cats =
              n.act?.kind === 'file_payment' ? (n.act.suggestions ?? []).slice(0, slim ? 1 : 3) : [];
            return (
              <div key={n.id} className="hd-need" data-need={n.id} tabIndex={-1}>
                <span
                  className={look.module === 'warn' ? 'hd-tile warn' : 'hd-tile'}
                  data-module={look.module === 'warn' ? undefined : look.module}
                >
                  <Ic name={look.icon} />
                </span>
                {words(n)}
                {cats.length ? (
                  <span className="flex gap-1" data-module="money">
                    {cats.map((ct, i) => (
                      <button
                        key={ct.categoryId}
                        type="button"
                        className={i ? 'hd-pill max-md:!hidden' : 'hd-pill t'}
                        onClick={() => void api.act(n, n.act, ct.categoryId)}
                      >
                        {ct.name}
                      </button>
                    ))}
                  </span>
                ) : (
                  <>
                    {n.when && !slim ? (
                      <span className="hd-when" data-tone={n.tone}>
                        {n.when}
                      </span>
                    ) : null}
                    {n.act?.kind === 'file_payment' ? (
                      <button type="button" className="hd-pill" onClick={() => api.open(n)}>
                        File
                      </button>
                    ) : (
                      button(n, n.act?.label === 'Reply' ? 'p' : '')
                    )}
                  </>
                )}
                <Snooze n={n} api={api} />
              </div>
            );
          })}
        </div>
      ) : top ? null : (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 py-[30px] text-orv-text2">
          <span className="text-orv-success">
            <Ic name="check" size={28} />
          </span>
          All clear
        </div>
      )}
      <div className="hd-k mt-auto flex justify-between px-2.5 pb-0.5 pt-2">
        <span>
          {shown.length || top ? <span className="hd-wide">J K move · E do · S snooze</span> : null}
        </span>
        {rows.length > SHOWN ? (
          <button type="button" className="font-medium text-orv-accent-ink" onClick={() => setAll((x) => !x)}>
            {all ? 'Show fewer' : `Open all ${rows.length}`}
          </button>
        ) : shown.length || top ? (
          <button type="button" className="font-medium text-orv-accent-ink" onClick={shell.openBell}>
            Open all
          </button>
        ) : null}
      </div>
    </section>
  );
}

const Snooze = ({ n, api }: { n: DashNeed; api: NeedsApi }) => (
  <button
    type="button"
    className="hd-ib"
    aria-label={`Snooze ${n.title} till tomorrow`}
    title="Snooze till tomorrow"
    onClick={() => void api.snooze(n)}
  >
    <Ic name="clock" size={15} />
  </button>
);

// ------------------------------------------------------------------ money

const CAT = ['today', 'ipo', 'vault', 'mail'];

export function Money({ m, onDate }: { m: NonNullable<HomeDash['money']>; onDate: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 200;
  const H = 56;
  const c = chart(m, W, H);
  const all = m.cats.reduce((s, x) => s + x.minor, 0);
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(Math.min(m.days, Math.max(1, Math.round(((e.clientX - r.left) / r.width) * m.days))));
  };
  const day = hover ?? onDate;
  return (
    <section className="hd-c hd-pad flex flex-1 flex-col" data-module="money" aria-label="Money">
      <div className="hd-row0">
        <h2 className="hd-h">
          <Link href="/money">Money</Link>
        </h2>
        <span className="hd-k">{m.month}</span>
        <span className="flex-1" />
        {hover !== null ? (
          <span className="hd-note">
            {day} {m.month.slice(0, 3)} ·{' '}
            {m.curve[day - 1] !== undefined ? short(m.curve[day - 1]!) : 'ahead'}
            {m.usual.length ? (
              <span className="font-normal text-orv-text3"> · usual {short(m.usual[day - 1] ?? 0)}</span>
            ) : null}
          </span>
        ) : m.underMinor !== null && Math.abs(m.underMinor) >= 10_000 ? (
          <span className="hd-note" data-tone={m.underMinor >= 0 ? 'good' : 'warn'}>
            {short(Math.abs(m.underMinor))} {m.underMinor >= 0 ? 'under' : 'over'} usual
          </span>
        ) : m.underMinor !== null ? (
          <span className="hd-k">about as usual</span>
        ) : null}
      </div>
      <div className="mb-3 mt-2.5 flex min-h-14 flex-1 items-end gap-4 min-[981px]:flex-col min-[981px]:items-stretch min-[981px]:gap-2">
        <div className="flex-none min-[981px]:flex min-[981px]:items-baseline min-[981px]:gap-2">
          <div className="text-[24px] font-semibold tracking-[-0.02em] max-md:text-[22px]">
            {inr(m.inHandMinor ?? m.spentMinor)}
          </div>
          <div className="hd-k">{m.inHandMinor === null ? 'spent so far' : 'in hand'}</div>
          {m.inHandMinor !== null && m.spentMinor ? (
            <div className="hd-k ml-auto max-[980px]:hidden">
              <b className="font-medium text-orv-text">{short(m.spentMinor)}</b> spent
            </div>
          ) : null}
        </div>
        {/* a flat line at zero says nothing */}
        <div
          hidden={!m.curve.some(Boolean) && !m.usual.some(Boolean)}
          className="relative min-h-14 min-w-0 flex-1 self-stretch"
          onPointerMove={move}
          onPointerLeave={() => setHover(null)}
        >
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="absolute inset-0 size-full"
            role="img"
            aria-label={`${m.month}: ${inr(m.spentMinor)} spent${
              m.underMinor === null
                ? ''
                : `, ${short(Math.abs(m.underMinor))} ${m.underMinor >= 0 ? 'under' : 'over'} the usual`
            }`}
          >
            {c.usual ? (
              <path
                d={c.usual}
                fill="none"
                stroke="var(--orv-line-strong)"
                strokeWidth="2"
                strokeDasharray="4 4"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            <path d={c.area} fill="color-mix(in srgb, var(--orv-accent) 14%, transparent)" />
            <path
              d={c.spent}
              fill="none"
              stroke="var(--orv-accent)"
              strokeWidth="2.25"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {hover !== null ? (
            <span
              aria-hidden
              className="absolute inset-y-0 w-px bg-orv-line-strong"
              style={{ left: `${(hover / m.days) * 100}%` }}
            />
          ) : null}
        </div>
      </div>
      {all ? (
        <>
          <div className="flex h-2 gap-0.5 overflow-hidden rounded-full max-md:h-[7px]" aria-hidden>
            {m.cats.map((x, i) => (
              <span
                key={x.name}
                data-module={CAT[i]}
                style={{
                  width: `${(x.minor / all) * 100}%`,
                  background: i < 4 ? 'var(--orv-accent)' : 'var(--orv-line-strong)',
                }}
              />
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
            {m.cats.map((x, i) => (
              <span key={x.name} className="hd-k whitespace-nowrap">
                <span
                  data-module={CAT[i]}
                  className="mr-[5px] inline-block size-[7px] rounded-full"
                  style={{ background: i < 4 ? 'var(--orv-accent)' : 'var(--orv-line-strong)' }}
                />
                {x.name} <b className="font-medium text-orv-text">{short(x.minor)}</b>
              </span>
            ))}
          </div>
        </>
      ) : (
        <div className="hd-k">Nothing spent this month yet</div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ IPO desk, week, people

export function Desk({
  d,
  span: s,
  onAct,
}: {
  d: NonNullable<HomeDash['desk']>;
  span: number;
  onAct(r: DashIpoRow): void;
}) {
  return (
    <section
      className="hd-c hd-sp hd-pad flex flex-col"
      style={cols(s)}
      data-module="ipo"
      aria-label="IPO desk"
    >
      <div className="hd-row0 mb-1.5">
        <h2 className="hd-h">
          <Link href="/ipo">IPO desk</Link>
        </h2>
        {d.blockedMinor ? <span className="hd-k">{short(d.blockedMinor)} blocked</span> : null}
        <span className="flex-1" />
        <Link href="/ipo/book" className="hd-k hover:text-orv-text">
          Book
        </Link>
      </div>
      <div className="hd-list">
        {d.rows.map((r) => (
          <div key={r.id} className="min-h-[52px] gap-3">
            <span className="hd-tile !size-[34px] border border-orv-line !bg-orv-raised text-[12px] font-semibold !text-orv-text2">
              {companyLetters(r.name)}
            </span>
            <Link href={`/ipo/${r.id}`} className="min-w-0 flex-1">
              <span className="hd-cut block font-medium">
                {r.name}
                {r.sme ? ' · SME' : ''}
              </span>
              <span className="hd-cut block text-[12px] text-orv-text2" data-tone={r.tone}>
                <span className="hd-meta1">{r.state}</span>
                <span className="hd-meta2">{r.short}</span>
              </span>
            </Link>
            <span
              className="w-11 text-right text-[13px] font-semibold"
              data-tone={
                r.gmpPct === null ? undefined : r.gmpPct >= 10 ? 'good' : r.gmpPct > 0 ? 'warn' : 'bad'
              }
            >
              {r.gmpPct === null ? '' : pc(r.gmpPct)}
            </span>
            <button
              type="button"
              className={r.act.kind === 'applied' || r.act.kind === 'apply' ? 'hd-pill p' : 'hd-pill'}
              onClick={() => onAct(r)}
            >
              {r.act.label}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function Week({
  w,
  today,
  span: s,
}: {
  w: NonNullable<HomeDash['week']>;
  today: string;
  span: number;
}) {
  const most = Math.max(...w.days.map((d) => d.load), 60);
  const busiest = w.days.reduce((a, b) => (b.load > a.load ? b : a));
  return (
    <section className="hd-c hd-sp hd-pad flex flex-col" style={cols(s)} aria-label="This week">
      <div className="hd-row0 mb-3">
        <h2 className="hd-h">Week</h2>
        <span className="flex-1" />
        <span className="hd-k">{w.note}</span>
      </div>
      <div className="grid min-h-[126px] flex-1 grid-cols-7 gap-1.5" data-module="today">
        {w.days.map((d) => {
          const name = DAY[new Date(`${d.date}T00:00:00Z`).getUTCDay()]!;
          const on = d.date === today;
          const bg = on
            ? 'var(--orv-accent-fill)'
            : d === busiest && d.load
              ? 'color-mix(in srgb, var(--orv-warning) 50%, var(--orv-sunken))'
              : 'color-mix(in srgb, var(--orv-accent) 26%, var(--orv-sunken))';
          const said = `${name}${on ? ', today' : ''}: ${d.events} ${d.events === 1 ? 'event' : 'events'}, ${d.tasks} ${d.tasks === 1 ? 'task' : 'tasks'}`;
          return (
            <Link
              key={d.date}
              href={`/today?day=${d.date}`}
              aria-label={said}
              title={said}
              className="group flex flex-col items-center gap-1.5"
            >
              <span className="flex w-full flex-1 items-end">
                <span
                  className="w-full rounded-[7px] transition-[filter] group-hover:brightness-95"
                  style={{ height: `max(6px, ${(d.load / most) * 100}%)`, background: bg }}
                />
              </span>
              <span className={on ? 'text-[11px] font-semibold text-orv-text' : 'text-[11px] text-orv-text3'}>
                {name[0]}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

export function People({ p, span: s }: { p: NonNullable<HomeDash['people']>; span: number }) {
  return (
    <section className="hd-c hd-sp hd-pad flex flex-col" style={cols(s)} aria-label="With people">
      <div className="hd-row0 mb-1.5">
        <h2 className="hd-h">
          <Link href="/money/people">With people</Link>
        </h2>
        <span className="flex-1" />
        <span className="hd-note" data-tone={p.netMinor > 0 ? 'good' : p.netMinor < 0 ? 'bad' : undefined}>
          {p.netMinor ? `${inr(p.netMinor, true)} net` : 'even'}
        </span>
      </div>
      <div className="hd-list">
        {p.rows.map((r) => (
          <Link key={r.id} href="/money/people" className="min-h-11 gap-2.5">
            <Face name={r.name} size={30} two />
            <span className="hd-cut flex-1">{r.name}</span>
            <span
              className="font-semibold text-orv-text2"
              data-tone={!r.sure ? undefined : r.minor > 0 ? 'good' : 'bad'}
              title={r.sure ? undefined : 'Not sure yet'}
            >
              {r.sure ? inr(r.minor, true) : inr(Math.abs(r.minor))}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
