'use client';

/**
 * The parts Money v3's pages are made of (spec 0034 §12, the Money redesign): a panel with its heading and total, a
 * row with a lettered tile, pills, figures, and the two button sizes. Sizes and colours are the design's, from the
 * tokens only.
 */
import { formatMoney } from '@orvyn/contracts';
import { institutionOf } from '@orvyn/money';
import { ArrowLeft, FileDown, ListChecks, Plus } from 'lucide-react';
import { motion } from 'motion/react';
import Link from 'next/link';
import { type ComponentProps, forwardRef, type ReactNode } from 'react';
import { Spinner } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { spring } from '@/lib/motion';

/** ₹1,23,456 and −₹1,234 (a true minus). */
export const money = (minor: number) => `${minor < 0 ? '−' : ''}${formatMoney(Math.abs(minor))}`;
/** +₹52,000 / −₹54,460 */
export const signedMoney = (minor: number) => `${minor < 0 ? '−' : '+'}${formatMoney(Math.abs(minor))}`;

/** A bank's colour for its tile, so the same bank looks the same on every page. */
const BANK: Record<string, string> = {
  hdfc: '#123F8C',
  icici: '#A8501C',
  sbi: '#1B6FA8',
  kotak: '#B3261E',
  axis: '#8A1F4D',
  idfc: '#7A1F2B',
  yes: '#1D4E89',
  indusind: '#7B2D26',
  pnb: '#9C1C37',
  bob: '#C25B12',
  au: '#5B2C83',
  federal: '#1C5A9C',
  amex: '#1F6FB2',
  paytm: '#1B5FA8',
  phonepe: '#5F259F',
  gpay: '#1A73E8',
};
export const bankColour = (institution?: string | null, kind?: string) =>
  kind === 'cash'
    ? 'var(--orv-success)'
    : ((institution && BANK[institution.toLowerCase()]) ?? 'var(--orv-text2)');

/** The banks whose own mark is bundled in public/banks (never fetched from anyone else: that would say which banks
 * you use). Keyed by the name ORVYN files a bank under (`institutionOf`). */
const LOGO: Record<string, string> = {
  HDFC: 'hdfc.svg',
  ICICI: 'icici.svg',
  SBI: 'sbi.svg',
  Axis: 'axis.svg',
  Kotak: 'kotak.svg',
  Amex: 'amex.png',
  IDFC: 'idfc.svg',
  'Yes Bank': 'yes.svg',
  IndusInd: 'indusind.svg',
  AU: 'au.svg',
  RBL: 'rbl.svg',
  Federal: 'federal.svg',
  'Bank of Baroda': 'bob.svg',
  PNB: 'pnb.svg',
  Canara: 'canara.svg',
  'Union Bank': 'union.svg',
  IDBI: 'idbi.svg',
  Bandhan: 'bandhan.svg',
  'Indian Overseas Bank': 'iob.svg',
  'Indian Bank': 'indian.svg',
  'Standard Chartered': 'sc.svg',
  HSBC: 'hsbc.svg',
  Citi: 'citi.svg',
  DBS: 'dbs.svg',
};
/** The bank's own mark for an institution ("hdfc", "State Bank of India", "AU Small Finance Bank"), or null. */
export const bankLogo = (institution?: string | null): string | null => {
  if (!institution) return null;
  const name =
    institutionOf(institution) ??
    Object.keys(LOGO).find((k) => k.toLowerCase() === institution.toLowerCase());
  return name && LOGO[name] ? `/banks/${LOGO[name]}` : null;
};

/** A white panel (radius 20, padding 20): the design's one container. */
export function Panel({
  title,
  total,
  aside,
  sub,
  children,
  className,
  label,
  id,
}: {
  title?: ReactNode;
  total?: ReactNode;
  aside?: ReactNode;
  sub?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** the region's name, when it differs from the title */
  label?: string;
  id?: string;
}) {
  return (
    <section
      id={id}
      aria-label={label ?? (typeof title === 'string' ? title : undefined)}
      className={cn('mv-panel min-w-0 rounded-[20px] border border-orv-line bg-orv-surface p-5', className)}
    >
      {title !== undefined ? (
        <div className={cn('flex min-w-0 items-center gap-2.5', sub ? 'mb-0.5' : 'mb-3')}>
          <h2 className="min-w-0 flex-1 text-[16px] font-semibold leading-[1.3] tracking-[-0.01em]">
            {title}
          </h2>
          {total !== undefined ? (
            <span className="tabular whitespace-nowrap font-semibold">{total}</span>
          ) : null}
          {aside}
        </div>
      ) : null}
      {sub ? <p className="mb-3.5 text-[13px] text-orv-text2">{sub}</p> : null}
      {children}
    </section>
  );
}

