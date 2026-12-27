'use client';

/**
 * The parts every IPO page is made of (spec 0035 §12, the IPO redesign): the tab and sub-page headers, cards, the
 * strip of figures, tiles, rows, chips and buttons. Sizes are the design's; colours come from the tokens only.
 */
import type { IpoRoundBar, IpoTone } from '@orvyn/contracts';
import { ArrowLeft, CalendarDays, Settings2, Users } from 'lucide-react';
import Link from 'next/link';
import { type ComponentProps, type CSSProperties, forwardRef, type ReactNode, useState } from 'react';
import { Spinner } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { companyColour, companyLetters, personColour } from '@/lib/ipo-look';
import { IpoSettingsMenu } from './settings';

// ------------------------------------------------------------------ buttons

type Look = 'out' | 'pri' | 'soft' | 'ghost';
type Size = 28 | 30 | 32 | 34 | 36 | 40 | 44 | 48;
const LOOK: Record<Look, string> = {
  out: 'border border-orv-line-strong bg-orv-surface text-orv-text hover:bg-orv-raised',
  pri: 'border border-orv-accent-fill bg-orv-accent-fill text-orv-on-accent hover:brightness-110',
  soft: 'border border-transparent bg-orv-accent-soft text-orv-accent-ink hover:brightness-[.97] dark:hover:brightness-125',
  ghost: 'border border-transparent bg-transparent text-orv-text2 hover:bg-orv-fill hover:text-orv-text',
};
const SIZE: Record<Size, string> = {
  28: 'h-7 rounded-[10px] px-[13px] text-[12px]',
  30: 'h-[30px] rounded-[10px] px-[13px] text-[12.5px]',
  32: 'h-8 rounded-[10px] px-[13px] text-[13px]',
  34: 'h-[34px] rounded-[10px] px-[13px] text-[13px]',
  36: 'h-9 rounded-[10px] px-[13px] text-[14px]',
  40: 'h-10 rounded-[10px] px-[13px] text-[14px]',
  44: 'h-11 rounded-[14px] px-[18px] text-[15px]',
  48: 'h-12 rounded-[14px] px-[18px] text-[15px]',
};
export const act = (look: Look = 'out', size: Size = 36, extra?: string) =>
  cn(
    'inline-flex flex-none select-none items-center justify-center gap-[7px] whitespace-nowrap font-medium leading-none no-underline transition-[background,filter,transform,opacity] duration-150 active:scale-[.97] disabled:cursor-not-allowed disabled:opacity-50',
    SIZE[size],
    LOOK[look],
    extra,
  );

export const Act = forwardRef<
  HTMLButtonElement,
  ComponentProps<'button'> & { look?: Look; size?: Size; busy?: boolean }
>(function Act({ look, size, busy, className, children, disabled, type, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={act(look, size, className)}
      {...rest}
    >
      {busy ? <Spinner className="h-3.5 w-3.5" /> : null}
      {children}
    </button>
  );
});

export function ActLink({
  look,
  size,
  className,
  ...rest
}: ComponentProps<typeof Link> & { look?: Look; size?: Size }) {
  return <Link className={act(look, size, className)} {...rest} />;
}

// ------------------------------------------------------------------ headers

const TABS = [
  { href: '/ipo', label: 'Desk' },
  { href: '/ipo/people', label: 'People' },
  { href: '/ipo/book', label: 'Book' },
] as const;

