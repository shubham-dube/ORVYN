'use client';

import { type Category, formatMoney, type Transaction } from '@orvyn/contracts';
import {
  occurredAtFor,
  monthOf,
  monthStory,
  parseSpend,
  parseStatement,
  prevMonth,
  subscriptions,
  summarise,
} from '@orvyn/money';
import {
  ArrowLeftRight,
  BadgePercent,
  Briefcase,
  Car,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clapperboard,
  Download,
  FileUp,
  Fuel,
  Gift,
  GraduationCap,
  HeartPulse,
  House,
  type LucideIcon,
  Plane,
  Plus,
  PlusCircle,
  Receipt,
  Repeat,
  Search,
  Settings2,
  ShoppingBag,
  ShoppingBasket,
  Sparkles,
  Store,
  Trash2,
  TrendingUp,
  Undo2,
  Utensils,
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Glass, Label, Segmented, Sheet, SkeletonRows, Switch, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { AddTransactionSheet, ManageSheet, transactionsCsv } from '@/components/money-extras';
import { InsightsPanel, MerchantSheet } from '@/components/money-brain';
import { HandCard, PeopleCard } from '@/components/money-hand';
import { cn } from '@/lib/cn';
import { FloodBar, FloodButton, FloodFact, FloodPage, Section } from '@/components/flood';
import { useFab } from '@/lib/fab';
import { useMoney } from '@/lib/money';

const ICONS: Record<string, LucideIcon> = {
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
  'undo-2': Undo2,
  'plus-circle': PlusCircle,
  'arrow-left-right': ArrowLeftRight,
};
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const label = (c?: Category | null) => `var(--orv-label-${c?.colour ?? 'slate'})`;
const monthName = (m: string) =>
  new Date(`${m}-01T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

export default function MoneyPage() {
  return (
    <Suspense>
      <MoneyView />
    </Suspense>
  );
}

function MoneyView() {
  const { ready, transactions, categories, updateTransaction } = useMoney();
  const tz = zone();
  const [month, setMonth] = useState(() => monthOf(new Date().toISOString(), tz));
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [adding, setAdding] = useState(false);
  const [trackSeed, setTrackSeed] = useState<Record<string, string> | null>(null);
  const [managing, setManaging] = useState(false);
  const [f, setF] = useState<Filters>(NO_FILTERS);
  const { accounts } = useMoney();
  const cat = (id: string | null) => categories.find((c) => c.id === id);
  // money that only moves (lent, paid back, a credit you said isn't income) stays out of every sum (spec 0014)
  const counting = useMemo(
    () => transactions.map((t) => (t.counted ? t : { ...t, transfer: true })),
    [transactions],
  );
  const s = useMemo(() => summarise(counting, month, tz), [counting, month, tz]);
  const story = useMemo(() => monthStory(counting, month, tz), [counting, month, tz]);
  const subs = useMemo(() => subscriptions(counting, month, tz), [counting, month, tz]);
  const fresh = transactions.filter((t) => !t.reviewed);
  const filtering = !!(f.q.trim() || f.category || f.account || f.direction || f.all);
  const inMonth = useMemo(
    () => transactions.filter((t) => (f.all || monthOf(t.occurredAt, tz) === month) && matches(t, f, cat)),
    [transactions, month, tz, f, categories],
  );
  const totals = useMemo(() => {
    let out = 0,
      inn = 0;
    for (const t of inMonth)
      if (!t.transfer && t.counted) {
        if (t.direction === 'credit') inn += t.amountMinor;
        else out += t.amountMinor;
      }
    return { out, inn };
  }, [inMonth]);
  const thisMonth = monthOf(new Date().toISOString(), tz);
  const next = (m: string) => {
    const [y, mo] = m.split('-').map(Number) as [number, number];
    return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  };

  const { budgets } = useMoney();
  const overall = budgets.find((b) => !b.archived && !b.categoryId && b.from <= month);
  const daysLeft = (() => {
    if (month !== thisMonth) return 0;
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() - d.getDate() + 1;
  })();
  const params = useSearchParams();
  const router = useRouter();
  // "Spend" and "Scan a bill" from Home's menu land here
  useEffect(() => {
    const add = params.get('add');
    if (add === 'spend' || add === 'scan') {
      setAdding(true);
      router.replace('/money');
    }
  }, [params, router]);
  useFab({ label: 'Spend', icon: Plus, run: () => setAdding(true) });

  return (
    <FloodPage
      kicker={monthName(month)}
      title="Money"
      actions={
        <div role="group" aria-label="Month" className="flex items-center gap-1">
          <FloodButton label="Previous month" onClick={() => setMonth(prevMonth(month))}>
            <ChevronLeft size={16} />
          </FloodButton>
          {month !== thisMonth ? (
            <FloodButton onClick={() => setMonth(thisMonth)} label="Back to this month">
              Now
            </FloodButton>
          ) : null}
          <FloodButton label="Next month" disabled={month >= thisMonth} onClick={() => setMonth(next(month))}>
            <ChevronRight size={16} />
          </FloodButton>
        </div>
      }
      hero={<span aria-label="Spent this month">{formatMoney(s.spentMinor)}</span>}
      heroLabel={
        story.deltaMinor === 0
          ? `spent · same as ${monthName(prevMonth(month)).split(' ')[0]}`
          : `spent · ${formatMoney(Math.abs(story.deltaMinor))} ${story.deltaMinor > 0 ? 'more' : 'less'} than ${monthName(prevMonth(month)).split(' ')[0]}`
      }
      facts={
        <>
          {overall ? (
            <FloodBar
              value={s.spentMinor}
              max={overall.amountMinor}
              label={
                s.spentMinor > overall.amountMinor
                  ? `${formatMoney(s.spentMinor - overall.amountMinor)} over the ${formatMoney(overall.amountMinor)} budget`
                  : `${formatMoney(overall.amountMinor - s.spentMinor)} left of ${formatMoney(overall.amountMinor)}${daysLeft ? ` · ${daysLeft} days to go` : ''}`
              }
            />
          ) : null}
          <FloodFact
            label="Came in"
            hint="Transfers and paybacks aren’t counted"
            value={formatMoney(s.earnedMinor)}
          />
          {fresh.length ? (
            <FloodFact
              label="New to check"
              hint="Read from your bank and UPI messages"
              value={fresh.length}
              onClick={() => document.getElementById('money-new')?.scrollIntoView({ behavior: 'smooth' })}
            />
          ) : null}
          {s.byCategory.slice(0, 4).map((b) => (
            <FloodFact
              key={b.categoryId ?? 'none'}
              label={cat(b.categoryId)?.name ?? 'Uncategorised'}
              hint={`${b.count} ${b.count === 1 ? 'payment' : 'payments'}`}
              value={formatMoney(b.spentMinor)}
              onClick={() => setF({ ...NO_FILTERS, category: b.categoryId ?? '' })}
            />
          ))}
        </>
      }
      footer={
        <p className="text-[12.5px] opacity-75">
          Type “₹450 zomato yesterday” anywhere with ⌘K, or press C here.
        </p>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <div className="min-w-0 flex-1">
            <QuickEntry onDetails={() => setAdding(true)} />
          </div>
          <div className="order-first flex shrink-0 items-center justify-end gap-0.5 sm:order-none sm:pt-1">
            <ImportStatement />
            <Button
              size="sm"
              variant="ghost"
              aria-label="Export to a spreadsheet"
              onClick={() => exportCsv(inMonth, f.all ? 'all' : month)}
            >
              <Download size={16} />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Manage accounts, categories and repeating entries"
              onClick={() => setManaging(true)}
            >
              <Settings2 size={16} />
            </Button>
          </div>
        </div>

        {fresh.length ? (
          <Section
            title={`New · ${fresh.length}`}
            action={
              <Button size="sm" variant="ghost" onClick={() => void markAll(fresh)}>
                <Check size={14} /> All fine
              </Button>
            }
          >
            <div id="money-new" aria-label="New">
              <TxList items={fresh.slice(0, 8)} cat={cat} onOpen={setEditing} fresh />
            </div>
          </Section>
        ) : null}

        <InsightsPanel
          month={month}
          onOpenTx={(id) => setEditing(transactions.find((t) => t.id === id) ?? null)}
          onTrack={(x) => {
            setTrackSeed({
              amount: String(x.amountMinor / 100),
              merchant: x.merchant,
              categoryId: x.categoryId ?? '',
              rrule: `FREQ=MONTHLY;BYMONTHDAY=${x.day}`,
            });
            setAdding(true);
          }}
        />

        <Section
          title={f.all ? 'All time' : monthName(month)}
          action={
            filtering ? (
              <span className="num text-[12px] text-orv-muted" aria-live="polite">
                {inMonth.length} found · {formatMoney(totals.out)} spent
                {totals.inn ? ` · ${formatMoney(totals.inn)} came in` : ''}
              </span>
            ) : null
          }
        >
          <div className="flex flex-col gap-3" aria-label="Transactions">
            <FilterBar f={f} setF={setF} categories={categories} accounts={accounts} />
            {!ready ? (
              <SkeletonRows rows={5} label="Loading transactions" />
            ) : inMonth.length ? (
              <TxList items={inMonth} cat={cat} onOpen={setEditing} />
            ) : filtering ? (
              <p className="text-small text-orv-muted">Nothing matches. Clear a filter to see more.</p>
            ) : (
              <p className="text-small text-orv-muted">
                Nothing yet. Type above (“spent 240 on lunch”), drop a receipt, import a statement — or let
                your phone read bank and UPI messages.
              </p>
            )}
          </div>
        </Section>

        <div className="grid gap-3 md:grid-cols-2">
          <HandCard />
          <PeopleCard />
          {s.byCategory.length > 4 ? (
            <Glass className="flex flex-col gap-2 p-4" aria-label="By category">
              <Label>By category</Label>
              {s.byCategory.map((b) => {
                const c = cat(b.categoryId);
                const Icon = ICONS[c?.icon ?? 'circle'] ?? Circle;
                return (
                  <div key={b.categoryId ?? 'none'} className="flex items-center gap-2 text-[13px]">
                    <Icon size={14} style={{ color: label(c) }} aria-hidden />
                    <span className="flex-1 truncate">{c?.name ?? 'Uncategorised'}</span>
                    <span className="num text-orv-muted">{formatMoney(b.spentMinor)}</span>
                  </div>
                );
              })}
            </Glass>
          ) : null}
          {story.moves.length ? (
            <Glass className="flex flex-col gap-1 p-4" aria-label="What changed">
              <Label>What changed</Label>
              {story.moves.slice(0, 4).map((m) => (
                <p key={m.categoryId ?? 'none'} className="text-[13px]">
                  <span className="font-medium">{cat(m.categoryId)?.name ?? 'Uncategorised'}</span>{' '}
                  <span className={m.deltaMinor > 0 ? 'text-orv-danger' : 'text-orv-success'}>
                    {m.deltaMinor > 0 ? '+' : '−'}
                    {formatMoney(Math.abs(m.deltaMinor))}
                  </span>{' '}
                  <span className="text-orv-muted">vs last month</span>
                </p>
              ))}
            </Glass>
          ) : null}
          {subs.length ? (
            <Glass className="flex flex-col gap-1 p-4" aria-label="Subscriptions">
              <Label>Subscriptions · {formatMoney(subs.reduce((a, x) => a + x.amountMinor, 0))}/month</Label>
              {subs.map((x) => (
                <div key={x.merchant} className="flex justify-between text-[13px]">
                  <span>{x.merchant}</span>
                  <span className="num text-orv-muted">{formatMoney(x.amountMinor)}</span>
                </div>
              ))}
            </Glass>
          ) : null}
          <Budgets />
        </div>
      </div>

      <TxSheet tx={editing} onClose={() => setEditing(null)} />
      <AddTransactionSheet
        open={adding}
        seed={trackSeed ?? undefined}
        onClose={() => {
          setAdding(false);
          setTrackSeed(null);
        }}
      />
      <ManageSheet open={managing} onClose={() => setManaging(false)} />
    </FloodPage>
  );

  function exportCsv(list: Transaction[], name: string) {
    const blob = new Blob([transactionsCsv(list, categories, accounts, tz)], {
      type: 'text/csv;charset=utf-8',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `orvyn-money-${name}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  async function markAll(list: Transaction[]) {
    for (const t of list) await updateTransaction(t.id, { reviewed: true });
  }
}

function TxList({
  items,
  cat,
  onOpen,
  fresh,
}: {
  items: Transaction[];
  cat(id: string | null): Category | undefined;
  onOpen(t: Transaction): void;
  fresh?: boolean;
}) {
  const money = useMoney();
  let lastDay = '';
  return (
    <ul
      className="flex flex-col"
      role="list"
      aria-label={fresh ? 'New transactions' : 'Transactions this month'}
    >
      {items.map((t) => {
        const c = cat(t.categoryId);
        const Icon = ICONS[c?.icon ?? 'circle'] ?? Circle;
        const day = new Date(t.occurredAt).toLocaleDateString(undefined, {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        });
        const header = !fresh && day !== lastDay ? ((lastDay = day), day) : null;
        return (
          <li key={t.id}>
            {header ? (
              <p className="mb-0.5 mt-3 px-1 text-[11.5px] font-semibold text-orv-faint first:mt-0">
                {header}
              </p>
            ) : null}
            <div className="flex min-h-[44px] items-center gap-3 rounded-orv-sm px-1 py-1 hover:bg-orv-chip">
              <span
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-orv-sm"
                style={{ background: `color-mix(in srgb, ${label(c)} 16%, transparent)` }}
                aria-hidden
              >
                <Icon size={15} style={{ color: label(c) }} />
              </span>
              <button className="min-w-0 flex-1 text-left" onClick={() => onOpen(t)}>
                <span className="block truncate text-[14px] font-semibold leading-tight">
                  {t.title || t.merchant || c?.name || 'Transaction'}
                </span>
                <span className="block truncate text-[12px] text-orv-muted">
                  {[
                    t.title && t.merchant ? t.merchant : null,
                    t.transfer
                      ? 'moved'
                      : t.iouId
                        ? t.direction === 'credit'
                          ? 'paid back'
                          : 'lent'
                        : (c?.name ?? 'Uncategorised'),
                    t.source === 'manual' ? 'typed' : t.source,
                    fresh ? day : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  {!t.counted && !t.transfer && !t.iouId ? (
                    <span className="ml-1 text-orv-faint">· not counted</span>
                  ) : null}
                </span>
              </button>
              <span
                className={cn('num shrink-0 text-[15px]', t.direction === 'credit' && 'text-orv-success')}
              >
                {t.direction === 'credit' ? '+' : ''}
                {formatMoney(t.amountMinor, t.currency)}
              </span>
              {fresh && t.direction === 'credit' && !t.counted && !t.iouId ? (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void money.updateTransaction(t.id, { reviewed: true, counted: true })}
                  >
                    <Check size={14} /> Count it
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void money.updateTransaction(t.id, { reviewed: true, counted: false })}
                  >
                    Not income
                  </Button>
                </>
              ) : fresh ? (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Looks right: ${t.merchant || 'transaction'}`}
                  onClick={() => void money.updateTransaction(t.id, { reviewed: true })}
                >
                  <Check size={14} />
                </Button>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function QuickEntry({ onDetails }: { onDetails(): void }) {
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
      (Date.parse(`${p.date}T00:00:00Z`) -
        Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now)}T00:00:00Z`)) /
        86_400_000,
    );
    if (diff === 0) return null;
    if (diff === -1) return 'yesterday';
    return when.toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: tz });
  })();
  return (
    <Glass className="py-1 pl-3 pr-1.5">
      <form
        className="flex flex-wrap items-center gap-x-2"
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
        <Plus size={17} className="shrink-0 text-orv-muted" aria-hidden />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="“₹450 zomato yesterday”, “uber 180”, “salary 85000”"
          aria-label="New transaction"
          maxLength={200}
          className="h-10 min-w-0 flex-1 basis-40 bg-transparent text-[16px] outline-none placeholder:text-orv-faint sm:text-[14px]"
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
        <Button type="button" size="sm" variant="ghost" onClick={onDetails}>
          Details
        </Button>
        <Button type="submit" size="sm" variant="primary" disabled={!p}>
          Add
        </Button>
      </form>
    </Glass>
  );
}

interface Filters {
  q: string;
  category: string;
  account: string;
  direction: '' | 'debit' | 'credit';
  all: boolean;
}
const NO_FILTERS: Filters = { q: '', category: '', account: '', direction: '', all: false };

function matches(t: Transaction, f: Filters, cat: (id: string | null) => Category | undefined): boolean {
  if (f.direction && t.direction !== f.direction) return false;
  if (f.category && (f.category === 'none' ? t.categoryId !== null : t.categoryId !== f.category))
    return false;
  if (f.account && t.accountId !== f.account) return false;
  const q = f.q.trim().toLowerCase();
  if (!q) return true;
  const amount = (t.amountMinor / 100).toString();
  return [t.title, t.merchant, t.rawMerchant, t.note, cat(t.categoryId)?.name ?? '', amount, ...t.tags].some(
    (x) => x.toLowerCase().includes(q.replace(/^₹/, '')),
  );
}

function FilterBar({
  f,
  setF,
  categories,
  accounts,
}: {
  f: Filters;
  setF(f: Filters): void;
  categories: Category[];
  accounts: { id: string; name: string; archived: boolean }[];
}) {
  const sel = 'h-9 rounded-orv-md border border-orv-edge bg-orv-glass px-2 text-[13px] text-orv-text';
  const dirty = f.q || f.category || f.account || f.direction || f.all;
  return (
    <div className="flex flex-wrap items-center gap-2" role="search" aria-label="Filter transactions">
      <label className="flex h-9 min-w-40 flex-1 items-center gap-2 rounded-orv-md border border-orv-edge bg-orv-glass px-2">
        <Search size={14} className="text-orv-faint" aria-hidden />
        <input
          aria-label="Search transactions"
          placeholder="Search merchant, note, amount"
          value={f.q}
          onChange={(e) => setF({ ...f, q: e.target.value })}
          className="w-full bg-transparent text-[13px] outline-none placeholder:text-orv-faint"
        />
      </label>
      <select
        aria-label="Category"
        className={sel}
        value={f.category}
        onChange={(e) => setF({ ...f, category: e.target.value })}
      >
        <option value="">All categories</option>
        <option value="none">Uncategorised</option>
        {categories
          .filter((c) => !c.archived)
          .map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
      </select>
      <select
        aria-label="Account"
        className={sel}
        value={f.account}
        onChange={(e) => setF({ ...f, account: e.target.value })}
      >
        <option value="">All accounts</option>
        {accounts
          .filter((a) => !a.archived)
          .map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
      </select>
      <select
        aria-label="Type"
        className={sel}
        value={f.direction}
        onChange={(e) => setF({ ...f, direction: e.target.value as Filters['direction'] })}
      >
        <option value="">Spent & came in</option>
        <option value="debit">Spent</option>
        <option value="credit">Came in</option>
      </select>
      <label className="flex items-center gap-1.5 text-[13px] text-orv-muted">
        <input type="checkbox" checked={f.all} onChange={(e) => setF({ ...f, all: e.target.checked })} /> All
        time
      </label>
      {dirty ? (
        <Button size="sm" variant="ghost" onClick={() => setF(NO_FILTERS)}>
          Clear
        </Button>
      ) : null}
    </div>
  );
}

function TxSheet({ tx, onClose }: { tx: Transaction | null; onClose(): void }) {
  const { categories, accounts, updateTransaction, removeTransaction } = useMoney();
  const toast = useToast();
  const [d, setD] = useState<Transaction | null>(tx);
  const [shown, setShown] = useState<string | null>(null);
  const [merchant, setMerchant] = useState<string | null>(null);
  if (tx && shown !== tx.id) {
    setShown(tx.id);
    setD(tx);
  }
  if (!tx && shown) setShown(null);
  const save = async () => {
    if (!d) return;
    await updateTransaction(d.id, {
      amountMinor: d.amountMinor,
      direction: d.direction,
      title: d.title,
      merchant: d.merchant,
      categoryId: d.categoryId,
      accountId: d.accountId,
      note: d.note,
      transfer: d.transfer,
      counted: d.counted,
      occurredAt: d.occurredAt,
      reviewed: true,
    });
    onClose();
  };
  const local = (iso: string) => {
    const x = new Date(iso);
    return new Date(x.getTime() - x.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  };
  return (
    <Sheet
      open={!!tx}
      onClose={onClose}
      title="Transaction"
      footer={
        d ? (
          <>
            <Button
              type="button"
              variant="ghost"
              onClick={async () => {
                await removeTransaction(d.id);
                toast({ title: 'Deleted', body: d.merchant || formatMoney(d.amountMinor) });
                onClose();
              }}
            >
              <Trash2 size={14} /> Delete
            </Button>
            <Button type="submit" form="tx-form" variant="primary">
              Save
            </Button>
          </>
        ) : undefined
      }
    >
      {d ? (
        <form
          id="tx-form"
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="flex items-end gap-2">
            <Field label="Amount (₹)">
              {(id) => (
                <Input
                  id={id}
                  inputMode="decimal"
                  value={(d.amountMinor / 100).toString()}
                  onChange={(e) => {
                    const v = Math.round(Number(e.target.value.replace(/,/g, '')) * 100);
                    if (Number.isFinite(v) && v > 0) setD({ ...d, amountMinor: v });
                  }}
                />
              )}
            </Field>
            <Segmented
              label="Direction"
              value={d.direction}
              onChange={(v) => setD({ ...d, direction: v as 'debit' | 'credit' })}
              options={[
                { value: 'debit', label: 'Spent' },
                { value: 'credit', label: 'Came in' },
              ]}
            />
          </div>
          <Field label="Title" hint="What it was for — shown first in the list">
            {(id) => (
              <Input
                id={id}
                value={d.title}
                maxLength={120}
                placeholder="Dinner with Riya"
                onChange={(e) => setD({ ...d, title: e.target.value })}
              />
            )}
          </Field>
          <Field label={d.direction === 'credit' ? 'From' : 'Paid to'}>
            {(id) => (
              <Input
                id={id}
                value={d.merchant}
                maxLength={120}
                onChange={(e) => setD({ ...d, merchant: e.target.value })}
              />
            )}
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Category">
              {(id) => (
                <select
                  id={id}
                  value={d.categoryId ?? ''}
                  onChange={(e) => setD({ ...d, categoryId: e.target.value || null })}
                  className="h-11 w-full rounded-orv-md border border-orv-edge bg-orv-glass px-3 text-[14px]"
                >
                  <option value="">Uncategorised</option>
                  {categories
                    .filter((c) => !c.archived)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              )}
            </Field>
            <Field label="Account">
              {(id) => (
                <select
                  id={id}
                  value={d.accountId ?? ''}
                  onChange={(e) => setD({ ...d, accountId: e.target.value || null })}
                  className="h-11 w-full rounded-orv-md border border-orv-edge bg-orv-glass px-3 text-[14px]"
                >
                  <option value="">—</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                      {a.last4 ? ` ··${a.last4}` : ''}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          <Field label="When">
            {(id) => (
              <Input
                id={id}
                type="datetime-local"
                value={local(d.occurredAt)}
                onChange={(e) =>
                  e.target.value && setD({ ...d, occurredAt: new Date(e.target.value).toISOString() })
                }
              />
            )}
          </Field>
          <Field label="Note">
            {(id) => (
              <Input
                id={id}
                value={d.note}
                maxLength={2000}
                onChange={(e) => setD({ ...d, note: e.target.value })}
              />
            )}
          </Field>
          {!d.transfer ? (
            <div className="flex items-center justify-between">
              <span className="text-[14px]">
                {d.direction === 'credit' ? 'Counts as income' : 'Counts as spending'}
                <span className="block text-[12px] text-orv-muted">
                  Off for money paid back or held for someone
                </span>
              </span>
              <Switch
                checked={d.counted}
                onChange={(v) => setD({ ...d, counted: v })}
                label={d.direction === 'credit' ? 'Counts as income' : 'Counts as spending'}
              />
            </div>
          ) : null}
          <div className="flex items-center justify-between">
            <span className="text-[14px]">Between my own accounts (not spending)</span>
            <Switch
              checked={d.transfer}
              onChange={(v) => setD({ ...d, transfer: v })}
              label="Transfer between my accounts"
            />
          </div>
          {d.merchant ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="self-start"
              onClick={() => setMerchant(d.merchant)}
            >
              <Store size={14} /> See all at {d.merchant}
            </Button>
          ) : null}
          {d.rawMerchant && d.rawMerchant !== d.merchant ? (
            <p className="text-[12px] text-orv-faint">The message said: {d.rawMerchant}</p>
          ) : null}
        </form>
      ) : null}
      <MerchantSheet merchant={merchant} onClose={() => setMerchant(null)} />
    </Sheet>
  );
}

function Budgets() {
  const { budgets, categories, saveBudget, removeBudget } = useMoney();
  const [categoryId, setCategoryId] = useState('');
  const [amount, setAmount] = useState('');
  const thisMonth = monthOf(new Date().toISOString(), zone());
  const live = budgets.filter((b) => !b.archived);
  return (
    <Glass className="flex flex-col gap-2 p-4" aria-label="Set budgets">
      <Label>Monthly budgets</Label>
      {live.map((b) => (
        <div key={b.id} className="flex items-center gap-2 text-[13px]">
          <span className="flex-1">
            {b.categoryId ? (categories.find((c) => c.id === b.categoryId)?.name ?? '—') : 'Everything'}
          </span>
          <span className="tabular-nums">{formatMoney(b.amountMinor)}</span>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Remove budget"
            onClick={() => void removeBudget(b.id)}
          >
            <Trash2 size={13} />
          </Button>
        </div>
      ))}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const v = Math.round(Number(amount.replace(/,/g, '')) * 100);
          if (!(v > 0)) return;
          const existing = live.find((b) => (b.categoryId ?? '') === categoryId);
          void saveBudget(existing?.id ?? null, {
            categoryId: categoryId || null,
            amountMinor: v,
            from: thisMonth,
          });
          setAmount('');
        }}
      >
        <select
          aria-label="Budget for"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="h-9 min-w-0 flex-1 rounded-orv-md border border-orv-edge bg-orv-glass px-2 text-[13px]"
        >
          <option value="">Everything</option>
          {categories
            .filter((c) => c.kind === 'expense' && !c.archived)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
        <input
          aria-label="Budget amount"
          inputMode="decimal"
          placeholder="₹ a month"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="h-9 w-24 rounded-orv-md border border-orv-edge bg-orv-glass px-2 text-[13px]"
        />
        <Button size="sm" type="submit">
          Set
        </Button>
      </form>
    </Glass>
  );
}

function ImportStatement() {
  const { accounts, importStatement, saveAccount } = useMoney();
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<ReturnType<typeof parseStatement> | null>(null);
  const [accountId, setAccountId] = useState('');
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => file.current?.click()}>
        <FileUp size={14} /> Import statement
      </Button>
      <input
        ref={file}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        aria-label="Statement file"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          const parsed = parseStatement(await f.text());
          if (!parsed.rows.length) toast({ title: 'No transactions found in that file', tone: 'danger' });
          else setRows(parsed);
        }}
      />
      <Sheet open={!!rows} onClose={() => setRows(null)} title="Import statement">
        {rows ? (
          <div className="flex flex-col gap-3">
            <p className="text-[14px]">
              {rows.rows.length} transactions found
              {rows.skipped ? ` (${rows.skipped} lines weren’t transactions)` : ''}. Ones you already have are
              skipped.
            </p>
            <Field label="Into account">
              {(id) => (
                <select
                  id={id}
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="h-11 w-full rounded-orv-md border border-orv-edge bg-orv-glass px-3 text-[14px]"
                >
                  <option value="">A new account…</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {!accountId ? (
              <Field label="Account name">
                {(id) => (
                  <Input
                    id={id}
                    value={newName}
                    placeholder="HDFC Savings"
                    onChange={(e) => setNewName(e.target.value)}
                  />
                )}
              </Field>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setRows(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={busy}
                disabled={!accountId && !newName.trim()}
                onClick={async () => {
                  setBusy(true);
                  const acct = accountId || (await saveAccount(null, { name: newName.trim(), kind: 'bank' }));
                  const r = await importStatement(rows.rows, acct);
                  setBusy(false);
                  setRows(null);
                  toast({
                    title: `Imported ${r.added}`,
                    body: r.skipped ? `${r.skipped} were already here` : undefined,
                    tone: 'success',
                  });
                }}
              >
                Import
              </Button>
            </div>
          </div>
        ) : null}
      </Sheet>
    </>
  );
}

/** The title a typed entry gets: what it was for ("Lunch"), not a repeat of the merchant ("uber"). */
function quickTitle(note: string, merchant: string): string {
  const n = note.trim();
  if (!n || n.toLowerCase() === merchant.trim().toLowerCase()) return '';
  return n[0]!.toUpperCase() + n.slice(1);
}
