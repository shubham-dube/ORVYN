'use client';

/**
 * Money (spec 0027 §E): Overview · Activity · Plans under one header. Overview at ≥ 1024 px is two columns and a
 * 360 px side panel; below that one column in the same order. Keyboard: `/` search, `n` add, `g o` / `g a` / `g p`
 * views, and on Overview `j`/`k`, `1`–`3`, `x`, `t` answer what waits for a look.
 */
import { type Bill, type Recurring, type Transaction } from '@orvyn/contracts';
import { monthOf, prevMonth, type UpcomingItem } from '@orvyn/money';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileUp,
  MoreHorizontal,
  Plus,
  Search,
  Settings2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { JoinCard, WhichAccount } from '@/components/money-accounts';
import { ActivityView } from '@/components/money-activity';
import { zone } from '@/components/money-bits';
import { InsightCards } from '@/components/money-brain';
import { HistoryView } from '@/components/money-history';
import { CardsView } from '@/components/money-cards';
import { AddTransactionSheet, ManageSheet, transactionsCsv } from '@/components/money-extras';
import { PeopleCard } from '@/components/money-hand';
import { NowCard, NowSheet } from '@/components/money-now';
import {
  BudgetsMini,
  MonthSummary,
  Recent,
  ToCheck,
  UpcomingCard,
  useReview,
  WhereItWent,
} from '@/components/money-overview';
import { PlansView } from '@/components/money-plans';
import { BillSheet, TxSheet } from '@/components/money-sheets';
import { useImportStatement } from '@/components/money-statement';
import { Segmented } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import {
  type ActivityChip,
  MONEY_VIEW_KEY,
  MONEY_VIEWS,
  type MoneyViewKey,
  readMoneyView,
} from '@/lib/money-view';
import { spring } from '@/lib/motion';

export default function MoneyPage() {
  return (
    <div data-module="money">
      <MoneyView />
    </div>
  );
}

