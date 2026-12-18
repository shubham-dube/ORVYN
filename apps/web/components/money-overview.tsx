'use client';

/**
 * Money → Overview (spec 0027 §E): the month in one card, what waits for a look (one tap or one key each), what is
 * worth a look, the latest payments — and on the side what is coming, where the money went, budgets and people.
 */
import { type Category, formatMoney, type Iou, type Transaction } from '@orvyn/contracts';
import { budgetProgress, myShare, refundCandidates, summarise, type UpcomingItem } from '@orvyn/money';
import {
  ArrowLeftRight,
  Check,
  CircleSlash,
  Divide,
  HandCoins,
  MoreHorizontal,
  Plus,
  Undo2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useMemo } from 'react';
import { useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { dueWords, monthDelta, paceBar, safeLine, wholeRupees } from '@/lib/money-view';
import { spring } from '@/lib/motion';
import { acctName, PaymentRow } from './money-activity';
import { Amount, CardHead, CatTile, catColour, dayIn, Ring, SourceMarks, txName, zone } from './money-bits';
import { likelyCategories, linkRefund, useMonthInsights, useProfiles } from './money-brain';
import { useHand } from './money-hand';
import { usePick } from './pick';

const fmt = (m: number) => formatMoney(m);
const monthShort = (m: string) =>
  new Date(`${m}-01T12:00:00`).toLocaleDateString(undefined, { month: 'short' });
const prevOf = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
};

/** Money that only moves stays out of every sum (spec 0014): uncounted rows count as transfers. */
export function useCounting() {
  const { transactions } = useMoney();
  return useMemo(() => transactions.map((t) => (t.counted ? t : { ...t, transfer: true })), [transactions]);
}

// ------------------------------------------------------------------ 1. the month in one card

