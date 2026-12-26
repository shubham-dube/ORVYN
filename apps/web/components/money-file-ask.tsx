'use client';

import { type Category, formatMoney, type Transaction } from '@orvyn/contracts';
import { merchantKey, occurredAtFor, parseSpend, suggestCategories } from '@orvyn/money';
import { ArrowUp, Circle, Plus, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { CATEGORY_ICONS, zone } from './money-bits';
import { accountLabel } from './money-accounts';
import { Panel, Pill } from './money-kit';

/** Money out that still needs a category: not a transfer, not left out, not a refund. Newest first. */
export const unfiledPayments = (txs: Transaction[]) =>
  txs
    .filter((t) => t.direction === 'debit' && !t.categoryId && !t.transfer && t.counted && !t.refundOf)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

const SHOW = 4;

/**
 * "What was it?" (spec 0034 §9): every new payment without a category, its likely categories one click each, and
 * "always" to make the answer stick for that shop. Filing saves here first (with Undo), then tells the server so it
 * learns the shop. Nothing shows once every payment is filed.
 */
export function FileAsk() {
  const { transactions, categories, accounts, updateTransaction } = useMoney();
  const toast = useToast();
  const [later, setLater] = useState<Set<string>>(new Set());
  const [always, setAlways] = useState<Set<string>>(new Set());
  const unfiled = useMemo(() => unfiledPayments(transactions), [transactions]);
  const history = useMemo(
    () => transactions.map((t) => ({ merchantKey: merchantKey(t.merchant), categoryId: t.categoryId })),
    [transactions],
  );
  const waiting = unfiled.filter((t) => !later.has(t.id));
  if (waiting.length === 0) return null;
  const usable = categories.filter((c) => !c.archived);

  const file = async (t: Transaction, c: Category | 'transfer' | 'person') => {
    const cat = typeof c === 'string' ? null : c;
    const sticks = always.has(t.id);
    const key = merchantKey(t.merchant);
    const batch =
      sticks && key ? unfiled.filter((x) => x.id === t.id || merchantKey(x.merchant) === key) : [t];
    const before = batch.map((x) => ({
      id: x.id,
      categoryId: x.categoryId,
      transfer: x.transfer,
      counted: x.counted,
      reviewed: x.reviewed,
    }));
    for (const x of batch) {
      await updateTransaction(
        x.id,
        cat
          ? { categoryId: cat.id, reviewed: true }
          : c === 'person'
            ? { counted: false, reviewed: true }
            : { transfer: true, reviewed: true },
      );
    }
    const shop = t.merchant || 'it';
    toast({
      title: cat ? `Filed as ${cat.name}` : 'Kept, not counted',
      body: sticks
        ? `From now on ${shop} is filed this way.${batch.length > 1 ? ` ${batch.length - 1} earlier too.` : ''}`
        : undefined,
      tone: 'success',
      action: {
        label: 'Undo',
        run: () => {
          for (const b of before) void updateTransaction(b.id, b);
        },
      },
    });
    if (!t.merchant) return;
    // the server learns the shop; offline or refused, the payment is filed here all the same
    void api('/money/rules', {
      method: 'POST',
      body: {
        merchant: t.merchant,
        action: cat ? 'category' : c,
        categoryId: cat?.id ?? null,
        always: sticks,
      },
    }).catch(() => {});
  };

  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          What was it?
          <Pill tone="accent">
            <Sparkles size={12} aria-hidden />
            {waiting.length} new
          </Pill>
        </span>
      }
      label="What was it?"
    >
      <ul className="flex flex-col divide-y divide-orv-line">
        {waiting.slice(0, SHOW).map((t) => {
          const sugg = suggestCategories(t, usable, history, 3) as Category[];
          const acct = accounts.find((a) => a.id === t.accountId);
          const when = new Date(t.occurredAt).toLocaleString(undefined, {
            day: 'numeric',
            month: 'short',
            hour: 'numeric',
            minute: '2-digit',
            timeZone: zone(),
          });
          return (
            <li key={t.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate text-[14.5px] font-semibold">
                  {formatMoney(t.amountMinor)} at {t.merchant || 'a shop'}
                </span>
                <button
                  type="button"
                  onClick={() => setLater((s) => new Set(s).add(t.id))}
                  className="text-[13px] text-orv-text2 hover:text-orv-text"
                >
                  Later
                </button>
              </div>
              <div className="-mt-1.5 text-[12.5px] text-orv-text2">
                {[acct ? accountLabel(acct) : null, when].filter(Boolean).join(' · ')}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {sugg.map((c, i) => {
                  const I = CATEGORY_ICONS[c.icon ?? 'circle'] ?? Circle;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => void file(t, c)}
                      className={cn(
                        'inline-flex h-8 items-center gap-1.5 rounded-[10px] border px-2.5 text-[13px] font-medium transition-colors',
                        i === 0
                          ? 'border-transparent bg-orv-accent-soft text-orv-accent-ink'
                          : 'border-orv-line hover:bg-orv-sunken',
                      )}
                    >
                      <I size={14} aria-hidden />
                      {c.name}
                    </button>
                  );
                })}
                <select
                  aria-label={`Another category for ${t.merchant || 'this payment'}`}
                  value=""
                  onChange={(e) => {
                    const c = usable.find((x) => x.id === e.target.value);
                    if (e.target.value === 'transfer' || e.target.value === 'person')
                      void file(t, e.target.value);
                    else if (c) void file(t, c);
                  }}
                  className="h-8 rounded-[10px] border border-orv-line bg-transparent px-2 text-[13px] text-orv-text2"
                >
                  <option value="">Other…</option>
                  {usable
                    .filter((c) => c.kind === 'expense')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  <optgroup label="Doesn’t count">
                    <option value="person">With a person</option>
                    <option value="transfer">Between my accounts</option>
                  </optgroup>
                </select>
              </div>
              {t.merchant ? (
                <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-orv-text2">
                  <input
                    type="checkbox"
                    checked={always.has(t.id)}
                    onChange={(e) =>
                      setAlways((s) => {
                        const n = new Set(s);
                        if (e.target.checked) n.add(t.id);
                        else n.delete(t.id);
                        return n;
                      })
                    }
                  />
                  Always file {t.merchant} this way
                </label>
              ) : null}
            </li>
          );
        })}
      </ul>
      {waiting.length > SHOW ? (
        <p className="mt-3 text-[12.5px] text-orv-text2">{waiting.length - SHOW} more after these.</p>
      ) : null}
    </Panel>
  );
}

