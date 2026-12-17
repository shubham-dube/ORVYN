import type { ReactNode } from 'react';

/**
 * Ink & Paper parts for the popup and side panel (spec 0025). Only token classes: `orv-*` colours, `rounded-orv-*`,
 * the type scale (`text-body`, `text-callout`, `text-caption`, `text-label`, `text-heading`), `--orv-size-*`.
 */

/** A card holding one tab. */
export function Card({
  label,
  children,
  module,
  className = '',
}: {
  label: string;
  children: ReactNode;
  /** a place, for its small marks (`--orv-accent`) */
  module?: string;
  className?: string;
}) {
  return (
    <section className={`card mx-4 mb-3 p-4 ${className}`} aria-label={label} data-module={module}>
      {children}
    </section>
  );
}

type Kind = 'primary' | 'secondary' | 'ghost' | 'danger';
const KIND: Record<Kind, string> = {
  primary: 'bg-orv-accent-fill text-orv-on-accent font-semibold hover:brightness-110',
  secondary: 'border border-orv-line-strong bg-orv-surface text-orv-text font-medium hover:bg-orv-sunken',
  ghost: 'text-orv-text2 font-medium hover:bg-orv-sunken hover:text-orv-text',
  danger: 'bg-orv-danger-soft text-orv-danger font-semibold hover:brightness-95',
};
const SIZE = {
  // small buttons, radius 10
  sm: 'h-(--orv-size-sm) rounded-orv-sm px-3 text-callout',
  // buttons, radius 14
  md: 'h-(--orv-size-md) rounded-orv-md px-4 text-body',
} as const;

export function Btn({
  children,
  onClick,
  busy,
  main,
  kind,
  size = 'sm',
  label,
  type = 'button',
  className = '',
}: {
  children: ReactNode;
  onClick?(): void;
  busy?: boolean;
  /** the one primary action */
  main?: boolean;
  kind?: Kind;
  size?: keyof typeof SIZE;
  label?: string;
  type?: 'button' | 'submit';
  className?: string;
}) {
  const k: Kind = kind ?? (main ? 'primary' : 'secondary');
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={busy}
      aria-busy={busy || undefined}
      aria-label={label}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap transition-colors duration-(--orv-duration-fast) disabled:opacity-60 ${SIZE[size]} ${KIND[k]} ${className}`}
    >
      {busy ? '…' : children}
    </button>
  );
}

/** A square icon button; `label` names it for screen readers. */
export function IconBtn({
  label,
  children,
  onClick,
  size = 'sm',
}: {
  label: string;
  children: ReactNode;
  onClick?(): void;
  size?: 'xs' | 'sm';
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`grid shrink-0 place-items-center rounded-orv-sm text-orv-text2 transition-colors duration-(--orv-duration-fast) hover:bg-orv-sunken hover:text-orv-text ${
        size === 'xs' ? 'size-(--orv-size-xs)' : 'size-(--orv-size-sm)'
      }`}
    >
      {children}
    </button>
  );
}

/** A text field: 40 high, radius 14. */
export const field = 'field h-(--orv-size-md) w-full min-w-0 rounded-orv-md px-3 text-body';
/** A small field, in a row with small buttons: 34 high, radius 10. */
export const fieldSm = 'field h-(--orv-size-sm) w-full min-w-0 rounded-orv-sm px-3 text-callout';
/** A search box: a `label.field` with an icon and a bare input inside. */
export const searchBox = 'field flex h-(--orv-size-md) items-center gap-2 rounded-orv-md px-3';
export const bare = 'h-full min-w-0 flex-1 bg-transparent text-body text-orv-text outline-none';
export const muted = 'text-callout text-orv-text2';

export function Empty({ text }: { text: string }) {
  return <p className="px-1 py-6 text-center text-callout text-orv-text2">{text}</p>;
}

/** A skeleton shaped like a card of rows, on `sunken`. */
export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="card mx-4 mb-3 p-4" aria-label="Loading" aria-busy>
      <div className="tile mb-3 h-3 w-1/3 animate-pulse" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 py-2">
          <div className="tile size-5 shrink-0 animate-pulse" />
          <div className="tile h-3 flex-1 animate-pulse" />
        </div>
      ))}
    </div>
  );
}

/** Says what happened: status in success, an error in danger on its soft fill (it stays until fixed). */
export function Line({ said, error }: { said?: string | null; error?: string | null }) {
  if (error)
    return (
      <p
        role="alert"
        className="mt-3 rounded-orv-sm bg-orv-danger-soft px-3 py-2 text-callout text-orv-danger"
      >
        {error}
      </p>
    );
  if (said)
    return (
      <p role="status" className="mt-3 text-callout text-orv-success">
        {said}
      </p>
    );
  return null;
}
