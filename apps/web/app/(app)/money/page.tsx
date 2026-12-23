'use client';

/**
 * Money (spec 0034 §12; the Money redesign): Now · Spending · Accounts · Cards · History under one header with Check
 * balances, Import and Add. Keyboard: `/` search, `n` add, `g` then `w` / `s` / `a` / `c` / `h` views. A link may
 * open a view and what's in it: `?view=accounts&account=<id>`, `?view=history&day=<YYYY-MM-DD>`.
 */
import { type Transaction } from '@orvyn/contracts';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { CardsPage } from '@/components/money-cards-page';
import { AddTransactionSheet } from '@/components/money-extras';
import { HistoryPage } from '@/components/money-history-page';
import { MoneyHeader } from '@/components/money-kit';
import { NowPage } from '@/components/money-now-page';
import { TxSheet } from '@/components/money-sheets';
import { AccountsPage } from '@/components/money-accounts-page';
import { SpendingPage } from '@/components/money-spending-page';
import { useMoney } from '@/lib/money';
import { MONEY_VIEW_KEY, MONEY_VIEWS, type MoneyViewKey, readMoneyView } from '@/lib/money-view';

export default function MoneyPage() {
  return (
    <div data-module="money">
      <Suspense>
        <MoneyView />
      </Suspense>
    </div>
  );
}

const VIEW_LABEL: Record<MoneyViewKey, string> = {
  now: 'Now',
  spending: 'Spending',
  accounts: 'Accounts',
  cards: 'Cards',
  history: 'History',
};
const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

function MoneyView() {
  const { ready } = useMoney();
  const params = useSearchParams();
  const asked = params.get('view');
  const askedAccount = params.get('account');
  const [view, setView] = useState<MoneyViewKey>('now');
  const [search, setSearch] = useState(0);
  const [account, setAccount] = useState<string | null>(null);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    try {
      // a link or a notification may open a view (?view=cards: someone asks to see card details)
      if (askedAccount) setAccount(askedAccount);
      setView(readMoneyView(asked ?? localStorage.getItem(MONEY_VIEW_KEY)));
    } catch {
      /* storage blocked: Now */
    }
  }, [asked, askedAccount]);
  const pickView = useCallback((v: MoneyViewKey) => {
    setView(v);
    try {
      localStorage.setItem(MONEY_VIEW_KEY, v);
      const u = new URL(window.location.href);
      if (u.searchParams.has('view')) {
        u.search = '';
        window.history.replaceState(null, '', u.toString());
      }
    } catch {
      /* fine */
    }
  }, []);
  const openSearch = () => {
    pickView('spending');
    setSearch((n) => n + 1);
  };
  // keyboard: / search · n add · g then w/s/a/c/h views
  const chord = useRef(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"]')) return;
      const k = e.key.toLowerCase();
      if (Date.now() - chord.current < 1200) {
        chord.current = 0;
        const to = ({ w: 'now', s: 'spending', a: 'accounts', c: 'cards', h: 'history' } as const)[
          k as 'w' | 's' | 'a' | 'c' | 'h'
        ];
        if (to) {
          e.preventDefault();
          pickView(to);
        }
        return;
      }
      let done = true;
      if (k === '/') openSearch();
      else if (k === 'n') setAdding(true);
      else if (k === 'g') chord.current = Date.now();
      else done = false;
      if (done) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="flex flex-col">
      <MoneyHeader
        view={view}
        views={MONEY_VIEWS.map((v) => ({ value: v, label: VIEW_LABEL[v] }))}
        onView={pickView}
        onAdd={() => setAdding(true)}
      />
      {!ready ? (
        <div className="flex flex-col gap-4" aria-busy>
          <div className="h-56 animate-pulse rounded-[20px] border border-orv-line bg-orv-surface" />
          <div className="h-40 animate-pulse rounded-[20px] border border-orv-line bg-orv-surface" />
        </div>
      ) : view === 'now' ? (
        <NowPage />
      ) : view === 'spending' ? (
        <SpendingPage onOpen={setEditing} search={search} />
      ) : view === 'accounts' ? (
        <AccountsPage key={account ?? ''} initialId={account} />
      ) : view === 'cards' ? (
        <CardsPage />
      ) : (
        <HistoryPage />
      )}

      <TxSheet tx={editing} onClose={() => setEditing(null)} />
      <AddTransactionSheet open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}