/** Desk, People and Book share this header. */
export function IpoTabs({ tab, onChanged }: { tab: 'Desk' | 'People' | 'Book'; onChanged?(): void }) {
  const [settings, setSettings] = useState(false);
  return (
    <header className="mb-5 flex flex-wrap items-center gap-x-1.5 gap-y-3 sm:gap-x-4">
      <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] sm:text-[30px]">IPO</h1>
      <nav aria-label="IPO" className="flex gap-0.5 rounded-[12px] bg-orv-sunken p-[3px]">
        {TABS.map((t) => {
          const on = t.label === tab;
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={on ? 'page' : undefined}
              className={cn(
                'flex h-8 items-center rounded-[9px] px-2 text-[14px] transition-colors sm:px-3.5',
                on
                  ? 'bg-orv-surface font-semibold text-orv-text dark:bg-orv-line-strong'
                  : 'font-medium text-orv-text2 hover:text-orv-text',
              )}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
      <span className="hidden flex-1 sm:block" />
      <ActLink href="/ipo/settle" aria-label="Money with people" className="max-sm:!px-[9px]">
        <Users size={16} aria-hidden />
        <span className="max-sm:hidden">Money with people</span>
      </ActLink>
      <ActLink href="/ipo/month" aria-label="Plan the month" className="max-sm:!px-[9px]">
        <CalendarDays size={16} aria-hidden />
        <span className="max-sm:hidden">Plan the month</span>
      </ActLink>
      <Act aria-label="IPO settings" className="!px-[9px]" onClick={() => setSettings(true)}>
        <Settings2 size={16} aria-hidden />
      </Act>
      <IpoSettingsMenu open={settings} onClose={() => setSettings(false)} onChanged={onChanged} />
    </header>
  );
}

/** A page under the tabs: Back, its name, one line, its buttons. */
export function SubHead({
  title,
  sub,
  back = '/ipo',
  children,
}: {
  title: ReactNode;
  sub?: ReactNode;
  back?: string;
  children?: ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2.5">
      <Link
        href={back}
        aria-label="Back"
        className="flex size-9 flex-none items-center justify-center rounded-[10px] border border-orv-line-strong bg-orv-surface text-orv-text hover:bg-orv-raised"
      >
        <ArrowLeft size={18} aria-hidden />
      </Link>
      <div className="min-w-0 flex-1 basis-[240px]">
        <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em]">{title}</h1>
        {sub ? <p className="mt-0.5 text-orv-text2">{sub}</p> : null}
      </div>
      {children}
    </header>
  );
}

// ------------------------------------------------------------------ cards

export function Card({
  title,
  aside,
  sub,
  children,
  className,
  label,
  tight,
}: {
  title?: ReactNode;
  aside?: ReactNode;
  sub?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** the region's name when it isn't the title */
  label?: string;
  tight?: boolean;
}) {
  return (
    <section
      aria-label={label ?? (typeof title === 'string' ? title : undefined)}
      className={cn(
        'mv-panel min-w-0 rounded-[20px] border border-orv-line bg-orv-surface',
        tight ? 'px-5 py-4' : 'p-5',
        className,
      )}
    >
      {title !== undefined ? <CardHead title={title} aside={aside} sub={sub} /> : null}
      {children}
    </section>
  );
}

export function CardHead({ title, aside, sub }: { title: ReactNode; aside?: ReactNode; sub?: ReactNode }) {
  return (
    <>
      <div className={cn('flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1', sub ? 'mb-0.5' : 'mb-3')}>
        <h2 className="min-w-0 flex-[1_1_110px] text-[16px] font-semibold leading-[1.3] tracking-[-0.01em]">
          {title}
        </h2>
        {aside}
      </div>
      {sub ? <p className="mb-3.5 text-[13px] text-orv-text2">{sub}</p> : null}
    </>
  );
}

export type Ink = 'good' | 'warn' | 'bad' | 'dim';
export const ink = (t?: Ink | null) =>
  t === 'good'
    ? 'text-orv-success'
    : t === 'warn'
      ? 'text-orv-warning'
      : t === 'bad'
        ? 'text-orv-danger'
        : t === 'dim'
          ? 'text-orv-text3'
          : '';

/** The strip under the header: one large figure, then the rest, split by thin lines. */
export function Stats({
  items,
  children,
  label = 'At a glance',
}: {
  items: { k: ReactNode; v: ReactNode; sub?: ReactNode; tone?: Ink }[];
  children?: ReactNode;
  label?: string;
}) {
  return (
    <Card label={label} tight className="mb-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <dl className="grid flex-auto grid-cols-2 gap-x-5 gap-y-3 sm:flex sm:flex-wrap sm:gap-x-0">
          {items.map((x, n) => (
            <div
              key={n}
              className={cn('flex flex-col sm:px-5', n === 0 ? 'sm:pl-0' : 'sm:border-l sm:border-orv-line')}
            >
              <dt className="text-[12.5px] text-orv-text2">{x.k}</dt>
              <dd
                className={cn(
                  'tabular mt-0.5 whitespace-nowrap font-semibold tracking-[-0.015em]',
                  n === 0 ? 'text-[22px]' : 'text-[18px]',
                  ink(x.tone),
                )}
              >
                {x.v}
              </dd>
              {x.sub ? <dd className="text-[12px] text-orv-text3">{x.sub}</dd> : null}
            </div>
          ))}
        </dl>
        {children}
      </div>
    </Card>
  );
}

export function Tile({ k, v, sub, tone }: { k: ReactNode; v: ReactNode; sub?: ReactNode; tone?: Ink }) {
  return (
    <div className="min-w-0 flex-[1_1_110px] rounded-[14px] bg-orv-raised px-3 py-2.5">
      <span className="block text-[12px] text-orv-text2">{k}</span>
      <span className={cn('tabular block whitespace-nowrap text-[16px] font-semibold', ink(tone))}>{v}</span>
      {sub ? <span className="block truncate text-[12px] text-orv-text3">{sub}</span> : null}
    </div>
  );
}

const TONE: Record<IpoTone, string> = {
  good: 'bg-orv-success-soft text-orv-success',
  accent: 'bg-orv-accent-soft text-orv-accent-ink',
  warn: 'bg-orv-warning-soft text-orv-warning',
  bad: 'bg-orv-danger-soft text-orv-danger',
  plain: 'bg-orv-sunken text-orv-text2 dark:bg-orv-line',
};
export function Chip({
  tone = 'plain',
  small,
  children,
}: {
  tone?: IpoTone;
  small?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'tabular inline-flex flex-none items-center gap-[5px] whitespace-nowrap rounded-full font-medium',
        small ? 'h-5 px-[7px] text-[11px]' : 'h-6 px-[9px] text-[12px]',
        TONE[tone],
      )}
    >
      {children}
    </span>
  );
}

