'use client';

/*
 * The flood (ADR-0020): the screen's own colour holding its one big number.
 *  - phones: continues the coloured header to the edges; the content rides up on a sheet with 20 px corners
 *  - tablets: a coloured band above the content
 *  - ≥ 1024 px: a 330 px panel on the left of the content ("side flood"), sticky while the list scrolls
 * Colours come from the screen's `data-module` (set by the shell) or from `module`.
 */
import type { CSSProperties, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { ModuleKey } from '@/lib/spaces';

export function FloodPage({
  module,
  kicker,
  title,
  hero,
  heroLabel,
  actions,
  children,
  facts,
  footer,
  wide,
  phoneTitle,
  className,
}: {
  /** another module's colour than the screen's (rare) */
  module?: ModuleKey;
  /** small line above the title: a date, a count */
  kicker?: ReactNode;
  title: ReactNode;
  /** the one big number (or word) */
  hero?: ReactNode;
  heroLabel?: ReactNode;
  /** controls that belong to the flood (period switcher, filters) */
  actions?: ReactNode;
  /** key facts under the hero: <FloodFact>s, a <FloodBar>… */
  facts?: ReactNode;
  /** bottom of the panel on wide screens (a hint, a secondary action) */
  footer?: ReactNode;
  /** content wants the full width on wide screens too (the flood becomes a band) */
  wide?: boolean;
  /** show the title on phones too (the header there says the place's name; Home's greeting is worth both) */
  phoneTitle?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const style: CSSProperties | undefined = module
    ? ({
        '--orv-flood': `var(--orv-${module}-fill)`,
        '--orv-on-flood': `var(--orv-${module}-on)`,
        '--orv-accent': `var(--orv-${module}-accent)`,
      } as CSSProperties)
    : undefined;
  return (
    <div
      style={style}
      className={cn(
        'flex flex-col sm:gap-4',
        !wide && 'lg:grid lg:grid-cols-[330px_minmax(0,1fr)] lg:items-start lg:gap-5',
        className,
      )}
    >
      <section
        aria-label={typeof title === 'string' ? title : undefined}
        className={cn(
          'flood -mx-3 -mt-3 flex flex-col px-4 pb-9 pt-1 sm:mx-0 sm:mt-0 sm:rounded-orv-lg sm:p-5',
          !wide &&
            'lg:sticky lg:top-[64px] lg:max-h-[calc(100dvh-80px)] lg:min-h-[min(560px,calc(100dvh-80px))] lg:overflow-y-auto',
        )}
      >
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            {kicker ? <p className="text-[12.5px] font-semibold opacity-75">{kicker}</p> : null}
            <h1
              className={cn(
                'text-[21px] font-[650] leading-tight tracking-[-0.01em]',
                !phoneTitle && 'hidden sm:block',
              )}
            >
              {title}
            </h1>
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
        </div>
        {hero !== undefined ? (
          <div className="mt-3 sm:mt-6">
            <p className="num text-[52px] leading-[0.95] sm:text-[56px]">{hero}</p>
            {heroLabel ? <p className="mt-1.5 text-[13.5px] font-medium opacity-80">{heroLabel}</p> : null}
          </div>
        ) : null}
        {facts ? <div className="mt-5 flex flex-col max-sm:[&>*:nth-child(n+4)]:hidden">{facts}</div> : null}
        {footer ? <div className="mt-auto hidden pt-6 lg:block">{footer}</div> : null}
      </section>
      <div className="relative -mx-3 -mt-[18px] min-w-0 rounded-t-orv-xl bg-orv-bg px-3 pt-4 sm:mx-0 sm:mt-0 sm:rounded-none sm:bg-transparent sm:px-0 sm:pt-0">
        {children}
      </div>
    </div>
  );
}

/** One fact on the flood: a label and its value, separated by a faint line. */
export function FloodFact({
  label,
  value,
  hint,
  onClick,
  href,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  onClick?(): void;
  href?: string;
}) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium">{label}</span>
        {hint ? <span className="block truncate text-[12px] opacity-70">{hint}</span> : null}
      </span>
      <span className="num shrink-0 text-[17px]">{value}</span>
    </>
  );
  const cls =
    'flex items-center gap-3 border-t border-current/15 py-2.5 text-left first:border-t-0 sm:first:border-t';
  if (href)
    return (
      <a href={href} className={cn(cls, 'hover:opacity-80')}>
        {body}
      </a>
    );
  if (onClick)
    return (
      <button type="button" onClick={onClick} className={cn(cls, 'hover:opacity-80')}>
        {body}
      </button>
    );
  return <div className={cls}>{body}</div>;
}

/** A level on the flood (spent of budget, done of planned). Over 100% turns the bar into a warning stripe. */
export function FloodBar({ value, max, label }: { value: number; max: number; label?: ReactNode }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const over = max > 0 && value > max;
  return (
    <div className="py-2">
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={value}
        className="h-2 overflow-hidden rounded-full bg-current/15"
      >
        <div
          className={cn('h-full rounded-full bg-current', over && 'opacity-100')}
          style={{
            width: `${over ? 100 : pct}%`,
            backgroundImage: over
              ? 'repeating-linear-gradient(135deg, transparent 0 4px, color-mix(in srgb, var(--orv-flood) 55%, transparent) 4px 8px)'
              : undefined,
          }}
        />
      </div>
      {label ? <p className="mt-1.5 text-[12.5px] font-medium opacity-80">{label}</p> : null}
    </div>
  );
}

/** A small control on the flood (period arrows, a filter): it reads on any flood colour. */
export function FloodButton({
  children,
  onClick,
  label,
  disabled,
}: {
  children: ReactNode;
  onClick(): void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="grid h-8 min-w-8 place-items-center rounded-orv-sm bg-current/10 px-2 text-[13px] font-semibold transition-colors hover:bg-current/20 disabled:opacity-40"
    >
      {children}
    </button>
  );
}

/** A plain section on the content side: a heading row and a card. */
export function Section({
  title,
  action,
  children,
  className,
  flush,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  /** rows reach the card's edges (lists) */
  flush?: boolean;
}) {
  return (
    <section className={cn('flex flex-col gap-2', className)}>
      {title || action ? (
        <div className="flex min-h-7 items-center gap-2 px-1">
          {title ? <h2 className="flex-1 text-[14px] font-[650]">{title}</h2> : <span className="flex-1" />}
          {action}
        </div>
      ) : null}
      <div className={cn('rounded-orv-lg border border-orv-hairline bg-orv-card', !flush && 'p-4')}>
        {children}
      </div>
    </section>
  );
}
