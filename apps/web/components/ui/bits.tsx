'use client';

import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { spring } from '@/lib/motion';

export function Glass({
  level = 'pane',
  className,
  children,
  as: As = 'div',
  role,
  'aria-label': ariaLabel,
}: {
  level?: 'pane' | 'float' | 'halo';
  className?: string;
  children?: ReactNode;
  as?: 'div' | 'section' | 'aside' | 'nav';
  role?: string;
  'aria-label'?: string;
}) {
  return (
    <As
      role={role}
      aria-label={ariaLabel}
      className={cn(
        level === 'pane' ? 'glass-pane' : level === 'float' ? 'glass-float' : 'glass-halo',
        className,
      )}
    >
      {children}
    </As>
  );
}

export function Label({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('text-label uppercase text-orv-text2', className)}>{children}</span>;
}

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger';
}) {
  const tones = {
    neutral: 'bg-orv-fill text-orv-text2',
    accent: 'bg-orv-accent-soft text-orv-accent-ink',
    success: 'bg-orv-success-soft text-orv-success',
    warning: 'bg-orv-warning-soft text-orv-warning',
    danger: 'bg-orv-danger-soft text-orv-danger',
  };
  return (
    <span
      className={cn(
        'tabular inline-flex h-5 items-center rounded-full px-2 text-caption font-semibold',
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}

export function Avatar({ name, src, size = 40 }: { name: string; src?: string | null; size?: number }) {
  const initial = (name || '?').trim().charAt(0).toUpperCase();
  return src ? (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      className="rounded-full border border-orv-line object-cover"
      referrerPolicy="no-referrer"
    />
  ) : (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-orv-accent-soft font-semibold text-orv-accent-ink"
    >
      {initial}
    </span>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange(v: boolean): void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-[26px] w-11 shrink-0 rounded-full transition-colors duration-200 disabled:opacity-50',
        checked ? 'bg-orv-accent-fill' : 'bg-orv-line-strong',
      )}
    >
      <motion.span
        layout
        transition={spring.snappy}
        className={cn(
          'absolute top-[3px] size-5 rounded-full bg-orv-on-accent shadow-orv-sm',
          checked ? 'right-[3px]' : 'left-[3px]',
        )}
      />
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  fullOnPhone,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange(v: T): void;
  label: string;
  /** below md, span the row with equal segments (a view switch under a phone header) */
  fullOnPhone?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        'shrink-0 gap-0.5 rounded-[calc(var(--orv-radius-sm)+3px)] bg-orv-sunken p-[3px] ring-1 ring-inset ring-orv-line',
        fullOnPhone ? 'flex w-full md:inline-flex md:w-auto' : 'inline-flex max-w-full flex-wrap',
      )}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cn(
              'relative h-[30px] rounded-orv-sm px-3 text-[13px] font-medium transition-colors',
              fullOnPhone && 'flex-1 md:flex-none',
              on ? 'font-semibold text-orv-text' : 'text-orv-text2 hover:text-orv-text',
            )}
          >
            {on ? (
              <motion.span
                layoutId={`seg-${label}`}
                transition={spring.snappy}
                className="absolute inset-0 rounded-orv-sm bg-orv-surface shadow-orv-sm ring-1 ring-orv-line"
              />
            ) : null}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      {/* the Ink & Paper ring, quiet: an empty place, not a brand moment */}
      <span aria-hidden className="grid size-12 place-items-center rounded-orv-md bg-orv-fill">
        <span className="size-[18px] rounded-full border-[3px] border-orv-text3" />
      </span>
      <p className="text-heading">{title}</p>
      {children ? <p className="max-w-sm text-small text-orv-text2">{children}</p> : null}
      {action}
    </div>
  );
}

// ---------------------------------------------------------------- sheets
/**
 * Inside <DockSheets>, a sheet renders in place as a side panel (Today's right panel, spec 0026 §6) instead of
 * over the page; everywhere else it is a dialog over the scrim (a bottom sheet on phones).
 */
const DockCtx = createContext(false);
export function DockSheets({ children }: { children: ReactNode }) {
  return <DockCtx.Provider value>{children}</DockCtx.Provider>;
}

