'use client';

/**
 * Money → Plans (spec 0027 §E): budgets, bills and repeating payments on one list, subscriptions found, accounts,
 * people, what ORVYN learned, and how payments are captured (SMS on the phone, alert mails on the server).
 */
import { type Bill, formatMoney, type MoneySettingsView, type Recurring } from '@orvyn/contracts';
import { budgetProgress, merchantKey, steadyCharges, subscriptions, summarise } from '@orvyn/money';
import { nextDates } from '@orvyn/today-plan';
import { Mail, MessageSquareText, Plus, Receipt, Repeat, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Skeleton, Switch, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { dueWords } from '@/lib/money-view';
import { CardHead, catColour, dayIn, Ring, zone } from './money-bits';
import { Learned } from './money-extras';
import { AccountsCard, PeopleCard } from './money-hand';
import { useCounting } from './money-overview';

const fmt = (m: number) => formatMoney(m);

export function PlansView({
  month,
  onBill,
  onRecurring,
  onTrack,
}: {
  month: string;
  onBill(b: Bill | 'new'): void;
  onRecurring(r: Recurring | 'new'): void;
  onTrack(seed: { merchant: string; amountMinor: number; day: number }): void;
}) {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-4">
        <Schedule onBill={onBill} onRecurring={onRecurring} />
        <BudgetsCard month={month} />
        <SubscriptionsFound onTrack={onTrack} />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <CaptureCard />
        <AccountsCard />
        <PeopleCard />
        <section aria-label="Learned" className="card flex flex-col gap-2 p-4">
          <CardHead title="Learned rules" />
          <Learned />
        </section>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ bills and repeating payments

/** Bills still due and repeating payments, one list by next date; paid and paused ones after. */
function Schedule({
  onBill,
  onRecurring,
}: {
  onBill(b: Bill | 'new'): void;
  onRecurring(r: Recurring | 'new'): void;
}) {
  const { bills, recurring, accounts } = useMoney();
  const today = dayIn(new Date(), zone());
  const rows = useMemo(() => {
    const out: {
      key: string;
      date: string | null;
      title: string;
      amountMinor: number;
      kind: 'bill' | 'repeating';
      sub: string;
      overdue: boolean;
      open(): void;
      done: boolean;
    }[] = [];
    for (const b of bills) {
      if (b.status === 'dismissed') continue;
      const a = accounts.find((x) => x.id === b.accountId);
      out.push({
        key: `b-${b.id}`,
        date: b.dueDate,
        title: b.title,
        amountMinor: b.amountMinor,
        kind: 'bill',
        sub: [
          b.status === 'paid' ? 'Paid' : dueWords(b.dueDate, today),
          a ? `${a.name}${a.last4 ? ` ··${a.last4}` : ''}` : null,
          b.source === 'email' ? 'from mail' : null,
        ]
          .filter(Boolean)
          .join(' · '),
        overdue: b.status === 'due' && b.dueDate < today,
        open: () => onBill(b),
        done: b.status === 'paid',
      });
    }
    for (const r of recurring) {
      let next: string | null = null;
      try {
        next = r.paused
          ? null
          : (nextDates(
              r.rrule,
              r.startDate,
              1,
              r.timeZone,
              r.lastRunOn && r.lastRunOn >= today ? r.lastRunOn : today,
            )[0] ?? null);
      } catch {
        next = null;
      }
      out.push({
        key: `r-${r.id}`,
        date: next,
        title: r.title,
        amountMinor: r.amountMinor,
        kind: 'repeating',
        sub: [
          r.paused ? 'Paused' : next ? dueWords(next, today) : 'Ended',
          r.mode === 'remind' ? 'reminder' : 'added for you',
          r.direction === 'credit' ? 'comes in' : null,
        ]
          .filter(Boolean)
          .join(' · '),
        overdue: false,
        open: () => onRecurring(r),
        done: r.paused || !next,
      });
    }
    return out.sort(
      (a, b) => Number(a.done) - Number(b.done) || (a.date ?? '9999').localeCompare(b.date ?? '9999'),
    );
  }, [bills, recurring, accounts, today, onBill, onRecurring]);
  return (
    <section aria-label="Bills and repeating" className="card flex flex-col gap-1 p-4">
      <CardHead title="Bills and repeating">
        <Button size="sm" variant="ghost" onClick={() => onBill('new')}>
          <Plus size={14} /> Bill
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onRecurring('new')}>
          <Plus size={14} /> Repeating
        </Button>
      </CardHead>
      {rows.length ? (
        <ul className="flex flex-col">
          {rows.map((r) => (
            <li key={r.key}>
              <button
                type="button"
                onClick={r.open}
                className={cn(
                  'flex min-h-12 w-full items-center gap-3 rounded-orv-sm px-1 py-1.5 text-left transition-colors hover:bg-orv-fill',
                  r.done && 'opacity-60',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'grid size-9 shrink-0 place-items-center rounded-orv-sm',
                    r.overdue ? 'bg-orv-warning-soft text-orv-warning' : 'bg-orv-fill text-orv-text2',
                  )}
                >
                  {r.kind === 'bill' ? (
                    <Receipt size={16} strokeWidth={1.75} />
                  ) : (
                    <Repeat size={16} strokeWidth={1.75} />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-medium">{r.title}</span>
                  <span
                    className={cn(
                      'block truncate text-caption',
                      r.overdue ? 'font-semibold text-orv-warning' : 'text-orv-text2',
                    )}
                  >
                    {r.sub}
                  </span>
                </span>
                {r.date && !r.done ? (
                  <span className="tabular hidden text-caption text-orv-text3 sm:inline">
                    {new Date(`${r.date}T12:00:00`).toLocaleDateString(undefined, {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </span>
                ) : null}
                <span className="tabular w-24 text-right text-body font-semibold">{fmt(r.amountMinor)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-callout text-orv-text2">
          Add rent, a card bill or a subscription once and it shows up before it’s due. Card statements from
          mail appear here by themselves.
        </p>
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

// ------------------------------------------------------------------ subscriptions found

const IGNORED = 'orvyn.money.ignoredSubs';

function SubscriptionsFound({
  onTrack,
}: {
  onTrack(seed: { merchant: string; amountMinor: number; day: number }): void;
}) {
  const { recurring, transactions } = useMoney();
  const counting = useCounting();
  const [ignored, setIgnored] = useState<string[]>([]);
  useEffect(() => {
    try {
      setIgnored(JSON.parse(localStorage.getItem(IGNORED) ?? '[]') as string[]);
    } catch {
      /* none */
    }
  }, []);
  const tz = zone();
  const month = dayIn(new Date(), tz).slice(0, 7);
  const found = useMemo(() => {
    const tracked = new Set(
      recurring
        .flatMap((r) => [r.title, r.merchant])
        .filter(Boolean)
        .map(merchantKey),
    );
    const seen = new Set<string>();
    const out: { merchant: string; amountMinor: number; months: number }[] = [];
    for (const s of [
      ...subscriptions(counting, month, tz),
      ...steadyCharges(counting, month, tz).map((x) => ({
        merchant: x.merchant,
        amountMinor: x.latestMinor,
        months: x.months,
      })),
    ]) {
      const k = merchantKey(s.merchant);
      if (!k || seen.has(k) || tracked.has(k)) continue;
      seen.add(k);
      out.push(s);
    }
    return out;
  }, [counting, recurring, month, tz]);
  const shown = found.filter((f) => !ignored.includes(merchantKey(f.merchant)));
  if (!shown.length) return null;
  const ignore = (m: string) => {
    const next = [...ignored, merchantKey(m)];
    setIgnored(next);
    try {
      localStorage.setItem(IGNORED, JSON.stringify(next));
    } catch {
      /* fine */
    }
  };
  return (
    <section aria-label="Subscriptions found" className="card flex flex-col gap-1 p-4">
      <CardHead title="Subscriptions found" count={shown.length} />
      <p className="pb-1 text-caption text-orv-text2">
        Charged most months. Track one to see it coming in Upcoming.
      </p>
      {shown.map((s) => (
        <div key={s.merchant} className="flex min-h-11 items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body font-medium">{s.merchant}</span>
            <span className="tabular block text-caption text-orv-text2">
              {fmt(s.amountMinor)} a month · {s.months} of the last 4 months
            </span>
          </span>
          <Button size="sm" variant="ghost" onClick={() => ignore(s.merchant)}>
            Ignore
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              const last = transactions.filter((t) => merchantKey(t.merchant) === merchantKey(s.merchant))[0];
              onTrack({
                merchant: s.merchant,
                amountMinor: s.amountMinor,
                day: last ? new Date(last.occurredAt).getDate() : 1,
              });
            }}
          >
            Track
          </Button>
        </div>
      ))}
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