/** The 34 px rounded square with a letter, a mark or an icon. */
export function Tile({
  children,
  colour,
  soft,
  size = 34,
  bank,
}: {
  children: ReactNode;
  /** the account's bank: its own mark on white when ORVYN has it, else the coloured letter */
  bank?: string | null;
  /** a solid tile with white letters */
  colour?: string;
  /** a soft tile: 'accent' | 'warning' | 'neutral' | 'success' | 'danger' */
  soft?: 'accent' | 'warning' | 'neutral' | 'success' | 'danger';
  size?: number;
}) {
  const tone = soft
    ? {
        accent: 'bg-orv-accent-soft text-orv-accent-ink',
        warning: 'bg-orv-warning-soft text-orv-warning',
        neutral: 'bg-orv-sunken text-orv-text2',
        success: 'bg-orv-success-soft text-orv-success',
        danger: 'bg-orv-danger-soft text-orv-danger',
      }[soft]
    : 'text-white';
  const logo = soft ? null : bankLogo(bank);
  if (logo)
    return (
      <span
        aria-hidden
        className="flex flex-none items-center justify-center border border-orv-line bg-white"
        style={{ width: size, height: size, borderRadius: size >= 40 ? 12 : 10 }}
      >
        <img src={logo} alt="" width={size * 0.66} height={size * 0.66} className="object-contain" />
      </span>
    );
  return (
    <span
      aria-hidden
      className={cn('flex flex-none items-center justify-center rounded-[10px] font-semibold', tone)}
      style={{
        width: size,
        height: size,
        fontSize: size * 0.42,
        background: soft ? undefined : colour,
        borderRadius: size >= 40 ? 12 : 10,
      }}
    >
      {children}
    </span>
  );
}

type RowBase = {
  tile?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  /** under the value: "check it", "4 days", "of ₹2,00,000" */
  note?: ReactNode;
  noteTone?: 'warning' | 'muted' | 'danger' | 'success';
  valueTone?: 'success' | 'danger' | 'warning';
  className?: string;
  /** padding: 9 (lists), 6 (tight lists) */
  tight?: boolean;
};

function RowInside({ tile, title, sub, value, note, noteTone = 'muted', valueTone }: RowBase) {
  return (
    <>
      {tile}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium leading-[1.35]">{title}</span>
        {sub ? <span className="block text-[13px] leading-[1.4] text-orv-text2">{sub}</span> : null}
      </span>
      {value !== undefined || note ? (
        <span className="flex-none text-right">
          {value !== undefined ? (
            <span
              className={cn(
                'tabular block whitespace-nowrap font-semibold',
                valueTone === 'success' && 'text-orv-success',
                valueTone === 'danger' && 'text-orv-danger',
                valueTone === 'warning' && 'text-orv-warning',
              )}
            >
              {value}
            </span>
          ) : null}
          {note ? (
            <span
              className={cn(
                'tabular block whitespace-nowrap text-[12px]',
                noteTone === 'warning' && 'text-orv-warning',
                noteTone === 'danger' && 'text-orv-danger',
                noteTone === 'success' && 'text-orv-success',
                noteTone === 'muted' && 'text-orv-text3',
              )}
            >
              {note}
            </span>
          ) : null}
        </span>
      ) : null}
    </>
  );
}

const rowClass = (tight?: boolean, extra?: string) =>
  cn(
    'flex min-w-0 items-center gap-3 border-t border-orv-line text-orv-text first:border-t-0',
    tight ? 'py-1.5' : 'py-[9px]',
    extra,
  );

/** A row in a panel's list: tile, two lines, an amount. Rows after the first get a line above. */
export function Row(p: RowBase & { href?: string; onClick?(): void; label?: string }) {
  if (p.href)
    return (
      <Link
        href={p.href}
        aria-label={p.label}
        className={rowClass(p.tight, cn('orv-row-press', p.className))}
      >
        <RowInside {...p} />
      </Link>
    );
  if (p.onClick)
    return (
      <button
        type="button"
        onClick={p.onClick}
        aria-label={p.label}
        className={rowClass(p.tight, cn('orv-row-press w-full text-left', p.className))}
      >
        <RowInside {...p} />
      </button>
    );
  return (
    <div className={rowClass(p.tight, p.className)}>
      <RowInside {...p} />
    </div>
  );
}