const dayWord = (date: string | null) =>
  date
    ? new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      })
    : null;

/**
 * Type a payment the way you'd say it ("240 lunch at swiggy yesterday"): what was understood shows as chips as you
 * type; Enter saves it. The category comes from how you filed this shop before, then from the words.
 */
export function QuickSpend() {
  const { addTransaction, categories, transactions } = useMoney();
  const toast = useToast();
  const [text, setText] = useState('');
  const tz = zone();
  const p = text.trim() ? parseSpend(text, { timeZone: tz }) : null;
  const history = useMemo(
    () => transactions.map((t) => ({ merchantKey: merchantKey(t.merchant), categoryId: t.categoryId })),
    [transactions],
  );
  const category = p
    ? ((suggestCategories(
        { merchant: p.merchant, direction: p.direction, guessSlug: p.category },
        categories.filter((c) => !c.archived),
        history,
        1,
      )[0] as Category | undefined) ?? null)
    : null;
  // only a category the words or the shop's past point to, not merely the most used one
  const sure =
    category &&
    p &&
    (p.category === category.slug ||
      history.some((h) => h.merchantKey === merchantKey(p.merchant) && h.categoryId === category.id))
      ? category
      : null;

  const add = async () => {
    if (!p) return;
    await addTransaction({
      amountMinor: p.amountMinor,
      direction: p.direction,
      merchant: p.merchant,
      title: p.note,
      categoryId: sure?.id ?? null,
      occurredAt: occurredAtFor({ date: p.date, time: p.time }, new Date(), tz).toISOString(),
      source: 'manual',
    });
    setText('');
    toast({
      title: `${p.direction === 'credit' ? 'Received' : 'Spent'} ${formatMoney(p.amountMinor)}`,
      body: dayWord(p.date) ?? undefined,
      tone: 'success',
    });
  };

  return (
    <div className="rounded-[18px] border border-orv-line bg-orv-surface p-1.5 focus-within:ring-[3px] focus-within:ring-orv-ring">
      <div className="flex items-center gap-2 pl-2">
        {p ? (
          <Sparkles size={17} className="text-orv-accent" aria-hidden />
        ) : (
          <Plus size={17} className="text-orv-accent" aria-hidden />
        )}
        <input
          aria-label="Add a payment"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add();
            if (e.key === 'Escape') setText('');
          }}
          placeholder="Add a payment: “240 lunch at Swiggy”"
          className="h-9 min-w-0 flex-1 bg-transparent text-[14.5px] outline-none placeholder:text-orv-text3"
        />
        <button
          type="button"
          aria-label="Add this payment"
          disabled={!p}
          onClick={() => void add()}
          className="grid h-8 w-8 flex-none place-items-center rounded-full bg-orv-accent-fill text-orv-on-accent transition-opacity disabled:opacity-30"
        >
          <ArrowUp size={16} aria-hidden />
        </button>
      </div>
      {p ? (
        <div className="flex flex-wrap gap-1.5 px-2 pb-1 pt-1.5">
          <Pill tone="accent">
            {p.direction === 'credit' ? '+' : ''}
            {formatMoney(p.amountMinor)}
          </Pill>
          {p.merchant ? <Pill>{p.merchant}</Pill> : null}
          <Pill tone={sure ? 'accent' : 'neutral'}>{sure ? sure.name : 'Ask me later'}</Pill>
          {p.date ? <Pill>{dayWord(p.date)}</Pill> : null}
        </div>
      ) : null}
    </div>
  );
}
