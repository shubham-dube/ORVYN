'use client';

/**
 * Money → Spending's side and Accounts (spec 0034 §12): what changed in six months, budgets, learned rules; accounts,
 * people, and how payments are captured (SMS on the phone, alert mails on the server).
 */
import { formatMoney, type MoneySettingsView } from '@orvyn/contracts';
import { budgetProgress, spendChange, summarise } from '@orvyn/money';
import { Mail, MessageSquareText, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Skeleton, Switch, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { CardHead, catColour, dayIn, Ring, zone } from './money-bits';
import { Learned } from './money-extras';
import { AccountsCard, PeopleCard } from './money-hand';
import { useCounting } from './money-overview';

const fmt = (m: number) => formatMoney(m);

/** Spending's side (spec 0034 §12): what changed in six months, budgets, and what ORVYN learned. */
export function SpendingSide({ month }: { month: string }) {
  return (
    <>
      <SpendChangeCard month={month} />
      <BudgetsCard month={month} />
      <section aria-label="Learned" className="card flex flex-col gap-2 p-4">
        <CardHead title="Learned rules" />
        <Learned />
      </section>
    </>
  );
}

/** Accounts (spec 0034 §12): each account and how it is known, the people, and how payments get here. */
export function AccountsView() {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-4">
        <AccountsCard />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <CaptureCard />
        <PeopleCard />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ what changed (spec 0034 §9)

/** Six months in sentences with figures; charges that come every month are only noted. */
function SpendChangeCard({ month }: { month: string }) {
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
  const top = Math.max(1, ...r.months.map((m) => m.spentMinor));
  return (
    <section aria-label="What changed" className="card flex flex-col gap-3 p-4">
      <CardHead title="What changed, six months" />
      {r.sentences.length ? (
        <>
          <div className="flex h-16 items-end gap-1.5" aria-hidden>
            {r.months.map((m) => (
              <div key={m.month} className="flex flex-1 flex-col items-center gap-1">
                <div
                  className="w-full rounded-t-[4px] bg-orv-accent-fill"
                  style={{ height: `${Math.max(2, (m.spentMinor / top) * 48)}px` }}
                  title={`${m.month}: ${fmt(m.spentMinor)}`}
                />
                <span className="text-[10px] text-orv-text3">
                  {new Date(`${m.month}-01T12:00:00`).toLocaleDateString(undefined, { month: 'short' })}
                </span>
              </div>
            ))}
          </div>
          <ul className="flex flex-col gap-1.5">
            {r.sentences.map((t) => (
              <li key={t} className="text-callout text-orv-text">
                {t}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-callout text-orv-text2">Two months of payments show what changed.</p>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ budgets

function BudgetsCard({ month }: { month: string }) {
  const { budgets, categories, saveBudget, removeBudget } = useMoney();
  const counting = useCounting();
  const tz = zone();
  const s = useMemo(() => summarise(counting, month, tz), [counting, month, tz]);
  const prog = useMemo(() => budgetProgress(budgets, s), [budgets, s]);
  const [categoryId, setCategoryId] = useState('');
  const [amount, setAmount] = useState('');
  const thisMonth = dayIn(new Date(), tz).slice(0, 7);
  const live = budgets.filter((b) => !b.archived);
  return (
    <section aria-label="Set budgets" className="card flex flex-col gap-2 p-4">
      <CardHead title="Budgets" />
      {prog.map((p) => {
        const c = categories.find((x) => x.id === p.categoryId);
        return (
          <div key={p.budgetId} className="flex min-h-10 items-center gap-3">
            <Ring ratio={p.ratio} size={26} label={`${Math.round(p.ratio * 100)} % used`} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 truncate text-body font-medium">
                {c ? (
                  <span aria-hidden className="size-2 rounded-full" style={{ background: catColour(c) }} />
                ) : null}
                {p.categoryId ? (c?.name ?? '—') : 'Everything'}
              </span>
              <span
                className={cn(
                  'tabular block text-caption',
                  p.ratio > 1 ? 'font-semibold text-orv-danger' : 'text-orv-text2',
                )}
              >
                {fmt(p.usedMinor)} of {fmt(p.limitMinor)}
                {p.ratio <= 1
                  ? ` · ${fmt(p.limitMinor - p.usedMinor)} left`
                  : ` · ${fmt(p.usedMinor - p.limitMinor)} over`}
              </span>
            </span>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Remove budget"
              onClick={() => void removeBudget(p.budgetId)}
            >
              <Trash2 size={14} />
            </Button>
          </div>
        );
      })}
      {!prog.length ? (
        <p className="text-callout text-orv-text2">
          One for everything gives you a safe amount a day; add categories to watch.
        </p>
      ) : null}
      <form
        className="mt-1 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const v = Math.round(Number(amount.replace(/[,₹\s]/g, '')) * 100);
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
          className="field-ring h-9 min-w-0 flex-1 rounded-orv-sm px-2 text-callout"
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
          className="field-ring tabular h-9 w-28 rounded-orv-sm px-2 text-callout outline-none"
        />
        <Button size="sm" type="submit">
          Set
        </Button>
      </form>
    </section>
  );
}

// ------------------------------------------------------------------ capture (§A)

/** How payments get here: bank SMS on the phone, and alert mails read on the server (off until turned on). */
export function CaptureCard() {
  const toast = useToast();
  const [s, setS] = useState<MoneySettingsView | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<MoneySettingsView>('/money/settings')
      .then(setS)
      .catch(() => setFailed(true));
  }, []);
  const save = async (next: { mailCapture: boolean; mailExclude: string[] }) => {
    if (!s) return;
    const was = s;
    setS({ ...s, ...next });
    setBusy(true);
    try {
      const saved = await api<MoneySettingsView>('/money/settings', { method: 'PUT', body: next });
      if (saved && typeof saved === 'object' && 'mailboxes' in saved) setS(saved);
      if (next.mailCapture && !was.mailCapture)
        toast({
          title: 'Payments from mail is on',
          body: 'Looking back 3 days now, then every 10 minutes.',
          tone: 'success',
        });
    } catch {
      setS(was);
      toast({ title: 'Couldn’t change that', body: 'Try again in a moment.', tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  const ago = (iso: string) => {
    const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
    return m < 1
      ? 'just now'
      : m < 60
        ? `${m} min ago`
        : m < 60 * 24
          ? `${Math.round(m / 60)} h ago`
          : new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  };
  return (
    <section aria-label="Capture" className="card flex flex-col gap-3 p-4">
      <CardHead title="Capture" />
      <div className="flex items-start gap-3">
        <span className="tile size-9" aria-hidden>
          <MessageSquareText size={16} strokeWidth={1.75} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-body font-medium">Bank SMS and UPI alerts</span>
          <span className="block text-caption text-orv-text2">
            Read on your Android phone by the ORVYN app; switch it in the app.
          </span>
        </span>
      </div>
      <div className="flex items-start gap-3">
        <span className="tile size-9" aria-hidden>
          <Mail size={16} strokeWidth={1.75} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-body font-medium">Payments from mail</span>
          <span className="block text-caption text-orv-text2">
            {failed
              ? 'Couldn’t load this right now.'
              : !s
                ? '\u00a0'
                : !s.mailboxes.length
                  ? 'Connect a mailbox first; ORVYN reads only bank and payment-app alerts, and never keeps the mail.'
                  : s.mailCapture
                    ? s.mailLastRunAt
                      ? `Read ${ago(s.mailLastRunAt)} · ${s.mailLastFound ?? 0} found last time`
                      : 'On · the first read starts in a moment'
                    : 'Card spends, NEFT/IMPS, salary and refunds from your banks’ alert mails, asked about like SMS.'}
          </span>
        </span>
        {!s && !failed ? (
          <Skeleton className="h-[26px] w-11 rounded-full" />
        ) : s && s.mailboxes.length ? (
          <Switch
            checked={s.mailCapture}
            disabled={busy}
            label="Payments from mail"
            onChange={(v) => void save({ mailCapture: v, mailExclude: s.mailExclude })}
          />
        ) : s ? (
          <Link
            href="/settings#connections"
            className="shrink-0 text-callout font-semibold text-orv-accent-ink hover:underline"
          >
            Connect
          </Link>
        ) : null}
      </div>
      {s?.mailCapture && s.mailboxes.length ? (
        <ul className="ml-12 flex flex-col gap-1 border-l border-orv-line pl-3" aria-label="Mailboxes read">
          {s.mailboxes.map((m) => {
            const on = !s.mailExclude.includes(m.id);
            return (
              <li key={m.id} className="flex min-h-9 items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-callout">{m.label}</span>
                <Badge>
                  {m.provider === 'google' ? 'Gmail' : m.provider === 'mail' ? 'IMAP' : m.provider}
                </Badge>
                <Switch
                  checked={on}
                  disabled={busy}
                  label={`Read ${m.label}`}
                  onChange={(v) =>
                    void save({
                      mailCapture: true,
                      mailExclude: v ? s.mailExclude.filter((x) => x !== m.id) : [...s.mailExclude, m.id],
                    })
                  }
                />
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