/** A small rounded label: "−₹1,760 since yesterday", "Due Sat 26 Dec", a count. */
export function Pill({
  children,
  tone = 'neutral',
  className,
}: {
  children: ReactNode;
  tone?: 'neutral' | 'success' | 'warning' | 'accent' | 'danger';
  className?: string;
}) {
  return (
    <span
      className={cn(
        'tabular inline-flex h-6 flex-none items-center gap-[5px] whitespace-nowrap rounded-full px-[9px] text-[12px] font-medium',
        {
          neutral: 'bg-orv-sunken text-orv-text2',
          success: 'bg-orv-success-soft text-orv-success',
          warning: 'bg-orv-warning-soft text-orv-warning',
          accent: 'bg-orv-accent-soft text-orv-accent-ink',
          danger: 'bg-orv-danger-soft text-orv-danger',
        }[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** A figure: a label, the amount (22 px), a line under it. */
export function Figure({
  label,
  value,
  sub,
  tone,
  big,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'warning' | 'danger' | 'success';
  big?: boolean;
}) {
  return (
    <span className="block min-w-0">
      <span className="block text-[13px] text-orv-text2">{label}</span>
      <span
        className={cn(
          'tabular block whitespace-nowrap font-semibold',
          big
            ? 'text-[44px] leading-[1.1] tracking-[-0.035em]'
            : 'text-[22px] leading-[1.3] tracking-[-0.015em]',
          tone === 'warning' && 'text-orv-warning',
          tone === 'danger' && 'text-orv-danger',
          tone === 'success' && 'text-orv-success',
        )}
      >
        {value}
      </span>
      {sub ? <span className="block text-[12px] text-orv-text3">{sub}</span> : null}
    </span>
  );
}

type BtnTone = 'secondary' | 'primary' | 'soft' | 'ghost' | 'danger';
const btnTone: Record<BtnTone, string> = {
  secondary: 'border border-orv-line-strong bg-orv-surface text-orv-text hover:bg-orv-raised',
  primary: 'border border-orv-accent-fill bg-orv-accent-fill text-orv-on-accent hover:brightness-110',
  soft: 'border-0 bg-orv-accent-soft text-orv-accent-ink hover:brightness-[.97]',
  ghost: 'border-0 bg-transparent text-orv-text2 hover:bg-orv-fill hover:text-orv-text',
  danger: 'border border-orv-danger bg-orv-danger text-white hover:brightness-110',
};
/** 36 px (md) or 32 px (sm) buttons, radius 10, as the design draws them; 52 px (lg) for a phone-width action. */
export const btnClass = (tone: BtnTone = 'secondary', size: 'sm' | 'md' | 'lg' = 'md', extra?: string) =>
  cn(
    'inline-flex flex-none select-none items-center justify-center gap-[7px] whitespace-nowrap font-medium leading-none transition-[background,filter,transform,opacity] duration-150 active:scale-[.97] disabled:cursor-not-allowed disabled:opacity-50',
    size === 'sm' && 'h-8 rounded-[10px] px-[13px] text-[13px]',
    size === 'md' && 'h-9 rounded-[10px] px-[13px] text-[14px]',
    size === 'lg' && 'h-[52px] rounded-[14px] px-[18px] text-[15px]',
    btnTone[tone],
    extra,
  );

export const Btn = forwardRef<
  HTMLButtonElement,
  ComponentProps<'button'> & { tone?: BtnTone; size?: 'sm' | 'md' | 'lg'; busy?: boolean }
>(function Btn({ tone, size, busy, className, children, disabled, type, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={btnClass(tone, size, className)}
      {...rest}
    >
      {busy ? <Spinner className="h-3.5 w-3.5" /> : null}
      {children}
    </button>
  );
});

export function BtnLink({
  href,
  tone,
  size,
  className,
  children,
  'aria-label': label,
}: {
  href: string;
  tone?: BtnTone;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  children: ReactNode;
  'aria-label'?: string;
}) {
  return (
    <Link href={href} aria-label={label} className={btnClass(tone, size, className)}>
      {children}
    </Link>
  );
}

/** A thin bar track (8 px): parts in their colours, left to right. */
export function Track({
  parts,
  height = 8,
  label,
}: {
  parts: { share: number; colour: string; hatch?: boolean }[];
  height?: number;
  label?: string;
}) {
  return (
    <div
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className="flex gap-0.5 overflow-hidden bg-orv-sunken"
      style={{ height, borderRadius: height }}
    >
      {parts.map((p, i) =>
        p.share > 0 ? (
          <motion.span
            key={i}
            initial={{ width: 0 }}
            animate={{ width: `${Math.min(100, p.share * 100)}%` }}
            transition={spring.gentle}
            style={{ background: p.hatch ? HATCH : p.colour }}
          />
        ) : null,
      )}
    </div>
  );
}

/** The hatched grey of stable debt: kept on purpose, not today's problem. */
export const HATCH = 'repeating-linear-gradient(135deg,var(--orv-hatch-a) 0 6px,var(--orv-hatch-b) 6px 8px)';

/** A coloured square and its words, for a bar's key. */
export function Key({
  colour,
  hatch,
  label,
  value,
}: {
  colour?: string;
  hatch?: boolean;
  label: string;
  value: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className="size-[9px] rounded-[3px]" style={{ background: hatch ? HATCH : colour }} />
      <span className="text-orv-text2">{label}</span>
      <span className="tabular font-semibold">{value}</span>
    </span>
  );
}

/** The design's quiet note box (raised, radius 14). */
export function Note({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-[14px] bg-orv-raised px-3.5 py-3 text-[13px] text-orv-text2', className)}>
      {children}
    </div>
  );
}

/** Money's own header: the title, the five views, and Check balances · Import · Add. */
export function MoneyHeader<V extends string>({
  view,
  views,
  onView,
  onAdd,
  checkHref = '/money/check',
  importHref = '/money/import',
}: {
  view: V;
  views: readonly { value: V; label: string }[];
  onView(v: V): void;
  onAdd(): void;
  checkHref?: string;
  importHref?: string;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3">
      <h1 className="text-[30px] font-semibold leading-[1.2] tracking-[-0.025em]">Money</h1>
      <div
        role="radiogroup"
        aria-label="Money view"
        className="flex gap-0.5 rounded-[12px] bg-orv-sunken p-[3px]"
        onKeyDown={(e) => {
          const i = views.findIndex((x) => x.value === view);
          const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (!step) return;
          e.preventDefault();
          const next = views[(i + step + views.length) % views.length]!;
          onView(next.value);
          (e.currentTarget.querySelector(`[data-view="${next.value}"]`) as HTMLElement | null)?.focus();
        }}
      >
        {views.map((v) => {
          const on = v.value === view;
          return (
            <button
              key={v.value}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              data-view={v.value}
              onClick={() => onView(v.value)}
              className={cn(
                'relative flex h-8 items-center rounded-[9px] px-3.5 text-[14px] transition-colors duration-150',
                on ? 'font-semibold text-orv-text' : 'font-medium text-orv-text2 hover:text-orv-text',
              )}
            >
              {on ? (
                <motion.span
                  layoutId="money-view"
                  transition={spring.snappy}
                  className="absolute inset-0 rounded-[9px] bg-orv-surface shadow-[0_1px_2px_rgba(0,0,0,.06)]"
                />
              ) : null}
              <span className="relative">{v.label}</span>
            </button>
          );
        })}
      </div>
      <span className="flex-1" />
      <div className="flex flex-wrap items-center gap-2">
        <BtnLink href={checkHref}>
          <ListChecks size={16} aria-hidden /> Check balances
        </BtnLink>
        <BtnLink href={importHref}>
          <FileDown size={16} aria-hidden /> Import
        </BtnLink>
        <Btn tone="primary" onClick={onAdd} title="Add (N)">
          <Plus size={16} aria-hidden /> Add
        </Btn>
      </div>
    </header>
  );
}

/** A page under Money: back, the title and a line under it, and an action on the right. */
export function SubHeader({
  title,
  sub,
  back = '/money',
  actions,
}: {
  title: ReactNode;
  sub?: ReactNode;
  back?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2.5">
      <Link
        href={back}
        aria-label="Back"
        className="flex size-9 flex-none items-center justify-center rounded-[10px] border border-orv-line-strong bg-orv-surface text-orv-text transition-[background,transform] hover:bg-orv-raised active:scale-[.96]"
      >
        <ArrowLeft size={18} aria-hidden />
      </Link>
      <div className="min-w-0 flex-1">
        <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em]">{title}</h1>
        {sub ? <p className="mt-0.5 text-orv-text2">{sub}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

// ------------------------------------------------------------------ a card, as it looks in the hand

/** A card face's colour: the bank's deep shade; a second card on one limit is graphite, a borrowed one plum. */
const FACE: Record<string, string> = {
  icici: '#7A2E12',
  hdfc: '#123F8C',
  sbi: '#0D6470',
  kotak: '#8E1D17',
  axis: '#8A1F4D',
  idfc: '#6B1A25',
  yes: '#1D4E89',
  indusind: '#6E2721',
};
export const faceColour = (institution?: string | null, i = 0, borrowed = false) =>
  borrowed ? '#8A1F4D' : i > 0 ? '#2B2B30' : ((institution && FACE[institution.toLowerCase()]) ?? '#2B2B30');
const NETWORK: Record<string, string> = {
  visa: 'VISA',
  mastercard: 'MC',
  rupay: 'RuPay',
  amex: 'AMEX',
  diners: 'Diners',
};
/** "ICICI Coral" on an ICICI card is "Coral"; a name that is only the bank stays whole. */
export const faceName = (name: string, institution?: string | null) => {
  const short = institution ? name.replace(new RegExp(`^${institution}\\s+`, 'i'), '').trim() : name;
  return !short || /^card$/i.test(short) ? name : short;
};

export function CardChip({ className }: { className?: string }) {
  return (
    <svg aria-hidden width="34" height="26" viewBox="0 0 34 26" className={className}>
      <rect width="34" height="26" rx="5" fill="#E3C983" />
      <path d="M0 9h11v8H0M34 9H23v8h11M11 0v26M23 0v26" fill="none" stroke="#9C7F38" strokeWidth="1.2" />
    </svg>
  );
}

/** The card face (credit-card proportions): name, Credit or the holder, chip, last digits, network. */
export function CardFace({
  name,
  sub = 'Credit',
  last4,
  network,
  colour,
  width = 250,
  digits = 'short',
  number,
  corner,
  className,
  bank,
}: {
  name: string;
  sub?: string | null;
  last4?: string | null;
  network?: string | null;
  colour: string;
  width?: number | string;
  digits?: 'short' | 'long';
  /** the whole number, grouped, when it may be shown (a shared link once allowed) */
  number?: string | null;
  /** top-right: the contactless mark by default, or a tick box */
  corner?: ReactNode;
  className?: string;
  /** the card's bank: its mark sits on a small white chip by the name */
  bank?: string | null;
}) {
  const logo = bankLogo(bank);
  return (
    <div
      className={cn('flex max-w-full flex-none flex-col rounded-[16px] px-[18px] py-4 text-white', className)}
      style={{
        width,
        aspectRatio: '1.586',
        background: colour,
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,.18), 0 8px 20px rgba(23,23,26,.16)',
      }}
    >
      <div className="flex items-start gap-2 text-[14px] font-semibold">
        {logo ? (
          <span aria-hidden className="grid size-[26px] flex-none place-items-center rounded-[8px] bg-white">
            <img src={logo} alt="" width={18} height={18} className="object-contain" />
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate">
          {name}
          {sub ? <span className="block text-[12px] font-normal opacity-[.86]">{sub}</span> : null}
        </span>
        {corner ?? (
          <svg
            aria-hidden
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            className="opacity-90"
          >
            <path d="M8.5 7.5a6 6 0 0 1 0 9M12 5a10 10 0 0 1 0 14M5 10a2.5 2.5 0 0 1 0 4" />
          </svg>
        )}
      </div>
      <span className="flex-1" />
      <CardChip className="mb-2.5" />
      <div className="flex items-end gap-2.5">
        <span className="tabular flex-1 whitespace-nowrap text-[16px] tracking-[.06em]">
          {number ?? (
            <>
              {digits === 'long' ? '•••• •••• •••• ' : '•••• '}
              {last4 ?? '····'}
            </>
          )}
        </span>
        {network ? (
          <span className="text-[13px] font-semibold">{NETWORK[network] ?? network.toUpperCase()}</span>
        ) : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- loading: the shape of the view that is coming

const Bone = ({ className }: { className?: string }) => (
  <span aria-hidden className={cn('skeleton block', className)} />
);
const BoneCard = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={cn('rounded-[20px] border border-orv-line bg-orv-surface p-5', className)}>{children}</div>
);
const BoneRows = ({ n }: { n: number }) => (
  <div className="flex flex-col">
    {Array.from({ length: n }, (_, i) => (
      <div key={i} className="flex items-center gap-3 py-3" style={{ opacity: 1 - i * 0.1 }}>
        <Bone className="h-[34px] w-[34px] flex-none !rounded-[10px]" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Bone className="h-3.5 w-1/2" />
          <Bone className="h-3 w-1/3" />
        </div>
        <Bone className="h-4 w-16" />
      </div>
    ))}
  </div>
);
const BoneCardFace = () => <Bone className="aspect-[1.586] w-full max-w-[280px] !rounded-[16px]" />;

/**
 * What shows for the moment before the device's copy is read: the view's own layout in quiet shapes, so nothing jumps
 * when the numbers land.
 */
export function MoneySkeleton({ view }: { view: 'now' | 'spending' | 'accounts' | 'cards' | 'history' }) {
  return (
    <div role="status" aria-label="Loading Money" aria-busy className="animate-[orv-in_.2s_ease-out]">
      {view === 'spending' ? (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-5">
            <BoneCard>
              <Bone className="h-3.5 w-28" />
              <Bone className="mt-3 h-10 w-44" />
              <Bone className="mt-4 h-6 w-40 !rounded-full" />
            </BoneCard>
            <BoneCard>
              <Bone className="mb-4 h-4 w-32" />
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-3 py-2.5">
                  <Bone className="h-[34px] w-[34px] flex-none !rounded-[10px]" />
                  <div className="flex flex-1 flex-col gap-2">
                    <Bone className="h-3.5 w-1/3" />
                    <Bone className="h-1.5 w-full !rounded-full" />
                  </div>
                </div>
              ))}
            </BoneCard>
          </div>
          <BoneCard>
            <Bone className="mb-3 h-4 w-24" />
            <BoneRows n={7} />
          </BoneCard>
        </div>
      ) : view === 'accounts' ? (
        <div className="grid gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
          <BoneCard>
            <Bone className="mb-3 h-4 w-24" />
            <BoneRows n={7} />
          </BoneCard>
          <div className="flex flex-col gap-5">
            <BoneCard>
              <div className="flex items-center gap-4">
                <Bone className="h-[54px] w-[54px] !rounded-[14px]" />
                <div className="flex flex-1 flex-col gap-2">
                  <Bone className="h-5 w-40" />
                  <Bone className="h-3.5 w-28" />
                </div>
                <Bone className="h-8 w-32" />
              </div>
            </BoneCard>
            <BoneCard>
              <BoneRows n={4} />
            </BoneCard>
          </div>
        </div>
      ) : view === 'cards' ? (
        <div className="flex flex-col gap-5">
          <BoneCard className="flex flex-wrap items-center gap-8">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex flex-col gap-2">
                <Bone className="h-3 w-20" />
                <Bone className="h-6 w-28" />
              </div>
            ))}
          </BoneCard>
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <BoneCard key={i}>
                <Bone className="mb-4 h-4 w-32" />
                <BoneCardFace />
                <Bone className="mt-4 h-2 w-full !rounded-full" />
              </BoneCard>
            ))}
          </div>
        </div>
      ) : view === 'history' ? (
        <div className="flex flex-col gap-5">
          <BoneCard>
            <Bone className="mb-4 h-4 w-40" />
            <Bone className="h-56 w-full !rounded-[12px]" />
          </BoneCard>
          <div className="grid gap-5 lg:grid-cols-2">
            <BoneCard>
              <BoneRows n={5} />
            </BoneCard>
            <BoneCard>
              <BoneRows n={5} />
            </BoneCard>
          </div>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <BoneCard>
            <Bone className="h-3.5 w-24" />
            <Bone className="mt-3 h-11 w-52" />
            <Bone className="mt-6 h-3 w-full !rounded-full" />
            <Bone className="mt-6 h-32 w-full !rounded-[12px]" />
          </BoneCard>
          <BoneCard>
            <BoneRows n={5} />
          </BoneCard>
        </div>
      )}
    </div>
  );
}
