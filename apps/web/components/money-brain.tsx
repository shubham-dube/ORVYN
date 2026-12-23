'use client';

import { type Category, formatMoney, type Transaction } from '@orvyn/contracts';
import {
  cleanMerchant,
  merchantKey,
  type MerchantProfile,
  merchantProfiles,
  merchantsForAmount,
  moneyInsights,
  monthOf,
  refundCandidates,
  suggestMerchants,
} from '@orvyn/money';
import { History, Pencil, Sparkles, Tags } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Label, Sheet, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { usePick } from './pick';

/**
 * The money brain on the web (spec 0013): everything is computed here from the local mirror with the same pure
 * functions the server uses (packages/money/src/brain.ts) — instant, and offline too.
 */

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const colour = (c?: Category | null) => `var(--orv-label-${c?.colour ?? 'slate'})`;

export function useProfiles() {
  const { transactions } = useMoney();
  return useMemo(() => merchantProfiles(transactions), [transactions]);
}

/**
 * The month read for you (spec 0013, 0027): the pace and the insight cards, all from the local mirror.
 */
export function useMonthInsights(month: string) {
  const { transactions, budgets, categories } = useMoney();
  return useMemo(() => {
    const tz = zone();
    const now = new Date();
    const overall = budgets
      .filter((b) => !b.archived && b.categoryId === null && b.from <= month)
      .sort((a, b) => b.from.localeCompare(a.from))[0];
    return moneyInsights({
      txs: transactions,
      month,
      timeZone: tz,
      now,
      budgetMinor: overall?.amountMinor ?? null,
      // repeating entries and bills are gone (spec 0034 §10)
      upcoming: [],
      tracked: [],
      quietCategoryIds: categories.filter((c) => c.slug === 'bills' || c.slug === 'rent').map((c) => c.id),
      upcomingDays: 14,
    });
  }, [transactions, budgets, categories, month]);
}

/**
 * Yes to "is this a refund?" (spec 0027 §D): the credit is linked to the payment it gives back for (or, with none
 * found, just marked looked at), counted, and filed like the original. Returns the fields to put back for Undo.
 */
export async function linkRefund(
  txs: Transaction[],
  categories: Category[],
  creditId: string,
  refundOf: string | null,
  update: (id: string, f: Partial<Transaction>) => Promise<void>,
): Promise<Partial<Transaction> | null> {
  const credit = txs.find((t) => t.id === creditId);
  if (!credit) return null;
  const original = refundOf ? txs.find((t) => t.id === refundOf) : undefined;
  const before: Partial<Transaction> = {
    refundOf: credit.refundOf,
    reviewed: credit.reviewed,
    counted: credit.counted,
    categoryId: credit.categoryId,
  };
  await update(creditId, {
    refundOf: original?.id ?? null,
    reviewed: true,
    counted: true,
    // with no original, it is filed under Refunds (the person said it was one)
    ...(original
      ? original.categoryId
        ? { categoryId: original.categoryId }
        : {}
      : { categoryId: categories.find((c) => c.slug === 'refunds')?.id ?? credit.categoryId }),
  });
  return before;
}

/** The earlier payment a credit most likely refunds (spec 0027 §D), from the local mirror. */
export function useRefundOf(t: Transaction | null): Transaction | null {
  const { transactions } = useMoney();
  return useMemo(() => {
    if (!t || t.direction !== 'credit' || t.refundOf) return null;
    return refundCandidates(
      {
        id: t.id,
        amountMinor: t.amountMinor,
        occurredAt: t.occurredAt,
        merchant: t.merchant,
        rawMerchant: t.rawMerchant,
      },
      transactions,
    );
  }, [t, transactions]);
}

// ------------------------------------------------------------------ merchant