export function Sheet({
  open,
  onClose,
  title,
  children,
  wide,
  footer,
  subtitle,
}: {
  open: boolean;
  onClose(): void;
  title: string;
  children: ReactNode;
  /** a viewer or a big table: more room */
  wide?: boolean;
  /** the actions (Save, Cancel…): pinned to the bottom so they never scroll away on a long form */
  footer?: ReactNode;
  subtitle?: ReactNode;
}) {
  const docked = useContext(DockCtx);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  const head = (
    <div className="flex shrink-0 items-start gap-3 px-5 pb-3 pt-4">
      {!docked ? (
        <span
          aria-hidden
          className="absolute left-1/2 top-1.5 h-1 w-10 -translate-x-1/2 rounded-full bg-orv-line-strong sm:hidden"
        />
      ) : null}
      <div className="min-w-0 flex-1">
        <h2 className="text-heading">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-callout text-orv-text2">{subtitle}</p> : null}
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="-mr-1 grid size-8 shrink-0 place-items-center rounded-orv-sm text-orv-text2 transition-colors hover:bg-orv-fill hover:text-orv-text"
      >
        <X size={16} aria-hidden />
      </button>
    </div>
  );
  const foot = footer ? (
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-orv-line bg-orv-surface px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {footer}
    </div>
  ) : null;
  if (docked)
    return open ? (
      <motion.div
        role="dialog"
        aria-label={title}
        initial={{ opacity: 0, x: 12 }}
        animate={{ opacity: 1, x: 0 }}
        transition={spring.smooth}
        className="card relative flex max-h-[calc(100dvh-2.5rem)] min-h-0 w-full flex-col overflow-hidden"
      >
        {head}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5">{children}</div>
        {foot}
      </motion.div>
    ) : null;
  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          <button
            aria-hidden
            tabIndex={-1}
            className="absolute inset-0 cursor-default bg-orv-scrim"
            onClick={onClose}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ y: 40, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 30, opacity: 0 }}
            transition={spring.smooth}
            className={cn(
              'glass-halo relative flex max-h-[calc(100dvh-0.75rem)] w-full flex-col overflow-hidden !rounded-b-none sm:max-h-[calc(100dvh-2rem)] sm:!rounded-b-[var(--orv-radius-xl)]',
              wide ? 'max-w-4xl' : 'max-w-lg',
            )}
          >
            {head}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5">{children}</div>
            {foot}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

// ---------------------------------------------------------------- toasts
interface Toast {
  id: number;
  title: string;
  body?: string;
  tone?: 'neutral' | 'success' | 'danger';
  /** e.g. Undo */
  action?: { label: string; run(): void };
}
const ToastCtx = createContext<(t: Omit<Toast, 'id'>) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);

/** Toasts: an ink card (inverse surface) at the bottom on phones and the bottom-right on the web, with an action. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const drop = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (t: Omit<Toast, 'id'>) => {
      const id = Date.now() + Math.random();
      setItems((xs) => [...xs.slice(-2), { ...t, id }]);
      setTimeout(() => drop(id), t.action ? 7000 : 5000);
    },
    [drop],
  );
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(6.5rem+env(safe-area-inset-bottom))] z-[70] flex flex-col items-center gap-2 px-4 md:bottom-6 md:items-end md:px-6"
      >
        <AnimatePresence>
          {items.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ y: 16, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 8, opacity: 0 }}
              transition={spring.smooth}
              className="pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-orv-md bg-orv-inverse py-2.5 pl-4 pr-2.5 text-orv-on-inverse shadow-orv-float"
            >
              {t.tone === 'success' || t.tone === 'danger' ? (
                <span
                  aria-hidden
                  className={cn(
                    'size-2 shrink-0 rounded-full',
                    t.tone === 'success' ? 'bg-orv-success' : 'bg-orv-danger',
                  )}
                />
              ) : null}
              <div className="min-w-0 flex-1 py-0.5">
                <p className="text-[14px] font-medium">{t.title}</p>
                {t.body ? <p className="truncate text-callout opacity-70">{t.body}</p> : null}
              </div>
              {t.action ? (
                <button
                  type="button"
                  onClick={() => {
                    t.action!.run();
                    drop(t.id);
                  }}
                  className="h-8 shrink-0 rounded-orv-sm bg-[color-mix(in_srgb,var(--orv-on-inverse)_14%,transparent)] px-3 text-[13px] font-semibold"
                >
                  {t.action.label}
                </button>
              ) : null}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastCtx.Provider>
  );
}

// ---------------------------------------------------------------- loading (spec 0007 B: every data view has one)
/** A quiet placeholder block; give it the size of what will appear so nothing jumps when data lands. */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden className={cn('skeleton block', className)} />;
}

/** Rows shaped like list items (avatar/icon, two lines, a trailing value). */
export function SkeletonRows({
  rows = 4,
  icon = true,
  label = 'Loading',
  className,
}: {
  rows?: number;
  icon?: boolean;
  label?: string;
  className?: string;
}) {
  return (
    <div role="status" aria-label={label} aria-busy className={cn('flex flex-col gap-2', className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="card flex items-center gap-3 p-3" style={{ opacity: 1 - i * 0.14 }}>
          {icon ? <Skeleton className="h-9 w-9 shrink-0 !rounded-full" /> : null}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-3.5" />
            <Skeleton className="h-3 w-2/5" />
          </div>
          <Skeleton className="h-4 w-14" />
        </div>
      ))}
    </div>
  );
}

/** Cards in a grid (dashboard tiles, people, documents). */
export function SkeletonCards({
  count = 3,
  className,
  label = 'Loading',
}: {
  count?: number;
  className?: string;
  label?: string;
}) {
  return (
    <div role="status" aria-label={label} aria-busy className={cn('grid gap-3 md:grid-cols-2', className)}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="card flex flex-col gap-3 p-5">
          <div className="flex items-center gap-3">
            <Skeleton className="h-10 w-10 shrink-0 !rounded-full" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-3.5 w-1/2" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </div>
          <Skeleton className="h-16" />
        </div>
      ))}
    </div>
  );
}
