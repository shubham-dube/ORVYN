'use client';

/**
 * Spending (spec 0034 §9, §12; the Money redesign, "Spending: as you have it, cleaner"): what was spent this month
 * against last month, where it went against the budgets, the payments day by day with search, and what changed in
 * how I spend over six months. One spending rule for every figure (`isSpending` in @orvyn/money): moves, money not
 * counted, cash from a card and cost of debt are left out; refunds come off.
 */
import { type Category, formatMoney, type Transaction } from '@orvyn/contracts';
import {
  budgetProgress,
  isSpending,
  matchesQuery,
  monthOf,
  parseMoneyQuery,
  prevMonth,
  spendChange,
  summarise,
} from '@orvyn/money';
import {
  CalendarDays,
  ChevronDown,
  Circle,
  MoreHorizontal,
  Repeat,
  Search,
  TrendingUp,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Sheet } from '@/components/ui/bits';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { sourceMarks } from '@/lib/money-view';
import { CATEGORY_ICONS, dayIn, txName, zone } from './money-bits';
import { useCards } from './money-cards';
import { accountLabel } from './money-accounts';
import { FileAsk, QuickSpend } from './money-file-ask';
import { bankColour, Btn, Figure, Panel, Pill, Tile } from './money-kit';
import { initial } from './money-now-page';
import { useCounting } from './money-overview';
import { BudgetsCard } from './money-spending';

const monthWord = (m: string) =>
  new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
const dayHead = (day: string, today: string) => {
  const y = new Date(`${today}T12:00:00Z`);
  y.setUTCDate(y.getUTCDate() - 1);
  if (day === today) return 'Today';
  if (day === y.toISOString().slice(0, 10)) return 'Yesterday';
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
};
/** "SMS, mail": where a payment was seen, the first as a name, the rest quietly. */
const seen = (t: Transaction) =>
  sourceMarks(t)
    .map((m, i) => (i === 0 || m === 'SMS' ? m : m.toLowerCase()))
    .join(', ');
const CatIcon = ({ c }: { c?: Category | null }) => {
  const I = CATEGORY_ICONS[c?.icon ?? 'circle'] ?? Circle;
  return <I size={17} strokeWidth={1.75} />;
};
/** Where it went shows this many categories; the rest are one line. */
const SHOWN = 6;
/** Payments shows this many until "Show more". */
const FIRST = 8;

