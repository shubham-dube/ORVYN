'use client';

/**
 * Money → Activity (spec 0027 §E): search in plain words, chips, and every payment grouped by day. On the web it is
 * a table (Date · Merchant · Category · Account · Source · Amount); narrow screens get rows.
 */
import { type Account, type Category, formatMoney, type Transaction } from '@orvyn/contracts';
import { matchesQuery, monthOf, occurredAtFor, parseMoneyQuery, parseSpend } from '@orvyn/money';
import { CircleSlash, Plus, Search, Tags, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge, Empty, SkeletonRows, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { type ActivityChip, chipIsAllTime, chipMatches, dayWords, groupByDay } from '@/lib/money-view';
import { Amount, CatTile, catColour, dayIn, SourceMarks, txName, zone } from './money-bits';
import { usePick } from './pick';

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export const acctName = (a?: Account) => (a ? `${a.name}${a.last4 ? ` ··${a.last4}` : ''}` : '');

/** What a row says about the money's kind: its category, or that it only moved. */
export function kindWord(t: Transaction, c?: Category) {
  if (t.transfer) return 'Moved';
  if (t.iouId) return t.direction === 'credit' ? 'Paid back' : 'Lent';
  if (t.refundOf) return 'Refund';
  return c?.name ?? 'Uncategorised';
}

/** One payment as a row (Overview's Recent, Activity on narrow screens). */
export function PaymentRow({
  t,
  onOpen,
  showDay,
}: {
  t: Transaction;
  onOpen(t: Transaction): void;
  showDay?: boolean;
}) {
  const { categories, accounts } = useMoney();
  const c = categories.find((x) => x.id === t.categoryId);
  const a = accounts.find((x) => x.id === t.accountId);
  const name = txName(t, c);
  return (
    <button
      type="button"
      onClick={() => onOpen(t)}
      className="flex min-h-12 w-full items-center gap-3 rounded-orv-sm px-2 py-1.5 text-left transition-colors hover:bg-orv-fill"
    >
      <CatTile c={c} tx={t} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-medium">{name}</span>
        <span className="tabular block truncate text-caption text-orv-text2">
          {[
            t.title && t.merchant ? t.merchant : null,
            kindWord(t, c),
            a ? acctName(a) : null,
            showDay
              ? new Date(t.occurredAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
              : null,
            time(t.occurredAt),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <Amount tx={t} className="text-body" />
        <SourceMarks tx={t} />
      </span>
    </button>
  );
}

export function ActivityView({
  month,
  wide,
  chip,
  setChip,
  query,
  setQuery,
  onOpen,
}: {
  month: string;
  wide: boolean;
  chip: ActivityChip;
  setChip(c: ActivityChip): void;
  query: string;
  setQuery(q: string): void;
  onOpen(t: Transaction): void;
}) {
  const { ready, transactions, categories, accounts } = useMoney();
  const tz = zone();
  const today = dayIn(new Date(), tz);
  const q = useMemo(
    () =>
      query.trim()
        ? parseMoneyQuery(query, {
            today,
            categories: categories.map((c) => ({ id: c.id, name: c.name, slug: c.slug ?? null })),
            accounts: accounts.map((a) => ({
              id: a.id,
              name: a.name,
              institution: a.institution ?? null,
              last4: a.last4 ?? null,
              kind: a.kind,
            })),
          })
        : null,
    [query, today, categories, accounts],
  );
  // a search looks across every month unless it names one; "To check" too
  const allTime = !!q || chipIsAllTime(chip);
  const list = useMemo(
    () =>
      transactions.filter(
        (t) =>
          (allTime || monthOf(t.occurredAt, tz) === month) &&
          chipMatches(t, chip) &&
          (!q || matchesQuery(t, q, tz)),
      ),
    [transactions, allTime, month, tz, chip, q],
  );
  const groups = useMemo(() => groupByDay(list, tz), [list, tz]);
  const out = groups.reduce((s, g) => s + g.outMinor, 0);
  const inn = groups.reduce((s, g) => s + g.inMinor, 0);
  const live = accounts.filter((a) => !a.archived);
  const chips: { value: ActivityChip; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'out', label: 'Out' },
    { value: 'in', label: 'In' },
    { value: 'check', label: 'To check' },
    { value: 'mail', label: 'From mail' },
    ...live.map((a) => ({
      value: `acct:${a.id}` as ActivityChip,
      label: a.last4 ? `${a.name} ··${a.last4}` : a.name,
    })),
  ];
  const filtering = !!q || chip !== 'all';

  return (
    <div className="flex flex-col gap-4">
      <QuickEntry />
      <div className="flex flex-col gap-3">
        <label className="field-ring flex h-11 items-center gap-2 rounded-orv-md px-3">
          <Search size={16} className="shrink-0 text-orv-text3" aria-hidden />
          <input
            id="money-search"
            aria-label="Search transactions"
            placeholder="Search: swiggy, >500, food last month, hdfc card, from mail"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && (e.currentTarget.blur(), setQuery(''))}
            className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-orv-text3"
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery('')}
              className="grid size-7 place-items-center rounded-orv-sm text-orv-text2 hover:bg-orv-fill"
            >
              <X size={14} />
            </button>
          ) : wide ? (
            <kbd className="orv-kbd">/</kbd>
          ) : null}
        </label>
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5" role="radiogroup" aria-label="Show">
          {chips.map((c) => (
            <button
              key={c.value}
              type="button"
              role="radio"
              aria-checked={chip === c.value}
              onClick={() => setChip(c.value)}
              className={cn(
                'h-8 shrink-0 rounded-full px-3 text-callout transition-colors',
                chip === c.value
                  ? 'bg-orv-inverse font-semibold text-orv-on-inverse'
                  : 'border border-orv-line bg-orv-surface text-orv-text2 hover:border-orv-line-strong hover:text-orv-text',
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
        {ready ? (
          <p className="tabular px-1 text-caption text-orv-text2" aria-live="polite">
            {list.length} {list.length === 1 ? 'payment' : 'payments'}
            {allTime
              ? ''
              : ` in ${new Date(`${month}-01T12:00:00`).toLocaleDateString(undefined, { month: 'long' })}`}
            {out ? ` · ${formatMoney(out)} out` : ''}
            {inn ? ` · ${formatMoney(inn)} in` : ''}
          </p>
        ) : null}
      </div>

      {!ready ? (
        <SkeletonRows rows={6} label="Loading transactions" />
      ) : !list.length ? (
        <div className="card">
          {filtering ? (
            <Empty title="Nothing matches">Try fewer words, or another chip.</Empty>
          ) : (
            <Empty title="No payments this month">
              Type one above (“spent 240 on lunch”), import a statement, or let ORVYN read your bank’s SMS and
              alert mails.
            </Empty>
          )}
        </div>
      ) : (
        <section aria-label="Payments" className="card overflow-hidden p-0">
          {wide ? (
            <div
              aria-hidden
              className="grid grid-cols-[72px_minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1fr)_104px_120px_64px] items-center gap-3 border-b border-orv-line px-4 py-2 text-label uppercase text-orv-text3"
            >
              <span>Date</span>
              <span>Merchant</span>
              <span>Category</span>
              <span>Account</span>
              <span>Source</span>
              <span className="text-right">Amount</span>
              <span />
            </div>
          ) : null}
          <ul role="list" aria-label="Transactions" className="flex flex-col">
            {groups.map((g) => (
              <li key={g.day}>
                <div className="tabular flex items-baseline justify-between gap-2 border-b border-orv-line bg-orv-sunken px-4 py-1.5 text-caption">
                  <span className="font-semibold text-orv-text">{dayWords(g.day, today)}</span>
                  <span className="text-orv-text2">
                    {[
                      g.outMinor ? `${formatMoney(g.outMinor)} out` : null,
                      g.inMinor ? `+${formatMoney(g.inMinor)} in` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
                <ul className={cn('flex flex-col', !wide && 'px-2 py-1')}>
                  {g.items.map((t) => (
                    <li key={t.id} className={cn(wide && 'border-b border-orv-line last:border-b-0')}>
                      {wide ? <TableRow t={t} onOpen={onOpen} /> : <PaymentRow t={t} onOpen={onOpen} />}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The web table's row; hover shows Category and Not mine. */
function TableRow({ t, onOpen }: { t: Transaction; onOpen(t: Transaction): void }) {
  const { categories, accounts, updateTransaction, removeTransaction, addTransaction } = useMoney();
  const { ask, picker } = usePick();
  const toast = useToast();
  const c = categories.find((x) => x.id === t.categoryId);
  const a = accounts.find((x) => x.id === t.accountId);
  const quiet = (!t.counted && !t.iouId && !t.refundOf && t.reviewed) || t.transfer;
  return (
    <div className="group relative grid min-h-11 grid-cols-[72px_minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1fr)_104px_120px_64px] items-center gap-3 px-4 py-1.5 transition-colors hover:bg-orv-fill">
      <span className="tabular text-caption text-orv-text2">{time(t.occurredAt)}</span>
      <button
        type="button"
        onClick={() => onOpen(t)}
        className={cn('flex min-w-0 items-center gap-2.5 text-left', quiet && 'text-orv-text3')}
      >
        <CatTile c={c} tx={t} size="sm" />
        <span className="min-w-0">
          <span className="block truncate text-body font-medium">{txName(t, c)}</span>
          {t.title && t.merchant ? (
            <span className="block truncate text-caption text-orv-text2">{t.merchant}</span>
          ) : null}
        </span>
        {!t.reviewed ? <Badge tone="accent">To check</Badge> : null}
      </button>
      <span className="flex min-w-0 items-center gap-1.5 truncate text-callout text-orv-text2">
        {c && !t.transfer && !t.iouId ? (
          <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: catColour(c) }} />
        ) : null}
        <span className="truncate">{kindWord(t, c)}</span>
      </span>
      <span className="tabular truncate text-callout text-orv-text2">{acctName(a) || '—'}</span>
      <SourceMarks tx={t} />
      <Amount tx={t} className="text-right text-body" />
      <span className="flex justify-end gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
        <button
          type="button"
          aria-label={`Category for ${txName(t, c)}`}
          title="Category"
          onClick={async () => {
            const v = await ask<string>(
              'Category',
              categories
                .filter((x) => !x.archived)
                .map((x) => ({
                  value: x.id,
                  label: x.name,
                  colour: catColour(x),
                  selected: x.id === t.categoryId,
                })),
            );
            if (v) void updateTransaction(t.id, { categoryId: v, reviewed: true });
          }}
          className="grid size-7 place-items-center rounded-orv-sm text-orv-text2 hover:bg-orv-fill-strong hover:text-orv-text"
        >
          <Tags size={14} />
        </button>
        <button
          type="button"
          aria-label={`Not mine: ${txName(t, c)}`}
          title="Not mine"
          onClick={async () => {
            const { id: _id, ...rest } = t;
            await removeTransaction(t.id);
            toast({
              title: `Removed ${formatMoney(t.amountMinor)} · ${txName(t, c)}`,
              action: { label: 'Undo', run: () => void addTransaction(rest) },
            });
          }}
          className="grid size-7 place-items-center rounded-orv-sm text-orv-text2 hover:bg-orv-fill-strong hover:text-orv-danger"
        >
          <CircleSlash size={14} />
        </button>
      </span>
      {picker}
    </div>
  );
}

/** Add in words: "spent 240 on lunch yesterday", read as you type. */
function QuickEntry() {
  const { addTransaction, categoryBySlug } = useMoney();
  const toast = useToast();
  const [text, setText] = useState('');
  const tz = zone();
  const now = new Date();
  const p = text.trim() ? parseSpend(text, { now, timeZone: tz }) : null;
  const when = p ? occurredAtFor(p, now, tz) : null;
  const dayLabel = (() => {
    if (!p?.date || !when) return null;
    const diff = Math.round(
      (Date.parse(`${p.date}T00:00:00Z`) - Date.parse(`${dayIn(now, tz)}T00:00:00Z`)) / 86_400_000,
    );
    if (diff === 0) return null;
    if (diff === -1) return 'yesterday';
    return when.toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: tz });
  })();
  return (
    <form
      className="field-ring flex min-h-11 flex-wrap items-center gap-2 rounded-orv-md px-3 py-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!p || !when) return;
        void addTransaction({
          amountMinor: p.amountMinor,
          direction: p.direction,
          merchant: p.merchant,
          title: quickTitle(p.note, p.merchant),
          categoryId: categoryBySlug(p.category)?.id ?? null,
          occurredAt: when.toISOString(),
          source: 'manual',
        }).then(() => {
          toast({
            title: `${p.direction === 'credit' ? 'Received' : 'Spent'} ${formatMoney(p.amountMinor)}${dayLabel ? ` · ${dayLabel}` : ''}`,
            tone: 'success',
          });
          setText('');
        });
      }}
    >
      <Plus size={16} className="shrink-0 text-orv-accent-ink" aria-hidden />
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Add… “spent 240 on lunch yesterday”, “uber 180”"
        aria-label="New transaction"
        maxLength={200}
        className="h-9 min-w-40 flex-1 bg-transparent text-body outline-none placeholder:text-orv-text3"
      />
      {p ? (
        <Badge tone={p.direction === 'credit' ? 'success' : 'accent'}>
          {p.direction === 'credit' ? '+' : ''}
          {formatMoney(p.amountMinor)}
          {p.merchant ? ` · ${p.merchant}` : ''}
          {categoryBySlug(p.category) ? ` · ${categoryBySlug(p.category)!.name}` : ''}
          {dayLabel ? ` · ${dayLabel}` : ''}
          {p.time ? ` · ${p.time}` : ''}
        </Badge>
      ) : null}
      {p ? (
        <Button type="submit" size="sm" variant="primary">
          Add
        </Button>
      ) : null}
    </form>
  );
}

/** The title a typed entry gets: what it was for ("Lunch"), not a repeat of the merchant ("uber"). */
function quickTitle(note: string, merchant: string): string {
  const n = note.trim();
  if (!n || n.toLowerCase() === merchant.trim().toLowerCase()) return '';
  return n[0]!.toUpperCase() + n.slice(1);
}
