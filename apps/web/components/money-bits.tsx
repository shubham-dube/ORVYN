'use client';

/** Small pieces every Money view shares (spec 0027 §E): category tiles, source marks, amounts and budget rings. */
import { type Category, formatMoney, type Transaction } from '@orvyn/contracts';
import {
  ArrowLeftRight,
  BadgePercent,
  Banknote,
  Briefcase,
  Car,
  Circle,
  Clapperboard,
  Fuel,
  Gift,
  GraduationCap,
  HeartPulse,
  House,
  type LucideIcon,
  Plane,
  PlusCircle,
  Receipt,
  Repeat,
  ShoppingBag,
  ShoppingBasket,
  Sparkles,
  TrendingUp,
  Undo2,
  Utensils,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { sourceMarks } from '@/lib/money-view';

export const CATEGORY_ICONS: Record<string, LucideIcon> = {
  utensils: Utensils,
  'shopping-basket': ShoppingBasket,
  car: Car,
  fuel: Fuel,
  'shopping-bag': ShoppingBag,
  receipt: Receipt,
  house: House,
  'heart-pulse': HeartPulse,
  clapperboard: Clapperboard,
  repeat: Repeat,
  plane: Plane,
  'graduation-cap': GraduationCap,
  sparkles: Sparkles,
  gift: Gift,
  'trending-up': TrendingUp,
  'badge-percent': BadgePercent,
  circle: Circle,
  briefcase: Briefcase,
  banknote: Banknote,
  'undo-2': Undo2,
  'plus-circle': PlusCircle,
  'arrow-left-right': ArrowLeftRight,
};

/** A category's place colour (a label token). */
export const catColour = (c?: Category | null) => `var(--orv-label-${c?.colour ?? 'slate'})`;

export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const dayIn = (d: Date, tz = zone()) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);

/** The category's icon on a soft tile of its colour; a transfer or a debt gets its own quiet mark. */
export function CatTile({
  c,
  tx,
  size = 'md',
}: {
  c?: Category | null;
  tx?: Transaction;
  size?: 'sm' | 'md';
}) {
  const Icon = tx?.transfer
    ? ArrowLeftRight
    : tx?.refundOf
      ? Undo2
      : (CATEGORY_ICONS[c?.icon ?? 'circle'] ?? Circle);
  const colour = tx?.transfer || (!c && !tx?.refundOf) ? 'var(--orv-text2)' : catColour(c);
  return (
    <span
      aria-hidden
      className={cn('grid shrink-0 place-items-center rounded-orv-sm', size === 'sm' ? 'size-7' : 'size-9')}
      style={{ color: colour, background: `color-mix(in srgb, ${colour} var(--orv-tile-mix), transparent)` }}
    >
      <Icon size={size === 'sm' ? 14 : 16} strokeWidth={1.75} />
    </span>
  );
}

/** `SMS · Mail`: where this one payment was seen. */
export function SourceMarks({
  tx,
  className,
}: {
  tx: Pick<Transaction, 'source' | 'seenIn'>;
  className?: string;
}) {
  const marks = sourceMarks(tx);
  return (
    <span
      className={cn('inline-flex shrink-0 items-center gap-1', className)}
      aria-label={`Seen in ${marks.join(' and ')}`}
    >
      {marks.map((m) => (
        <span
          key={m}
          className="inline-flex h-[18px] items-center rounded-orv-xs border border-orv-line px-1 text-label normal-case tracking-normal text-orv-text2"
        >
          {m}
        </span>
      ))}
    </span>
  );
}

/** An amount: money in is `+₹` in success; a row that isn't counted is struck and quiet. */
export function Amount({
  tx,
  className,
}: {
  tx: Pick<
    Transaction,
    'amountMinor' | 'currency' | 'direction' | 'counted' | 'transfer' | 'iouId' | 'refundOf' | 'reviewed'
  >;
  className?: string;
}) {
  // a credit still waiting for a yes is pending, not refused: only an answered one is struck
  const quiet = (!tx.counted && !tx.iouId && !tx.refundOf && tx.reviewed) || tx.transfer;
  return (
    <span
      className={cn(
        'tabular shrink-0 whitespace-nowrap font-semibold',
        tx.direction === 'credit' && !quiet && 'text-orv-success',
        quiet && 'text-orv-text3 line-through decoration-orv-text3',
        className,
      )}
    >
      {tx.direction === 'credit' ? '+' : ''}
      {formatMoney(tx.amountMinor, tx.currency)}
    </span>
  );
}

/** A small ring: how much of a budget is used (accent, warning past 85 %, danger past 100 %). */
export function Ring({ ratio, size = 22, label }: { ratio: number; size?: number; label?: string }) {
  const r = (size - 4) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, ratio));
  const tone = ratio > 1 ? 'var(--orv-danger)' : ratio > 0.85 ? 'var(--orv-warning)' : 'var(--orv-accent)';
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className="shrink-0 -rotate-90"
    >
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--orv-track)" strokeWidth={3} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={tone}
        strokeWidth={3}
        strokeLinecap="round"
        strokeDasharray={`${v * c} ${c}`}
      />
    </svg>
  );
}

/** A section card's head: an overline, an optional count, and actions on the right. */
export function CardHead({
  title,
  count,
  children,
  id,
}: {
  title: string;
  count?: number;
  children?: React.ReactNode;
  id?: string;
}) {
  return (
    <div className="flex min-h-8 items-center gap-2">
      <h2 id={id} className="text-label uppercase text-orv-text2">
        {title}
      </h2>
      {count ? <span className="tabular text-caption text-orv-text3">{count}</span> : null}
      <span className="flex-1" />
      {children}
    </div>
  );
}

export const txName = (t: Transaction, c?: Category | null) => t.title || t.merchant || c?.name || 'Payment';