export function MonthSummary({ month, onHand }: { month: string; onHand(): void }) {
  const { pace, upcoming } = useMonthInsights(month);
  const counting = useCounting();
  const tz = zone();
  const s = useMemo(() => summarise(counting, month, tz), [counting, month, tz]);
  const h = useHand();
  const current = month === dayIn(new Date(), tz).slice(0, 7);
  const delta = monthDelta(pace);
  const bar = paceBar(pace);
  const due = upcoming.reduce((a, u) => a + u.amountMinor, 0);
  const tiles: { label: string; value: string; sub?: string; tone?: string; onClick?(): void }[] = [
    { label: 'Came in', value: fmt(s.earnedMinor), tone: s.earnedMinor ? 'text-orv-success' : undefined },
    {
      label: 'In hand',
      value: h.known ? `${h.inHandMinor < 0 ? '−' : ''}${fmt(Math.abs(h.inHandMinor))}` : 'Set up',
      tone: h.inHandMinor < 0 ? 'text-orv-danger' : !h.known ? 'text-orv-accent-ink' : undefined,
      onClick: onHand,
    },
    {
      label: 'Safe a day',
      value: current && pace.safePerDayMinor !== null ? fmt(wholeRupees(pace.safePerDayMinor)) : '—',
      sub: current && pace.safePerDayMinor === null ? 'Set a budget' : undefined,
    },
    {
      label: 'Due in 14 days',
      value: current ? fmt(due) : '—',
      sub: current && upcoming.length ? `${upcoming.length} coming` : undefined,
    },
  ];
  return (
    <section aria-label="This month" className="card flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-label uppercase text-orv-text2">Spent</span>
          <p className="tabular text-display leading-none" aria-label="Spent this month">
            {fmt(pace.spentMinor)}
          </p>
        </div>
        {delta ? (
          <span
            className={cn(
              'tabular inline-flex h-7 items-center rounded-full px-2.5 text-caption font-semibold',
              delta.dir === 'up'
                ? 'bg-orv-warning-soft text-orv-warning'
                : delta.dir === 'down'
                  ? 'bg-orv-success-soft text-orv-success'
                  : 'bg-orv-fill text-orv-text2',
            )}
          >
            {delta.dir === 'up' ? '↑' : delta.dir === 'down' ? '↓' : '='} {delta.pct} % vs{' '}
            {monthShort(prevOf(month))}
          </span>
        ) : null}
      </div>
      {bar ? (
        <div className="flex flex-col gap-2">
          <div
            className="relative h-2 rounded-full bg-orv-track"
            role="img"
            aria-label={`${fmt(pace.spentMinor)} of ${bar.of === 'budget' ? 'a budget of' : 'last month’s'} ${fmt(bar.baseMinor)}`}
          >
            <div
              className={cn(
                'absolute inset-y-0 left-0 rounded-full',
                bar.over
                  ? 'bg-orv-danger'
                  : bar.fill > bar.tick + 0.04
                    ? 'bg-orv-warning'
                    : 'bg-orv-accent-fill',
              )}
              style={{ width: `${bar.fill * 100}%` }}
            />
            {current ? (
              <span
                aria-hidden
                title="Where today’s pace would be"
                className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-orv-text"
                style={{ left: `${bar.tick * 100}%` }}
              />
            ) : null}
          </div>
          <div className="tabular flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-callout">
            <span
              className={cn(
                'font-medium',
                pace.safePerDayMinor === 0 && current ? 'text-orv-danger' : 'text-orv-text',
              )}
            >
              {safeLine(pace, current, fmt)}
            </span>
            <span className="text-caption text-orv-text2">
              of {fmt(bar.baseMinor)} {bar.of === 'budget' ? 'budget' : `in ${monthShort(prevOf(month))}`}
            </span>
          </div>
        </div>
      ) : (
        <p className="tabular text-callout text-orv-text2">{safeLine(pace, current, fmt)}</p>
      )}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {tiles.map((t) => {
          const body = (
            <>
              <span className="text-caption text-orv-text2">{t.label}</span>
              <span className={cn('tabular text-heading', t.tone)}>{t.value}</span>
              {t.sub ? <span className="text-caption text-orv-text3">{t.sub}</span> : null}
            </>
          );
          return t.onClick ? (
            <button
              key={t.label}
              type="button"
              onClick={t.onClick}
              aria-label={`${t.label}: ${t.value}`}
              className="flex flex-col items-start gap-0.5 rounded-orv-md bg-orv-fill px-3 py-2.5 text-left transition-colors hover:bg-orv-fill-strong"
            >
              {body}
            </button>
          ) : (
            <div key={t.label} className="flex flex-col gap-0.5 rounded-orv-md bg-orv-fill px-3 py-2.5">
              {body}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ 2. to check

/** The answers a payment waiting for a look can get, each with Undo. */
export function useReview() {
  const { categories, transactions, ious, updateTransaction, removeTransaction, addTransaction, saveIou } =
    useMoney();
  const profiles = useProfiles();
  const toast = useToast();
  const { ask, picker } = usePick();
  const used = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of transactions) if (t.categoryId) m.set(t.categoryId, (m.get(t.categoryId) ?? 0) + 1);
    return m;
  }, [transactions]);
  const suggest = (t: Transaction): Category[] => likelyCategories(t, categories, profiles, used).slice(0, 3);
  const owed = ious.filter((d) => !d.settledAt && d.direction === 'owed_to_me');
  const undoable = async (t: Transaction, fields: Partial<Transaction>, title: string) => {
    const before = Object.fromEntries(
      Object.keys(fields).map((k) => [k, t[k as keyof Transaction]]),
    ) as Partial<Transaction>;
    await updateTransaction(t.id, fields);
    toast({ title, action: { label: 'Undo', run: () => void updateTransaction(t.id, before) } });
  };
  const name = (t: Transaction) =>
    txName(
      t,
      categories.find((c) => c.id === t.categoryId),
    );
  return {
    picker,
    suggest,
    owed,
    file: (t: Transaction, c: Category) =>
      undoable(
        t,
        { categoryId: c.id, reviewed: true, ...(t.direction === 'credit' ? { counted: true } : {}) },
        `${name(t)} · ${c.name}`,
      ),
    other: async (t: Transaction) => {
      const want = t.direction === 'credit' ? 'income' : 'expense';
      const v = await ask<string>(
        'Category',
        categories
          .filter((c) => !c.archived && c.kind === want)
          .map((c) => ({
            value: c.id,
            label: c.name,
            colour: catColour(c),
            selected: c.id === t.categoryId,
          })),
      );
      const c = categories.find((x) => x.id === v);
      if (c) await undoable(t, { categoryId: c.id, reviewed: true }, `${name(t)} · ${c.name}`);
    },
    notMine: async (t: Transaction) => {
      const { id: _id, ...rest } = t;
      await removeTransaction(t.id);
      toast({
        title: `Removed ${fmt(t.amountMinor)} · ${name(t)}`,
        body: 'Not yours, so it isn’t counted anywhere.',
        action: { label: 'Undo', run: () => void addTransaction(rest) },
      });
    },
    transfer: (t: Transaction) =>
      undoable(t, { transfer: true, reviewed: true }, `${name(t)}: your own transfer`),
    split: async (t: Transaction) => {
      const ways = await ask<number>(
        `Split ${fmt(t.amountMinor)}`,
        [2, 3, 4, 5, 6].map((n) => ({
          value: n,
          label: `${n} ways`,
          sub: `Your share ${fmt(myShare(t.amountMinor, n))}`,
        })),
      );
      if (!ways) return;
      const first = t.categoryId ? null : suggest(t)[0];
      await undoable(
        t,
        {
          amountMinor: myShare(t.amountMinor, ways),
          note: [t.note, `Split ${ways} ways of ${fmt(t.amountMinor)}`].filter(Boolean).join(' · '),
          reviewed: true,
          ...(first ? { categoryId: first.id } : {}),
        },
        `Split ${ways} ways: your share ${fmt(myShare(t.amountMinor, ways))}`,
      );
    },
    income: (t: Transaction) => {
      const first = t.categoryId ? null : suggest(t)[0];
      return undoable(
        t,
        { counted: true, reviewed: true, ...(first ? { categoryId: first.id } : {}) },
        `${fmt(t.amountMinor)} counts as income`,
      );
    },
    dontCount: (t: Transaction) =>
      undoable(t, { counted: false, reviewed: true }, `${fmt(t.amountMinor)} isn’t counted`),
    repaid: async (t: Transaction) => {
      let d: Iou | undefined = owed[0];
      if (owed.length > 1) {
        const id = await ask<string>(
          'Who paid you back?',
          owed.map((x) => ({
            value: x.id,
            label: x.person,
            sub: `${fmt(Math.max(0, x.amountMinor - x.paidMinor))} left`,
          })),
        );
        d = owed.find((x) => x.id === id);
      }
      if (!d) return;
      const paid = Math.min(d.amountMinor, d.paidMinor + t.amountMinor);
      const was = { paidMinor: d.paidMinor, settledAt: d.settledAt };
      await saveIou(d.id, {
        paidMinor: paid,
        ...(paid >= d.amountMinor ? { settledAt: new Date().toISOString() } : {}),
      });
      await updateTransaction(t.id, { counted: false, reviewed: true, iouId: d.id });
      const debt = d;
      toast({
        title: `${debt.person} paid back ${fmt(t.amountMinor)}`,
        action: {
          label: 'Undo',
          run: () => {
            void saveIou(debt.id, was);
            void updateTransaction(t.id, { counted: t.counted, reviewed: false, iouId: t.iouId });
          },
        },
      });
    },
    refund: async (t: Transaction, of: Transaction) => {
      const before = await linkRefund(transactions, categories, t.id, of.id, updateTransaction);
      if (before)
        toast({
          title: `Refund from ${of.merchant || 'that payment'}`,
          body: 'It comes off what that category spent.',
          tone: 'success',
          action: { label: 'Undo', run: () => void updateTransaction(t.id, before) },
        });
    },
    /** All fine: the rest are filed with their first suggestion (credits are only marked looked at). */
    allFine: async (list: Transaction[]) => {
      for (const t of list) {
        const first = t.direction === 'debit' && !t.categoryId && !t.transfer ? suggest(t)[0] : undefined;
        await updateTransaction(t.id, { reviewed: true, ...(first ? { categoryId: first.id } : {}) });
      }
      toast({
        title: `Filed ${list.length}`,
        action: {
          label: 'Undo',
          run: () =>
            list.forEach((t) => void updateTransaction(t.id, { reviewed: false, categoryId: t.categoryId })),
        },
      });
    },
  };
}

export type Review = ReturnType<typeof useReview>;

/** To check · N: a table-like list, every row answerable with one tap or one key (j/k, 1–3, x, t). */
export function ToCheck({
  items,
  review,
  onOpen,
  onAll,
}: {
  items: Transaction[];
  review: Review;
  onOpen(t: Transaction): void;
  onAll(): void;
}) {
  const { transactions } = useMoney();
  if (!items.length) return null;
  const shown = items.slice(0, 12);
  return (
    <section aria-label="To check" className="card flex flex-col gap-1 px-2 pb-2 pt-3 sm:px-3">
      <div className="px-2">
        <CardHead title="To check" count={items.length}>
          <span className="hidden text-caption text-orv-text3 lg:inline">
            <kbd className="orv-kbd">J</kbd> <kbd className="orv-kbd">K</kbd> move ·{' '}
            <kbd className="orv-kbd">1</kbd>–<kbd className="orv-kbd">3</kbd> file ·{' '}
            <kbd className="orv-kbd">X</kbd> not mine · <kbd className="orv-kbd">T</kbd> transfer
          </span>
          <Button size="sm" variant="secondary" onClick={() => void review.allFine(items)}>
            <Check size={14} /> All fine
          </Button>
        </CardHead>
      </div>
      <ul role="list" aria-label="New transactions" className="flex flex-col">
        <AnimatePresence initial={false}>
          {shown.map((t) => (
            <motion.li
              key={t.id}
              layout
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, x: 24 }}
              transition={spring.smooth}
            >
              <CheckRow
                t={t}
                review={review}
                onOpen={onOpen}
                refundOf={t.direction === 'credit' && !t.refundOf ? refundCandidates(t, transactions) : null}
              />
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      {items.length > shown.length ? (
        <button
          type="button"
          onClick={onAll}
          className="mx-2 mt-1 self-start text-callout font-semibold text-orv-accent-ink hover:underline"
        >
          {items.length - shown.length} more in Activity
        </button>
      ) : null}
      {review.picker}
    </section>
  );
}

const chip =
  'inline-flex h-7 items-center gap-1.5 rounded-full border border-orv-line bg-orv-surface px-2.5 text-caption font-medium transition-colors hover:border-orv-accent-fill hover:bg-orv-accent-soft';
const quietBtn =
  'inline-flex h-7 items-center gap-1 rounded-orv-sm px-2 text-caption text-orv-text2 transition-colors hover:bg-orv-fill hover:text-orv-text';

function CheckRow({
  t,
  review,
  onOpen,
  refundOf,
}: {
  t: Transaction;
  review: Review;
  onOpen(t: Transaction): void;
  refundOf: Transaction | null;
}) {
  const { categories, accounts } = useMoney();
  const c = categories.find((x) => x.id === t.categoryId);
  const a = accounts.find((x) => x.id === t.accountId);
  const credit = t.direction === 'credit';
  const sugg = review.suggest(t);
  const name = txName(t, c);
  const when = new Date(t.occurredAt);
  const today = dayIn(new Date());
  return (
    <div
      data-check-id={t.id}
      tabIndex={-1}
      className="group flex flex-col gap-2 rounded-orv-md px-2 py-2.5 outline-none transition-colors hover:bg-orv-fill focus:bg-orv-selected focus:ring-1 focus:ring-inset focus:ring-orv-accent-fill"
    >
      <div className="flex items-start gap-3">
        <CatTile c={c} tx={t} />
        <button type="button" data-check-open onClick={() => onOpen(t)} className="min-w-0 flex-1 text-left">
          <span className="block truncate text-body font-semibold">{name}</span>
          {t.rawMerchant && t.rawMerchant !== t.merchant ? (
            <span className="block truncate text-caption text-orv-text3">{t.rawMerchant}</span>
          ) : null}
          <span className="tabular flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-orv-text2">
            <span>
              {[
                acctName(a),
                dayIn(when) === today
                  ? null
                  : when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
                when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <SourceMarks tx={t} />
          </span>
        </button>
        <Amount tx={{ ...t, counted: true }} className="pt-0.5 text-heading" />
      </div>
      <div className="flex flex-wrap items-center gap-1.5 sm:pl-12">
        {credit ? (
          <>
            {refundOf ? (
              <button
                type="button"
                className={cn(chip, 'border-orv-accent-fill text-orv-accent-ink')}
                onClick={() => void review.refund(t, refundOf)}
              >
                <Undo2 size={12} aria-hidden /> Refund of {refundOf.merchant || 'a payment'}
              </button>
            ) : null}
            <button type="button" className={chip} onClick={() => void review.income(t)}>
              <Check size={12} aria-hidden /> Counts as income
            </button>
            {review.owed.length ? (
              <button type="button" className={chip} onClick={() => void review.repaid(t)}>
                <HandCoins size={12} aria-hidden /> Repaid by{' '}
                {review.owed.length === 1 ? review.owed[0]!.person : '…'}
              </button>
            ) : null}
            <button type="button" className={quietBtn} onClick={() => void review.dontCount(t)}>
              Don’t count
            </button>
          </>
        ) : (
          <>
            {sugg.map((s, i) => (
              <button
                key={s.id}
                type="button"
                aria-label={`File ${name} as ${s.name}`}
                className={cn(chip, i === 0 && 'border-orv-line-strong')}
                onClick={() => void review.file(t, s)}
              >
                <span aria-hidden className="size-2 rounded-full" style={{ background: catColour(s) }} />
                {s.name}
                <span className="ml-0.5 hidden group-focus:inline-flex">
                  <kbd className="orv-kbd !h-4 !min-w-4 !px-1">{i + 1}</kbd>
                </span>
              </button>
            ))}
            <button
              type="button"
              className={chip}
              aria-label={`Another category for ${name}`}
              onClick={() => void review.other(t)}
            >
              <MoreHorizontal size={12} aria-hidden /> Other
            </button>
            <span className="hidden flex-1 sm:block" aria-hidden />
            <button type="button" className={quietBtn} onClick={() => void review.notMine(t)}>
              <CircleSlash size={12} aria-hidden /> Not mine
            </button>
            <button type="button" className={quietBtn} onClick={() => void review.transfer(t)}>
              <ArrowLeftRight size={12} aria-hidden /> My transfer
            </button>
            <button type="button" className={quietBtn} onClick={() => void review.split(t)}>
              <Divide size={12} aria-hidden /> Split
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ recent

export function Recent({
  exclude,
  onOpen,
  onAll,
}: {
  exclude: Set<string>;
  onOpen(t: Transaction): void;
  onAll(): void;
}) {
  const { transactions } = useMoney();
  const list = transactions.filter((t) => !exclude.has(t.id)).slice(0, 5);
  return (
    <section aria-label="Recent" className="card flex flex-col gap-1 px-2 pb-2 pt-3 sm:px-3">
      <div className="px-2">
        <CardHead title="Recent">
          <Button size="sm" variant="ghost" onClick={onAll}>
            See all
          </Button>
        </CardHead>
      </div>
      {list.length ? (
        <ul role="list" aria-label="Recent payments" className="flex flex-col">
          {list.map((t) => (
            <li key={t.id}>
              <PaymentRow t={t} onOpen={onOpen} showDay />
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-2 pb-2 text-callout text-orv-text2">
          Nothing yet. Add one, import a statement, or turn on Payments from mail in Plans.
        </p>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ the side: upcoming, where it went, budgets

export function UpcomingCard({
  month,
  onOpen,
  onAddBill,
}: {
  month: string;
  onOpen(u: UpcomingItem): void;
  onAddBill(): void;
}) {
  const { upcoming } = useMonthInsights(month);
  const today = dayIn(new Date());
  return (
    <section aria-label="Upcoming" className="card flex flex-col gap-1 p-4">
      <CardHead title="Upcoming · 14 days">
        <Button size="sm" variant="ghost" aria-label="Add a bill" onClick={onAddBill}>
          <Plus size={14} />
        </Button>
      </CardHead>
      {upcoming.length ? (
        <ul className="flex flex-col">
          {upcoming.slice(0, 6).map((u, i) => {
            const d = new Date(`${u.date}T12:00:00`);
            return (
              <li key={`${u.kind}-${u.id ?? u.title}-${i}`}>
                <button
                  type="button"
                  onClick={() => onOpen(u)}
                  className="flex min-h-11 w-full items-center gap-3 rounded-orv-sm px-1 py-1.5 text-left transition-colors hover:bg-orv-fill"
                >
                  <span
                    className={cn(
                      'flex w-10 shrink-0 flex-col items-center rounded-orv-sm py-1 leading-none',
                      u.overdue ? 'bg-orv-warning-soft text-orv-warning' : 'bg-orv-fill text-orv-text',
                    )}
                    aria-hidden
                  >
                    <span className="text-label uppercase">
                      {d.toLocaleDateString(undefined, { month: 'short' })}
                    </span>
                    <span className="tabular text-heading">{d.getDate()}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body font-medium">{u.title}</span>
                    <span
                      className={cn(
                        'block text-caption',
                        u.overdue ? 'font-semibold text-orv-warning' : 'text-orv-text2',
                      )}
                    >
                      {dueWords(u.date, today)} ·{' '}
                      {u.kind === 'bill' ? 'Bill' : u.kind === 'repeating' ? 'Repeating' : 'Subscription'}
                    </span>
                  </span>
                  <span className="tabular text-body font-semibold">{fmt(u.amountMinor)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-callout text-orv-text2">Nothing due in the next two weeks.</p>
      )}
    </section>
  );
}

export function WhereItWent({ month, onAll }: { month: string; onAll(): void }) {
  const { categories, budgets } = useMoney();
  const counting = useCounting();
  const tz = zone();
  const s = useMemo(() => summarise(counting, month, tz), [counting, month, tz]);
  const prog = useMemo(() => budgetProgress(budgets, s), [budgets, s]);
  const total = s.spentMinor;
  const rows = s.byCategory.filter((b) => b.spentMinor > 0);
  const top = rows.slice(0, 5);
  const rest = rows.slice(5).reduce((a, b) => a + b.spentMinor, 0);
  const cat = (id: string | null) => categories.find((c) => c.id === id);
  return (
    <section aria-label="Where it went" className="card flex flex-col gap-3 p-4">
      <CardHead title="Where it went">
        {rows.length > 5 ? (
          <Button size="sm" variant="ghost" onClick={onAll}>
            All
          </Button>
        ) : null}
      </CardHead>
      {total > 0 ? (
        <>
          <div
            className="flex h-2.5 gap-0.5 overflow-hidden rounded-full"
            role="img"
            aria-label="Spending by category"
          >
            {top.map((b) => (
              <span
                key={b.categoryId ?? 'none'}
                style={{
                  width: `${(b.spentMinor / total) * 100}%`,
                  background: b.categoryId ? catColour(cat(b.categoryId)) : 'var(--orv-text3)',
                }}
              />
            ))}
            {rest ? (
              <span className="bg-orv-line-strong" style={{ width: `${(rest / total) * 100}%` }} />
            ) : null}
          </div>
          <ul className="flex flex-col">
            {top.map((b) => {
              const c = cat(b.categoryId);
              const p = prog.find((x) => x.categoryId === b.categoryId && b.categoryId !== null);
              return (
                <li key={b.categoryId ?? 'none'} className="flex min-h-9 items-center gap-2.5">
                  <CatTile c={c} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-body">{c?.name ?? 'Uncategorised'}</span>
                  <span className="tabular w-10 text-right text-caption text-orv-text3">
                    {Math.round((b.spentMinor / total) * 100)}%
                  </span>
                  <span className="tabular w-20 text-right text-body font-medium">{fmt(b.spentMinor)}</span>
                  <span className="grid w-5 place-items-center">
                    {p ? (
                      <Ring
                        ratio={p.ratio}
                        size={18}
                        label={`${Math.round(p.ratio * 100)} % of the ${c?.name ?? ''} budget`}
                      />
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="text-callout text-orv-text2">No spending this month.</p>
      )}
    </section>
  );
}

export function BudgetsMini({ month, onPlans }: { month: string; onPlans(): void }) {
  const { budgets, categories } = useMoney();
  const counting = useCounting();
  const tz = zone();
  const s = useMemo(() => summarise(counting, month, tz), [counting, month, tz]);
  const prog = useMemo(() => budgetProgress(budgets, s), [budgets, s]);
  return (
    <section aria-label="Budgets" className="card flex flex-col gap-2 p-4">
      <CardHead title="Budgets">
        <Button size="sm" variant="ghost" onClick={onPlans}>
          {prog.length ? 'Edit' : 'Set one'}
        </Button>
      </CardHead>
      {prog.length ? (
        prog.slice(0, 5).map((p) => {
          const c = categories.find((x) => x.id === p.categoryId);
          return (
            <div key={p.budgetId} className="flex flex-col gap-1">
              <div className="tabular flex items-baseline justify-between gap-2 text-callout">
                <span className="truncate">{p.categoryId ? (c?.name ?? '—') : 'Everything'}</span>
                <span
                  className={cn(
                    'text-caption',
                    p.ratio > 1 ? 'font-semibold text-orv-danger' : 'text-orv-text2',
                  )}
                >
                  {fmt(p.usedMinor)} of {fmt(p.limitMinor)}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-orv-track">
                <div
                  className={cn(
                    'h-full rounded-full',
                    p.ratio > 1 ? 'bg-orv-danger' : p.ratio > 0.85 ? 'bg-orv-warning' : 'bg-orv-accent-fill',
                  )}
                  style={{ width: `${Math.min(100, p.ratio * 100)}%` }}
                />
              </div>
            </div>
          );
        })
      ) : (
        <p className="text-callout text-orv-text2">A monthly budget gives you a safe amount a day.</p>
      )}
    </section>
  );
}
