'use client';

/**
 * Money → Overview (spec 0027 §E): the month in one card, what waits for a look (one tap or one key each), what is
 * worth a look, the latest payments — and on the side where the money went, budgets and people.
 */
import { type Category, formatMoney, type Iou, type Transaction } from '@orvyn/contracts';
import { budgetProgress, myShare, summarise } from '@orvyn/money';

import { useMemo } from 'react';
import { useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';

import { useMoney } from '@/lib/money';

import { CardHead, CatTile, catColour, Ring, txName, zone } from './money-bits';
import { likelyCategories, linkRefund, useProfiles } from './money-brain';
import { usePick } from './pick';

const fmt = (m: number) => formatMoney(m);

/**
 * Money that only moves stays out of every sum (spec 0014): uncounted rows count as transfers. A refund (linked, or
 * filed under Refunds) stays in, counted or not: it lowers spending in the month it arrives (spec 0034 §9).
 */
export function useCounting() {
  const { transactions, categories } = useMoney();
  const refunds = categories.find((c) => c.slug === 'refunds')?.id;
  return useMemo(
    () =>
      transactions.map((t) => {
        const refund = t.direction === 'credit' && !!refunds && t.categoryId === refunds;
        if (t.direction === 'credit' && (t.refundOf || refund)) return { ...t, refund };
        return t.counted ? t : { ...t, transfer: true };
      }),
    [transactions, refunds],
  );
}

// ------------------------------------------------------------------ 1. the month in one card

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

// ------------------------------------------------------------------ the side: where it went, budgets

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