/** `search` counts the times `/` was pressed: each one opens the search in Payments. */
export function SpendingPage({ onOpen, search = 0 }: { onOpen(t: Transaction): void; search?: number }) {
  const { categories, accounts, budgets } = useMoney();
  const counting = useCounting();
  const tz = zone();
  const today = dayIn(new Date(), tz);
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [cat, setCat] = useState<string | null | undefined>(undefined);
  const [budgetsOpen, setBudgetsOpen] = useState(false);
  const cards = useCards();
  const cardIds = useMemo(
    () => new Set(accounts.filter((a) => a.kind === 'card').map((a) => a.id)),
    [accounts],
  );
  const s = useMemo(() => summarise(counting, month, tz, cardIds), [counting, month, tz, cardIds]);
  // against last month by the same day (the whole month once this one is over)
  const day = month === thisMonth ? Number(today.slice(8, 10)) : 31;
  const before = useMemo(() => {
    const prev = prevMonth(month);
    const upTo = counting.filter(
      (t) =>
        monthOf(t.occurredAt, tz) !== prev || Number(dayIn(new Date(t.occurredAt), tz).slice(8, 10)) <= day,
    );
    return summarise(upTo, prev, tz, cardIds).spentMinor;
  }, [counting, month, tz, cardIds, day]);
  const pct = before > 0 ? Math.round(((s.spentMinor - before) / before) * 100) : null;
  const cost = cards.data?.costs.find((c) => c.month === month)?.costMinor ?? 0;
  const months = useMemo(() => {
    const set = new Set(counting.map((t) => monthOf(t.occurredAt, tz)));
    set.add(thisMonth);
    return [...set].sort().reverse().slice(0, 24);
  }, [counting, tz, thisMonth]);

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <Panel label="Spent">
          <div className="flex flex-wrap gap-x-8 gap-y-4">
            <div className="flex-[1_1_240px]">
              <h2 className="mb-1 text-[14px] font-medium text-orv-text2">
                <label className="relative inline-flex cursor-pointer items-center gap-1 hover:text-orv-text">
                  Spent in {monthWord(month)}
                  {month !== thisMonth ? <ChevronDown size={14} aria-hidden /> : null}
                  <select
                    aria-label="Month"
                    value={month}
                    onChange={(e) => {
                      setMonth(e.target.value);
                      setCat(undefined);
                    }}
                    className="absolute inset-0 cursor-pointer opacity-0"
                  >
                    {months.map((m) => (
                      <option key={m} value={m}>
                        {new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-GB', {
                          month: 'long',
                          year: 'numeric',
                          timeZone: 'UTC',
                        })}
                      </option>
                    ))}
                  </select>
                </label>
              </h2>
              <span
                aria-label="Spent this month"
                className="tabular whitespace-nowrap text-[44px] font-semibold leading-[1.1] tracking-[-0.035em]"
              >
                {formatMoney(s.spentMinor)}
              </span>
              {pct !== null ? (
                <div className="mt-2.5">
                  <Pill tone={pct <= 0 ? 'success' : 'warning'}>
                    {pct === 0
                      ? `Same as ${monthWord(prevMonth(month))}`
                      : `${pct < 0 ? '↓' : '↑'} ${Math.abs(pct)}% against ${monthWord(prevMonth(month))}`}
                  </Pill>
                </div>
              ) : null}
            </div>
            <Figure label="Came in" value={formatMoney(s.earnedMinor)} />
            <Figure label="Cost of debt, kept apart" value={formatMoney(cost)} />
          </div>
        </Panel>
        {month === thisMonth ? <FileAsk /> : null}
        <WhereItWent
          s={s}
          budgets={budgets}
          categories={categories}
          month={month}
          active={cat}
          onPick={(id) => setCat((c) => (c === id ? undefined : id))}
          onBudgets={() => setBudgetsOpen(true)}
        />
        <DayByDay txs={counting} month={month} today={today} tz={tz} cardIds={cardIds} />
        <PaidFrom txs={counting} month={month} tz={tz} cardIds={cardIds} />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <QuickSpend />
        <Payments
          month={month}
          cat={cat}
          onClearCat={() => setCat(undefined)}
          onOpen={onOpen}
          search={search}
        />
        <WhatChanged month={month === thisMonth ? prevMonth(month) : month} />
      </div>
      <Sheet open={budgetsOpen} onClose={() => setBudgetsOpen(false)} title="Budgets">
        <BudgetsCard month={month} />
      </Sheet>
    </div>
  );
}