export function MerchantSheet({ merchant, onClose }: { merchant: string | null; onClose(): void }) {
  const profiles = useProfiles();
  const { transactions, categories, updateTransaction } = useMoney();
  const toast = useToast();
  const { ask, picker } = usePick();
  const [renaming, setRenaming] = useState<string | null>(null);
  const p = merchant ? profiles.get(merchantKey(merchant)) : undefined;
  const txs = p
    ? transactions
        .filter((t) => merchantKey(t.merchant) === p.key && !t.transfer)
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    : [];
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const tz = zone();
  const per = months.map((m) =>
    txs.filter((t) => monthOf(t.occurredAt, tz) === m).reduce((a, t) => a + t.amountMinor, 0),
  );
  const top = Math.max(1, ...per);
  const cat = categories.find((c) => c.id === p?.categoryId);
  const year = txs
    .filter((t) => new Date(t.occurredAt).getFullYear() === now.getFullYear())
    .reduce((a, t) => a + t.amountMinor, 0);
  return (
    <Sheet
      open={!!merchant}
      onClose={onClose}
      title={p?.merchant ?? merchant ?? ''}
      subtitle={
        p
          ? cat
            ? `Usually ${cat.name} · ${Math.round(p.categoryShare * 100)}%`
            : 'Not filed yet'
          : undefined
      }
      footer={
        p ? (
          <>
            <Button variant="ghost" size="sm" className="mr-auto" onClick={() => setRenaming(p.merchant)}>
              <Pencil size={14} /> Rename everywhere
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={async () => {
                const v = await ask<string>(
                  `File all ${p.count} as`,
                  categories
                    .filter(
                      (c) => !c.archived && c.kind === (p.direction === 'credit' ? 'income' : 'expense'),
                    )
                    .map((c) => ({
                      value: c.id,
                      label: c.name,
                      colour: colour(c),
                      selected: c.id === p.categoryId,
                    })),
                );
                if (!v) return;
                const todo = txs.filter((t) => t.categoryId !== v);
                for (const t of todo) await updateTransaction(t.id, { categoryId: v, reviewed: true });
                toast({
                  title: todo.length ? `Filed ${todo.length} payments` : 'Already filed that way',
                  body: `New ones from ${p.merchant} will be filed the same way.`,
                  tone: 'success',
                });
              }}
            >
              <Tags size={14} /> File all as…
            </Button>
          </>
        ) : null
      }
    >
      {!p ? (
        <p className="text-small text-orv-text2">No payments here yet.</p>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-3 gap-3">
            {[
              [formatMoney(year), 'this year'],
              [String(p.count), 'payments'],
              [formatMoney(p.medianMinor), 'usually'],
            ].map(([v, k]) => (
              <div key={k}>
                <p className="tabular text-heading font-semibold">{v}</p>
                <p className="text-[11.5px] text-orv-text2">{k}</p>
              </div>
            ))}
          </div>
          <div>
            <Label>Last 6 months</Label>
            <div className="mt-2 flex h-28 items-end gap-2">
              {months.map((m, i) => (
                <div key={m} className="flex flex-1 flex-col items-center gap-1">
                  <span className="tabular text-[11px] text-orv-text2">
                    {per[i] ? formatMoney(per[i]!) : ''}
                  </span>
                  <div
                    className={cn(
                      'w-full rounded-md transition-[height] duration-500',
                      i === 5 ? 'bg-orv-accent-fill' : 'bg-orv-tile',
                    )}
                    style={{ height: `${Math.max(4, (per[i]! / top) * 64)}px` }}
                  />
                  <span className="text-[11px] text-orv-text2">
                    {new Date(`${m}-01T12:00`).toLocaleDateString(undefined, { month: 'short' })}
                  </span>
                </div>
              ))}
            </div>
          </div>
          <div>
            <Label>Recent</Label>
            <ul className="mt-1 flex flex-col">
              {txs.slice(0, 8).map((t) => (
                <li key={t.id} className="flex justify-between py-1.5 text-[13px]">
                  <span className="text-orv-text2">
                    {new Date(t.occurredAt).toLocaleDateString(undefined, {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })}{' '}
                    · {categories.find((c) => c.id === t.categoryId)?.name ?? 'Uncategorised'}
                  </span>
                  <span
                    className={cn(
                      'tabular font-semibold',
                      t.amountMinor > p.medianMinor * 2.5 && 'text-orv-warning',
                    )}
                  >
                    {formatMoney(t.amountMinor)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {picker}
      <Sheet
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        title={`Rename ${p?.merchant ?? ''}`}
        subtitle="Every payment gets this name — handy to merge “AMZN MKTP” into Amazon."
        footer={
          <Button
            variant="primary"
            disabled={!renaming?.trim()}
            onClick={async () => {
              const name = renaming!.trim();
              for (const t of txs) await updateTransaction(t.id, { merchant: name });
              toast({ title: `Renamed ${txs.length} payments`, body: name, tone: 'success' });
              setRenaming(null);
              onClose();
            }}
          >
            Rename {txs.length}
          </Button>
        }
      >
        <Input
          aria-label="New name"
          value={renaming ?? ''}
          onChange={(e) => setRenaming(e.target.value)}
          autoFocus
        />
      </Sheet>
    </Sheet>
  );
}

// ------------------------------------------------------------------ quick filing

export function likelyCategories(
  t: Transaction,
  cats: Category[],
  profiles: Map<string, MerchantProfile>,
  used: Map<string, number>,
) {
  const want = t.direction === 'credit' ? 'income' : 'expense';
  const pool = cats.filter((c) => !c.archived && c.kind === want);
  const out: Category[] = [];
  const add = (c?: Category) => c && !out.includes(c) && out.push(c);
  add(pool.find((c) => c.id === profiles.get(merchantKey(t.merchant))?.categoryId));
  const guess = cleanMerchant(t.rawMerchant || t.merchant).category;
  add(pool.find((c) => c.slug === guess));
  for (const c of [...pool].sort((a, b) => (used.get(b.id) ?? 0) - (used.get(a.id) ?? 0))) add(c);
  return out.slice(0, 4);
}

// ------------------------------------------------------------------ double charges

// ------------------------------------------------------------------ smart fill (the add form)

/**
 * Under the merchant field: merchants you've paid that match what's typed — or, with only an amount, who you paid
 * that much before — and the usual amounts for the one you picked.
 */
export function SmartFill({
  merchant,
  amountMinor,
  why,
  onPick,
  onAmount,
}: {
  merchant: string;
  amountMinor: number | null;
  why: string | null;
  onPick(p: MerchantProfile): void;
  onAmount(minor: number): void;
}) {
  const profiles = useProfiles();
  const { categories } = useMoney();
  const exact = profiles.get(merchantKey(merchant));
  const typed = merchant.trim();
  const people = !typed
    ? amountMinor
      ? merchantsForAmount(profiles, amountMinor)
      : suggestMerchants(profiles, '', Date.now(), 4)
    : exact
      ? []
      : suggestMerchants(profiles, typed, Date.now(), 4);
  const amounts = exact ? exact.amounts.filter((a) => a !== amountMinor).slice(0, 3) : [];
  if (!people.length && !amounts.length && !why) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {people.length ? (
        <>
          <span className="text-[11.5px] font-semibold text-orv-text2">
            {!typed && amountMinor
              ? `You paid ${formatMoney(amountMinor)} to`
              : !typed
                ? 'Often'
                : 'From your history'}
          </span>
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {people.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => onPick(p)}
                className="flex shrink-0 flex-col items-start rounded-orv-md border border-[color-mix(in_srgb,var(--orv-accent)_30%,transparent)] bg-orv-tile px-2.5 py-1.5 text-left hover:border-orv-accent"
              >
                <span className="text-[13px] font-semibold">{p.merchant}</span>
                <span className="text-[11px] text-orv-text2">
                  {[
                    `~${formatMoney(p.medianMinor)}`,
                    categories.find((c) => c.id === p.categoryId)?.name,
                    `${p.count}×`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
            ))}
          </div>
        </>
      ) : null}
      {amounts.length ? (
        <div className="flex flex-wrap gap-1.5">
          {amounts.map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => onAmount(a)}
              className="inline-flex h-7 items-center gap-1 rounded-full border border-orv-line px-2.5 text-[12.5px] hover:border-orv-accent"
            >
              <History size={12} className="text-orv-accent" aria-hidden /> {formatMoney(a)}
            </button>
          ))}
        </div>
      ) : null}
      {why ? (
        <span className="inline-flex items-center gap-1.5 text-[12px] text-orv-accent">
          <Sparkles size={12} aria-hidden /> {why}
        </span>
      ) : null}
    </div>
  );
}