export function IconTile({ tone = 'plain', children }: { tone?: IpoTone; children: ReactNode }) {
  return (
    <span
      aria-hidden
      className={cn('flex size-[34px] flex-none items-center justify-center rounded-[10px]', TONE[tone])}
    >
      {children}
    </span>
  );
}

/** A person's letter on their colour. `me` is the accent; `unknown` is a "?". */
export function PersonTile({
  name,
  size = 34,
  me,
  unknown,
  quiet,
}: {
  name: string;
  size?: number;
  me?: boolean;
  unknown?: boolean;
  quiet?: boolean;
}) {
  const colour = me
    ? 'var(--orv-accent-fill)'
    : unknown
      ? 'var(--orv-avatar-unknown)'
      : quiet
        ? 'var(--orv-avatar-quiet)'
        : personColour(name);
  return (
    <span
      aria-hidden
      className="flex flex-none items-center justify-center rounded-[10px] font-semibold text-white"
      style={{ width: size, height: size, fontSize: size * 0.42, background: colour }}
    >
      {unknown ? '?' : (name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

/** The company's own logo when the calendar has it, else its letters on its colour. */
export function CompanyTile({
  name,
  logo,
  size = 34,
}: {
  name: string;
  logo?: string | null;
  size?: number;
}) {
  const [broken, setBroken] = useState(false);
  if (logo && !broken)
    return (
      <img
        src={logo}
        alt=""
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="flex-none rounded-[12px] border border-orv-line bg-white object-contain p-[3px]"
        style={{ width: size, height: size }}
      />
    );
  return (
    <span
      aria-hidden
      className="flex flex-none items-center justify-center rounded-[12px] font-semibold text-white"
      style={{ width: size, height: size, fontSize: size * 0.34, background: companyColour(name) }}
    >
      {companyLetters(name)}
    </span>
  );
}

/** A line in a card's list. */
export function Line({
  lead,
  title,
  sub,
  value,
  note,
  tone,
  noteTone = 'dim',
  children,
  pad = 9,
  onClick,
  href,
  label,
  first,
}: {
  lead?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  note?: ReactNode;
  tone?: Ink;
  noteTone?: Ink;
  /** buttons or a chip at the right */
  children?: ReactNode;
  pad?: number;
  onClick?(): void;
  href?: string;
  label?: string;
  /** keep the line above it even when it comes first */
  first?: boolean;
}) {
  const body = (
    <>
      {lead}
      <span className="min-w-0 flex-1">
        <span className="block font-medium leading-[1.35]">{title}</span>
        {sub ? <span className="block text-[13px] leading-[1.4] text-orv-text2">{sub}</span> : null}
      </span>
      {value !== undefined ? (
        <span className="flex-none text-right">
          <span className={cn('tabular block whitespace-nowrap font-semibold', ink(tone))}>{value}</span>
          {note ? (
            <span className={cn('tabular block whitespace-nowrap text-[12px]', ink(noteTone))}>{note}</span>
          ) : null}
        </span>
      ) : null}
    </>
  );
  const main = 'flex min-w-0 flex-1 items-center gap-3 text-left text-orv-text';
  return (
    <div
      className={cn('ipo-row flex min-w-0 items-center gap-3', first && 'border-t border-orv-line')}
      style={{ paddingBlock: pad }}
    >
      {href ? (
        <Link href={href} aria-label={label} className={cn(main, 'orv-row-press')}>
          {body}
        </Link>
      ) : onClick ? (
        <button type="button" aria-label={label} onClick={onClick} className={cn(main, 'orv-row-press')}>
          {body}
        </button>
      ) : (
        <div className={main}>{body}</div>
      )}
      {children}
    </div>
  );
}

/** Two or three choices side by side. */
export function Pick<T extends string>({
  label,
  value,
  options,
  onChange,
  height = 30,
  grow,
}: {
  label: string;
  value: T | null;
  options: readonly (readonly [NoInfer<T>, string])[];
  onChange(v: NoInfer<T>): void;
  height?: number;
  grow?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn('flex gap-0.5 rounded-[12px] bg-orv-sunken p-[3px]', !grow && 'w-max max-w-full')}
    >
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={v === value}
          onClick={() => onChange(v)}
          style={{ height }}
          className={cn(
            'flex-1 whitespace-nowrap rounded-[9px] px-3 text-[13px] leading-none transition-colors',
            v === value
              ? 'bg-orv-surface font-semibold text-orv-text dark:bg-orv-line-strong'
              : 'font-medium text-orv-text2 hover:text-orv-text',
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ the round's bar

const PARTS = [
  ['applied', 'applied', 'var(--orv-success)'],
  ['willApply', 'will apply', 'var(--orv-accent-fill)'],
  ['asked', 'asked', 'var(--orv-chart-asked)'],
  ['toAsk', 'to ask', 'var(--orv-sunken)'],
  ['out', 'out', 'var(--orv-chart-out)'],
] as const;

export function RoundBar({ bar }: { bar: IpoRoundBar }) {
  const parts = PARTS.map(([k, word, colour]) => ({ n: bar[k], word, colour })).filter((p) => p.n);
  return (
    <div>
      <div
        role="img"
        aria-label={`Round progress: ${parts.map((p) => `${p.n} ${p.word}`).join(', ')}`}
        className="flex h-2 gap-0.5 overflow-hidden rounded-[8px] bg-orv-sunken"
      >
        {parts.map((p) => (
          <span key={p.word} style={{ flex: p.n, background: p.colour }} />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3.5 gap-y-1 text-[12.5px] text-orv-text2">
        {parts.map((p) => (
          <span key={p.word} className="inline-flex items-center gap-1.5">
            <Square colour={p.colour} line={p.word === 'to ask'} />
            {p.n} {p.word}
          </span>
        ))}
      </div>
    </div>
  );
}

export const Square = ({ colour, size = 9, line }: { colour: string; size?: number; line?: boolean }) => (
  <span
    aria-hidden
    className={cn('flex-none rounded-[3px]', line && 'border border-orv-line-strong')}
    style={{ width: size, height: size, background: colour }}
  />
);

/** The green box that ends a sum: "Apply with all · +₹1,944". */
export function Verdict({
  title,
  sub,
  value,
  tone = 'good',
  className,
}: {
  title: ReactNode;
  sub?: ReactNode;
  value: ReactNode;
  tone?: 'good' | 'warn' | 'plain';
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-3 rounded-[14px] px-3.5 py-3',
        tone === 'good' && 'bg-orv-success-soft',
        tone === 'warn' && 'bg-orv-warning-soft',
        tone === 'plain' && 'bg-orv-sunken',
        className,
      )}
    >
      <span className="flex-1">
        <span className={cn('block font-semibold', tone === 'plain' ? 'text-orv-text2' : ink(tone))}>
          {title}
        </span>
        {sub ? <span className="block text-[12.5px] text-orv-text2">{sub}</span> : null}
      </span>
      <span
        className={cn(
          'tabular whitespace-nowrap text-[22px] font-semibold',
          tone === 'plain' ? 'text-orv-text2' : ink(tone),
        )}
      >
        {value}
      </span>
    </div>
  );
}

/** 40 px figure at the top of a card. */
export const Hero = ({ children, tone }: { children: ReactNode; tone?: Ink }) => (
  <span
    className={cn(
      'tabular block whitespace-nowrap text-[40px] font-semibold leading-[1.1] tracking-[-0.035em]',
      ink(tone),
    )}
  >
    {children}
  </span>
);

/** Two columns that become one on a narrow window. */
export function Cols({ of, children, className }: { of: string; children: ReactNode; className?: string }) {
  return (
    <div
      className={cn('grid grid-cols-1 items-start gap-4 lg:[grid-template-columns:var(--cols)]', className)}
      style={{ '--cols': of } as CSSProperties}
    >
      {children}
    </div>
  );
}
export const Stack = ({ children }: { children: ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-4">{children}</div>
);

export const th = 'whitespace-nowrap px-2.5 py-2 text-left text-[12px] font-medium text-orv-text2';
export const td = 'border-t border-orv-line p-2.5 text-left align-middle';

/** One quiet line where a list has nothing yet. */
export const Nothing = ({ children }: { children: ReactNode }) => (
  <p className="py-1 text-[13px] text-orv-text2">{children}</p>
);

/** The page's frame: 24 px from the top, panels rise in once. */
export function IpoPage({ children }: { children: ReactNode }) {
  return (
    <div data-money-view className="text-[14px] leading-[1.5] md:-mt-2 md:pb-0">
      {children}
    </div>
  );
}

/** The shape of a page while it loads. */
export function IpoLoading({
  of = 'minmax(0,1.7fr) minmax(0,1fr)',
  stats = true,
}: {
  of?: string;
  stats?: boolean;
}) {
  return (
    <div role="status" aria-label="Loading">
      {stats ? <div className="skeleton mb-4 h-[104px] !rounded-[20px]" /> : null}
      <Cols of={of}>
        <Stack>
          <div className="skeleton h-[300px] !rounded-[20px]" />
          <div className="skeleton h-[180px] !rounded-[20px]" />
        </Stack>
        <Stack>
          <div className="skeleton h-[260px] !rounded-[20px]" />
        </Stack>
      </Cols>
    </div>
  );
}

/** When a page's data can't be had. */
export function IpoFailed({ onRetry }: { onRetry(): void }) {
  return (
    <Card label="Not loaded">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex-1">This didn’t load. Your data is safe.</span>
        <Act onClick={onRetry}>Try again</Act>
      </div>
    </Card>
  );
}