function WhereItWent({
  s,
  budgets,
  categories,
  month,
  active,
  onPick,
  onBudgets,
}: {
  s: ReturnType<typeof summarise>;
  budgets: ReturnType<typeof useMoney>['budgets'];
  categories: Category[];
  month: string;
  active: string | null | undefined;
  onPick(id: string | null): void;
  onBudgets(): void;
}) {
  const prog = useMemo(() => budgetProgress(budgets, s), [budgets, s]);
  const rows = [...s.byCategory].filter((c) => c.spentMinor > 0).sort((a, b) => b.spentMinor - a.spentMinor);
  const top = rows.slice(0, rows.length > SHOWN + 1 ? SHOWN : SHOWN + 1);
  const rest = rows.slice(top.length);
  const restMinor = rest.reduce((a, c) => a + c.spentMinor, 0);
  const max = Math.max(1, ...rows.map((c) => c.spentMinor));
  const status = (id: string | null) => {
    const p = prog.find((x) => x.categoryId === id && id !== null);
    if (!p) return { text: 'no budget', warn: false };
    const d = p.limitMinor - p.usedMinor;
    if (Math.abs(d) < 100_00 && d >= 0) return { text: 'at budget', warn: false };
    return d < 0
      ? { text: `${formatMoney(-d)} over budget`, warn: true }
      : { text: `${formatMoney(d)} left`, warn: false };
  };
  const line = (
    key: string,
    c: Category | undefined | null,
    name: string,
    minor: number,
    st: { text: string; warn: boolean } | null,
    id: string | null | 'rest',
  ) => (
    <button
      type="button"
      key={key}
      aria-pressed={active === id}
      onClick={() => id !== 'rest' && onPick(id)}
      disabled={id === 'rest'}
      className={
        'orv-row-press grid w-full grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-3 border-t border-orv-line py-2 text-left first:border-t-0 disabled:cursor-default' +
        (active === id ? ' bg-orv-selected' : '')
      }
    >
      <Tile soft="neutral">{id === 'rest' ? <MoreHorizontal size={17} /> : <CatIcon c={c} />}</Tile>
      <span className="min-w-0">
        <span className="mb-[5px] flex gap-2">
          <span className="flex-1 truncate font-medium">{name}</span>
          {st ? (
            <span
              className={'whitespace-nowrap text-[13px] ' + (st.warn ? 'text-orv-warning' : 'text-orv-text2')}
            >
              {st.text}
            </span>
          ) : null}
        </span>
        <span className="flex h-1.5 gap-0.5 overflow-hidden rounded-[6px] bg-orv-sunken">
          <span
            className="transition-[width] duration-500"
            style={{ width: `${(minor / max) * 100}%`, background: 'var(--orv-chart-mine)' }}
          />
        </span>
      </span>
      <span className="tabular min-w-16 whitespace-nowrap text-right font-semibold">
        {formatMoney(minor)}
      </span>
    </button>
  );
  return (
    <Panel
      title="Where it went"
      aside={
        <Btn size="sm" onClick={onBudgets}>
          Budgets
        </Btn>
      }
    >
      {rows.length ? (
        <div>
          {top.map((r) => {
            const c = categories.find((x) => x.id === r.categoryId);
            return line(
              r.categoryId ?? 'none',
              c,
              c?.name ?? 'Not filed',
              r.spentMinor,
              status(r.categoryId),
              r.categoryId,
            );
          })}
          {rest.length ? line('rest', null, 'Everything else', restMinor, null, 'rest') : null}
        </div>
      ) : (
        <p className="text-[13px] text-orv-text2">Nothing spent in {monthWord(month)} yet.</p>
      )}
    </Panel>
  );
}