const VIEW_LABEL: Record<MoneyViewKey, string> = {
  overview: 'Overview',
  activity: 'Activity',
  plans: 'Plans',
  cards: 'Cards',
  history: 'History',
};
const monthName = (m: string) =>
  new Date(`${m}-01T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const nextMonth = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
};
const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}

interface AddSeed {
  amount?: string;
  merchant?: string;
  categoryId?: string;
  rrule?: string;
}

function MoneyView() {
  const { ready, transactions, categories, accounts, bills, recurring } = useMoney();
  const tz = zone();
  const thisMonth = monthOf(new Date().toISOString(), tz);
  const wide = useWide();
  const [month, setMonth] = useState(thisMonth);
  const [view, setView] = useState<MoneyViewKey>('overview');
  const [chip, setChip] = useState<ActivityChip>('all');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [adding, setAdding] = useState<AddSeed | null>(null);
  const [repeating, setRepeating] = useState<Recurring | 'new' | null>(null);
  const [bill, setBill] = useState<Bill | 'new' | null>(null);
  const [managing, setManaging] = useState(false);
  const [handOpen, setHandOpen] = useState(false);
  const imp = useImportStatement();
  const review = useReview();
  const toCheck = useMemo(() => transactions.filter((t) => !t.reviewed), [transactions]);
  const checkIds = useMemo(() => new Set(toCheck.map((t) => t.id)), [toCheck]);

  useEffect(() => {
    try {
      // a notification may open a view (?view=cards: someone asks to see card details)
      const asked = new URLSearchParams(window.location.search).get('view');
      setView(readMoneyView(asked ?? localStorage.getItem(MONEY_VIEW_KEY)));
    } catch {
      /* storage blocked: Overview */
    }
  }, []);
  const pickView = useCallback((v: MoneyViewKey) => {
    setView(v);
    try {
      localStorage.setItem(MONEY_VIEW_KEY, v);
    } catch {
      /* fine */
    }
  }, []);
  const openSearch = () => {
    pickView('activity');
    setTimeout(() => document.getElementById('money-search')?.focus(), 0);
  };
  const showToCheck = () => {
    setChip('check');
    setQuery('');
    pickView('activity');
  };
  const track = (x: { merchant: string; amountMinor: number; day: number; categoryId?: string | null }) =>
    setAdding({
      amount: String(x.amountMinor / 100),
      merchant: x.merchant,
      categoryId: x.categoryId ?? '',
      rrule: `FREQ=MONTHLY;BYMONTHDAY=${x.day}`,
    });
  const openUpcoming = (u: UpcomingItem) => {
    if (u.kind === 'bill') setBill(bills.find((b) => b.id === u.id) ?? null);
    else if (u.kind === 'repeating') setRepeating(recurring.find((r) => r.id === u.id) ?? null);
    else track({ merchant: u.title, amountMinor: u.amountMinor, day: Number(u.date.slice(8, 10)) });
  };

  // keyboard (spec 0027 §E): / search · n add · g o/a/p views · on Overview j/k move, 1–3 file, x not mine, t transfer
  const chord = useRef(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"]')) return;
      const k = e.key.toLowerCase();
      if (Date.now() - chord.current < 1200) {
        chord.current = 0;
        const to =
          k === 'o'
            ? 'overview'
            : k === 'a'
              ? 'activity'
              : k === 'c'
                ? 'cards'
                : k === 'p'
                  ? 'plans'
                  : k === 'h'
                    ? 'history'
                    : null;
        if (to) {
          e.preventDefault();
          pickView(to);
        }
        return;
      }
      const rows = [...document.querySelectorAll<HTMLElement>('[data-check-id]')];
      const current = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-check-id]');
      const at = current ? rows.indexOf(current) : -1;
      const tx = toCheck.find((t) => t.id === (current ?? rows[0])?.dataset.checkId);
      const focusAt = (i: number) => {
        const el = rows[Math.max(0, Math.min(rows.length - 1, i))];
        el?.focus();
        el?.scrollIntoView({ block: 'nearest' });
      };
      // after an answer the row leaves: keep the place in the list
      const keepPlace = () =>
        setTimeout(() => {
          const next = [...document.querySelectorAll<HTMLElement>('[data-check-id]')];
          next[Math.min(Math.max(at, 0), next.length - 1)]?.focus();
        }, 260);
      let done = true;
      if (k === '/') openSearch();
      else if (k === 'n') setAdding({});
      else if (k === 'g') chord.current = Date.now();
      else if (view === 'overview' && rows.length && k === 'j') focusAt(at + 1);
      else if (view === 'overview' && rows.length && k === 'k') focusAt(at < 0 ? 0 : at - 1);
      else if (view === 'overview' && tx && k >= '1' && k <= '3' && tx.direction === 'debit') {
        const c = review.suggest(tx)[Number(k) - 1];
        if (c) void review.file(tx, c).then(keepPlace);
      } else if (view === 'overview' && tx && k === 'x' && tx.direction === 'debit')
        void review.notMine(tx).then(keepPlace);
      else if (view === 'overview' && tx && k === 't' && tx.direction === 'debit')
        void review.transfer(tx).then(keepPlace);
      else if (view === 'overview' && current && tx && k === 'enter') setEditing(tx);
      else done = false;
      if (done) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const exportCsv = () => {
    const list = transactions.filter((t) => monthOf(t.occurredAt, tz) === month);
    const blob = new Blob([transactionsCsv(list, categories, accounts, tz)], {
      type: 'text/csv;charset=utf-8',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `orvyn-money-${month}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };

  const side = (
    <>
      <UpcomingCard month={month} onOpen={openUpcoming} onAddBill={() => setBill('new')} />
      <WhereItWent month={month} onAll={() => pickView('activity')} />
      <BudgetsMini month={month} onPlans={() => pickView('plans')} />
      <PeopleCard limit={3} />
    </>
  );
  const overview = (
    <>
      {month === thisMonth ? <NowCard onDetails={() => setHandOpen(true)} /> : null}
      <MonthSummary month={month} />
      <WhichAccount />
      <JoinCard />
      <ToCheck items={toCheck} review={review} onOpen={setEditing} onAll={showToCheck} />
      <InsightCards
        month={month}
        onOpenTx={(id) => setEditing(transactions.find((t) => t.id === id) ?? null)}
        onTrack={track}
      />
      {!wide ? side : null}
      <Recent exclude={checkIds} onOpen={setEditing} onAll={() => pickView('activity')} />
    </>
  );

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 flex-col gap-1">
            <div
              className="flex items-center gap-1 text-callout font-medium text-orv-text2"
              role="group"
              aria-label="Month"
            >
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => setMonth(prevMonth(month))}
                className="-ml-1.5 grid size-7 place-items-center rounded-orv-xs hover:bg-orv-fill hover:text-orv-text"
              >
                <ChevronLeft size={15} />
              </button>
              <span className="tabular min-w-28 text-center">{monthName(month)}</span>
              <button
                type="button"
                aria-label="Next month"
                disabled={month >= thisMonth}
                onClick={() => setMonth(nextMonth(month))}
                className="grid size-7 place-items-center rounded-orv-xs hover:bg-orv-fill hover:text-orv-text disabled:opacity-30 disabled:hover:bg-transparent"
              >
                <ChevronRight size={15} />
              </button>
              {month !== thisMonth ? (
                <button
                  type="button"
                  onClick={() => setMonth(thisMonth)}
                  className="ml-1 inline-flex h-6 items-center rounded-orv-sm bg-orv-accent-soft px-2 text-caption font-semibold text-orv-accent-ink"
                >
                  This month
                </button>
              ) : null}
            </div>
            <h1 className="text-title2 md:text-title">Money</h1>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              aria-label="Search payments"
              title="Search (/)"
              onClick={openSearch}
            >
              <Search size={15} aria-hidden />
            </Button>
            <Button variant="primary" size="sm" title="Add (N)" onClick={() => setAdding({})}>
              <Plus size={15} aria-hidden /> Add
            </Button>
            <MoreMenu
              items={[
                { label: 'Import statement', icon: <FileUp size={15} />, run: imp.pick },
                { label: 'Export to a spreadsheet', icon: <Download size={15} />, run: exportCsv },
                {
                  label: 'Manage accounts and categories',
                  icon: <Settings2 size={15} />,
                  run: () => setManaging(true),
                },
              ]}
            />
          </div>
        </div>
        <div className="flex items-center justify-between gap-3">
          <Segmented<MoneyViewKey>
            label="Money view"
            fullOnPhone
            value={view}
            onChange={pickView}
            options={MONEY_VIEWS.map((v) => ({
              value: v,
              label:
                v === 'overview' && toCheck.length && !wide ? `Overview · ${toCheck.length}` : VIEW_LABEL[v],
            }))}
          />
          {wide ? (
            <span className="text-caption text-orv-text3">
              <kbd className="orv-kbd">G</kbd> then <kbd className="orv-kbd">O</kbd>{' '}
              <kbd className="orv-kbd">A</kbd> <kbd className="orv-kbd">P</kbd>{' '}
              <kbd className="orv-kbd">H</kbd> · <kbd className="orv-kbd">N</kbd> add ·{' '}
              <kbd className="orv-kbd">/</kbd> search
            </span>
          ) : null}
        </div>
      </header>

      {!ready ? (
        <div className="flex flex-col gap-4" aria-busy>
          <div className="card h-56 animate-pulse" />
          <div className="card h-40 animate-pulse" />
        </div>
      ) : view === 'overview' ? (
        wide ? (
          <div className="grid grid-cols-[minmax(0,1fr)_360px] items-start gap-6">
            <div className="flex min-w-0 flex-col gap-4">{overview}</div>
            <aside aria-label="Money panel" className="flex flex-col gap-4">
              {side}
            </aside>
          </div>
        ) : (
          <div className="flex flex-col gap-4">{overview}</div>
        )
      ) : view === 'activity' ? (
        <ActivityView
          month={month}
          wide={wide}
          chip={chip}
          setChip={setChip}
          query={query}
          setQuery={setQuery}
          onOpen={setEditing}
        />
      ) : view === 'cards' ? (
        <CardsView />
      ) : view === 'plans' ? (
        <PlansView month={month} onBill={setBill} onRecurring={setRepeating} onTrack={track} />
      ) : (
        <HistoryView />
      )}

      <TxSheet tx={editing} onClose={() => setEditing(null)} />
      <AddTransactionSheet open={!!adding} seed={adding ?? undefined} onClose={() => setAdding(null)} />
      <AddTransactionSheet
        open={!!repeating}
        recurring={repeating === 'new' ? null : repeating}
        seed={{ rrule: 'FREQ=MONTHLY;BYMONTHDAY=1' }}
        onClose={() => setRepeating(null)}
      />
      <BillSheet bill={bill} onClose={() => setBill(null)} />
      <NowSheet open={handOpen} onClose={() => setHandOpen(false)} />
      <ManageSheet open={managing} onClose={() => setManaging(false)} />
      {imp.element}
    </div>
  );
}

/** Import · Export · Manage, behind ⋯. */
function MoreMenu({ items }: { items: { label: string; icon: React.ReactNode; run(): void }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', off);
    window.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', off);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <Button
        variant="secondary"
        size="sm"
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal size={15} aria-hidden />
      </Button>
      <AnimatePresence>
        {open ? (
          <motion.div
            role="menu"
            initial={{ opacity: 0, scale: 0.97, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={spring.snappy}
            className="glass-float absolute right-0 top-10 z-30 flex w-64 flex-col p-1.5"
          >
            {items.map((it) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  it.run();
                }}
                className={cn(
                  'flex h-9 items-center gap-2.5 rounded-orv-sm px-2.5 text-left text-callout transition-colors hover:bg-orv-fill',
                )}
              >
                <span className="text-orv-text2" aria-hidden>
                  {it.icon}
                </span>
                {it.label}
              </button>
            ))}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