function Payments({
  month,
  cat,
  onClearCat,
  onOpen,
  search,
}: {
  month: string;
  cat: string | null | undefined;
  onClearCat(): void;
  onOpen(t: Transaction): void;
  search: number;
}) {
  const { transactions, categories, accounts } = useMoney();
  const tz = zone();
  const today = dayIn(new Date(), tz);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [check, setCheck] = useState(false);
  /** what is listed: only what counts, until asked otherwise (spec 0037 §5) */
  const [view, setView] = useState<'counted' | 'moved' | 'all'>('counted');
  const [more, setMore] = useState(1);
  useEffect(() => {
    if (!search) return;
    setSearching(true);
    setTimeout(() => document.getElementById('money-search')?.focus(), 0);
  }, [search]);
  const toCheck = useMemo(() => transactions.filter((t) => !t.reviewed), [transactions]);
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
  const list = useMemo(
    () =>
      (check ? toCheck : transactions).filter(
        (t) =>
          (q || check || monthOf(t.occurredAt, tz) === month) &&
          (cat === undefined || t.categoryId === cat) &&
          // what waits for an answer is listed too; a search and "to check" look through everything
          (q ||
            check ||
            view === 'all' ||
            (view === 'counted') === (!t.reviewed || (t.counted && !t.transfer))) &&
          (!q || matchesQuery(t, q, tz)),
      ),
    [transactions, toCheck, check, q, month, tz, cat, view],
  );
  // a short list here, like the design; History has every day in full
  const filtered = check || !!q || cat !== undefined;
  const moved = !check && !q && view === 'counted' && cat === undefined;
  const shown = list.slice(0, more === 1 && !filtered ? FIRST : 40 * more);
  const groups = useMemo(() => {
    const out: { day: string; items: Transaction[] }[] = [];
    for (const t of shown) {
      const d = dayIn(new Date(t.occurredAt), tz);
      const g = out[out.length - 1];
      if (g?.day === d) g.items.push(t);
      else out.push({ day: d, items: [t] });
    }
    return out;
  }, [shown, tz]);
  const catOf = (id: string | null) => categories.find((c) => c.id === id);
  const acctOf = (id: string | null) => accounts.find((a) => a.id === id);
  return (
    <Panel
      title="Payments"
      aside={
        <>
          {!check && !searching ? (
            <select
              aria-label="Show payments"
              value={view}
              onChange={(e) => setView(e.target.value as typeof view)}
              className="h-8 rounded-[10px] border border-orv-line-strong bg-orv-surface px-2 text-[13px] font-medium"
            >
              <option value="counted">Counted</option>
              <option value="moved">Doesn’t count</option>
              <option value="all">All</option>
            </select>
          ) : null}
          {toCheck.length ? (
            <Btn size="sm" tone="soft" aria-pressed={check} onClick={() => setCheck((v) => !v)}>
              {check ? 'All payments' : `${toCheck.length} to check`}
            </Btn>
          ) : null}
          <Btn
            size="sm"
            tone="ghost"
            className="px-[9px]"
            aria-label={searching ? 'Close search' : 'Search payments'}
            title="Search (/)"
            onClick={() => {
              setSearching((v) => !v);
              setQuery('');
            }}
          >
            {searching ? <X size={16} /> : <Search size={16} />}
          </Btn>
        </>
      }
    >
      {searching ? (
        <input
          id="money-search"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && (setSearching(false), setQuery(''))}
          placeholder="Swiggy, food over 500, last week, HDFC…"
          aria-label="Search payments"
          className="mb-3 h-9 w-full rounded-[10px] border border-orv-line-strong bg-orv-field px-3 text-[14px] outline-none focus:border-orv-accent-fill"
        />
      ) : null}
      {filtered ? (
        <p className="mb-2 flex items-center gap-2 text-[13px] text-orv-text2">
          <span className="tabular flex-1">
            {list.length} found ·{' '}
            {formatMoney(list.filter((t) => t.direction === 'debit').reduce((a, t) => a + t.amountMinor, 0))}{' '}
            out
          </span>
          {cat !== undefined ? (
            <button
              type="button"
              onClick={onClearCat}
              className="font-medium text-orv-accent-ink hover:underline"
            >
              {catOf(cat)?.name ?? 'Not filed'} ×
            </button>
          ) : null}
        </p>
      ) : null}
      <div role="list" aria-label="Transactions">
        {groups.map((g, gi) => (
          <div key={g.day} role="presentation">
            <h3 className={'mb-0.5 text-[13px] font-medium text-orv-text2 ' + (gi ? 'mt-3.5' : '')}>
              {dayHead(g.day, today)}
            </h3>
            {g.items.map((t) => {
              const c = catOf(t.categoryId);
              const a = acctOf(t.accountId);
              const credit = t.direction === 'credit';
              return (
                <button
                  key={t.id}
                  role="listitem"
                  type="button"
                  onClick={() => onOpen(t)}
                  className="orv-row-press flex w-full min-w-0 items-center gap-3 border-t border-orv-line py-[9px] text-left first-of-type:border-t-0"
                >
                  <Tile soft="neutral">
                    <CatIcon c={c} />
                  </Tile>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium leading-[1.35]">{txName(t, c)}</span>
                    <span className="block truncate text-[13px] leading-[1.4] text-orv-text2">
                      {[
                        t.transfer
                          ? 'Between my accounts'
                          : !t.counted && t.reviewed
                            ? 'Doesn’t count'
                            : (c?.name ?? (t.reviewed ? 'Not filed' : 'To check')),
                        a?.name,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    </span>
                  </span>
                  <span className="flex-none text-right">
                    <span
                      className={
                        'tabular block whitespace-nowrap font-semibold ' + (credit ? 'text-orv-success' : '')
                      }
                    >
                      {credit ? '+' : '−'}
                      {formatMoney(t.amountMinor)}
                    </span>
                    <span className="tabular block whitespace-nowrap text-[12px] text-orv-text3">
                      {seen(t)}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        ))}
        {!list.length ? (
          <p className="text-[13px] text-orv-text2">
            {filtered
              ? 'Nothing matches. Clear the search to see more.'
              : moved
                ? 'Nothing counted this month yet.'
                : 'No payments this month yet.'}
          </p>
        ) : null}
      </div>
      {list.length > shown.length ? (
        <Btn size="sm" className="mt-3 w-full" onClick={() => setMore((m) => m + 1)}>
          Show more
        </Btn>
      ) : null}
    </Panel>
  );
}

function WhatChanged({ month }: { month: string }) {
  const { categories, accounts } = useMoney();
  const counting = useCounting();
  const tz = zone();
  const r = useMemo(
    () =>
      spendChange({
        txs: counting,
        month,
        timeZone: tz,
        categories,
        cardIds: new Set(accounts.filter((a) => a.kind === 'card').map((a) => a.id)),
      }),
    [counting, month, tz, categories, accounts],
  );
  return (
    <Panel title="What changed in how you spend" sub="From the last 6 months">
      {r.findings.length ? (
        <div>
          {r.findings.map((f) => {
            const c = categories.find((x) => x.id === f.categoryId);
            return (
              <div
                key={f.title}
                className="flex min-w-0 items-center gap-3 border-t border-orv-line py-[9px] first:border-t-0"
              >
                <Tile soft={f.tone === 'up' ? 'warning' : 'neutral'}>
                  {f.kind === 'category' ? (
                    c ? (
                      <CatIcon c={c} />
                    ) : (
                      <TrendingUp size={17} />
                    )
                  ) : f.kind === 'weekend' ? (
                    <CalendarDays size={17} />
                  ) : f.kind === 'steady' ? (
                    <Repeat size={17} />
                  ) : (
                    <TrendingUp size={17} />
                  )}
                </Tile>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium leading-[1.35]">{f.title}</span>
                  <span className="block text-[13px] leading-[1.4] text-orv-text2">{f.detail}</span>
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-[13px] text-orv-text2">Two months of payments show what changed.</p>
      )}
    </Panel>
  );
}

type Counted = ReturnType<typeof useCounting>;

/**
 * Day by day: what each day of the month spent, one thin bar a day (payments that count as spending, before any
 * refund comes off). Hover or focus a bar for the day and the amount.
 */
function DayByDay({
  txs,
  month,
  today,
  tz,
  cardIds,
}: {
  txs: Counted;
  month: string;
  today: string;
  tz: string;
  cardIds: ReadonlySet<string>;
}) {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const per = useMemo(() => {
    const a = Array.from({ length: days }, () => 0);
    for (const t of txs) {
      if (monthOf(t.occurredAt, tz) !== month || !isSpending(t, cardIds)) continue;
      a[Number(dayIn(new Date(t.occurredAt), tz).slice(8, 10)) - 1]! += t.amountMinor;
    }
    return a;
  }, [txs, month, tz, cardIds, days]);
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...per);
  const upTo = month === today.slice(0, 7) ? Number(today.slice(8, 10)) : days;
  const spentDays = per.slice(0, upTo).filter((v) => v > 0).length;
  const avg = upTo ? per.slice(0, upTo).reduce((a, v) => a + v, 0) / upTo : 0;
  const shown = hover ?? null;
  const dayName = (d: number) =>
    new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
  return (
    <Panel
      title="Day by day"
      aside={
        <span className="tabular text-[13px] text-orv-text2">
          {shown !== null ? (
            <>
              {dayName(shown + 1)} · <b className="font-semibold text-orv-text">{formatMoney(per[shown]!)}</b>
            </>
          ) : (
            <>
              about <b className="font-semibold text-orv-text">{formatMoney(Math.round(avg / 100) * 100)}</b>{' '}
              a day
            </>
          )}
        </span>
      }
    >
      <div
        role="list"
        aria-label={`Spent each day in ${monthWord(month)}`}
        className="relative flex h-[132px] items-end gap-[3px]"
        onMouseLeave={() => setHover(null)}
      >
        {avg > 0 ? (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 border-t border-dashed border-orv-line"
            style={{ bottom: `${Math.min(100, (avg / max) * 100)}%` }}
          />
        ) : null}
        {per.map((v, i) => {
          const future = i + 1 > upTo;
          const isToday = month === today.slice(0, 7) && i + 1 === upTo;
          return (
            <span
              key={i}
              role="listitem"
              tabIndex={future ? -1 : 0}
              aria-label={`${dayName(i + 1)}: ${formatMoney(v)}`}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              className="group relative flex h-full min-w-0 flex-1 cursor-default items-end outline-none"
            >
              <span
                className={cn(
                  'block w-full origin-bottom rounded-t-[4px] transition-[height,background-color] duration-500 ease-[cubic-bezier(.2,.8,.2,1)]',
                  future || v === 0
                    ? 'bg-orv-sunken'
                    : isToday || hover === i
                      ? 'bg-orv-accent-fill'
                      : 'bg-orv-accent-fill/45 group-hover:bg-orv-accent-fill',
                )}
                style={{ height: future || v === 0 ? 3 : `${Math.max(4, (v / max) * 100)}%` }}
              />
            </span>
          );
        })}
      </div>
      <div className="mt-2 flex justify-between text-[12px] text-orv-text2">
        <span>1</span>
        <span>{Math.ceil(days / 2)}</span>
        <span>{days}</span>
      </div>
      <p className="mt-2 text-[13px] text-orv-text2">
        Spent on {spentDays} of {upTo} day{upTo === 1 ? '' : 's'}. The dashed line is the average.
      </p>
    </Panel>
  );
}

/** Paid from: the month's spending by the bank, card or cash it left; each opens that account. */
function PaidFrom({
  txs,
  month,
  tz,
  cardIds,
}: {
  txs: Counted;
  month: string;
  tz: string;
  cardIds: ReadonlySet<string>;
}) {
  const { accounts } = useMoney();
  const rows = useMemo(() => {
    const by = new Map<string | null, { minor: number; n: number }>();
    for (const t of txs) {
      if (monthOf(t.occurredAt, tz) !== month || !isSpending(t, cardIds)) continue;
      const b = by.get(t.accountId) ?? { minor: 0, n: 0 };
      b.minor += t.amountMinor;
      b.n++;
      by.set(t.accountId, b);
    }
    return [...by]
      .map(([id, v]) => ({ id, ...v, acc: accounts.find((a) => a.id === id) }))
      .sort((a, b) => b.minor - a.minor);
  }, [txs, month, tz, cardIds, accounts]);
  const total = rows.reduce((a, r) => a + r.minor, 0);
  if (!rows.length) return null;
  return (
    <Panel title="Paid from" sub={`${monthWord(month)}, by account`}>
      <div className="flex flex-col">
        {rows.map((r) => {
          const a = r.acc;
          const cash = a?.kind === 'cash';
          const share = total ? r.minor / total : 0;
          const inside = (
            <>
              <Tile
                colour={a ? (cash ? '#0B6E49' : bankColour(a.institution, a.kind)) : undefined}
                bank={a?.institution}
                soft={a ? undefined : 'neutral'}
              >
                {a ? (cash ? '₹' : initial(a.name, a.institution)) : '?'}
              </Tile>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className="flex-1 truncate font-medium">
                    {a ? accountLabel(a) : 'No account yet'}
                  </span>
                  <span className="tabular font-semibold">{formatMoney(r.minor)}</span>
                </span>
                <span className="mt-1.5 flex items-center gap-2">
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-orv-sunken">
                    <span
                      className="block h-full rounded-full bg-orv-accent-fill transition-[width] duration-700 ease-[cubic-bezier(.2,.8,.2,1)]"
                      style={{ width: `${Math.max(2, share * 100)}%` }}
                    />
                  </span>
                  <span className="tabular w-[86px] text-right text-[12px] text-orv-text2">
                    {r.n} payment{r.n === 1 ? '' : 's'}
                  </span>
                </span>
              </span>
            </>
          );
          const cls =
            'orv-row-press flex items-center gap-3 border-t border-orv-line py-2.5 first:border-t-0';
          return a ? (
            <Link
              key={r.id ?? 'none'}
              href={
                a.kind === 'card'
                  ? `/money/cards/${a.id}`
                  : `/money?view=accounts&account=${encodeURIComponent(a.id)}`
              }
              className={cls}
            >
              {inside}
            </Link>
          ) : (
            <div key="none" className={cls.replace('orv-row-press ', '')}>
              {inside}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
