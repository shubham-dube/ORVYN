'use client';

/**
 * What's in my hand and who owes whom (spec 0014): the money that is really yours right now — accounts minus card
 * and loan dues, minus what you owe, plus what will surely come back — and every open debt with a person.
 */
import { type Account, formatMoney, type Iou } from '@orvyn/contracts';
import { BANK_NAMES, hand, institutionOf, peopleBalances } from '@orvyn/money';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  CreditCard,
  HandCoins,
  Landmark,
  Plus,
  Smartphone,
  Wallet,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Label, Segmented, Sheet, Switch, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { useTodayMaybe } from '@/lib/today';

const OWED = ['card', 'loan'];
const toMinor = (s: string) => {
  const n = Number(s.replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};
const rupees = (m: number) => (m % 100 === 0 ? String(m / 100) : (m / 100).toFixed(2));
export const accountIcon = (kind: string) =>
  kind === 'card'
    ? CreditCard
    : kind === 'cash'
      ? Banknote
      : kind === 'wallet'
        ? Wallet
        : kind === 'upi'
          ? Smartphone
          : kind === 'loan'
            ? HandCoins
            : Landmark;

/** What's in my hand right now (accounts minus dues and debts, plus what will surely come back). */
export function useHand() {
  const { accounts, transactions, ious } = useMoney();
  return useMemo(() => {
    const h = hand(
      accounts.map((a) => ({ ...a, balanceMinor: a.balanceMinor ?? null, balanceAt: a.balanceAt ?? null })),
      transactions,
      ious,
    );
    const known = h.accounts.some((a) => a.nowMinor !== null) || ious.some((d) => !d.settledAt);
    return { ...h, known };
  }, [accounts, transactions, ious]);
}

/** The hand on a tap (spec 0027 §E: Overview's In hand tile): the number and what it's made of. */
export function HandSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const h = useHand();
  const [balances, setBalances] = useState(false);
  const neg = h.inHandMinor < 0;
  return (
    <>
      <Sheet
        open={open && !balances}
        onClose={onClose}
        title="In your hand"
        subtitle="Yours after every due: accounts, minus card and loan dues and what you owe, plus what will surely come back."
        footer={
          <Button variant="secondary" onClick={() => setBalances(true)}>
            <Wallet size={14} /> {h.known ? 'Balances' : 'Set up balances'}
          </Button>
        }
      >
        {h.known ? (
          <div className="flex flex-col gap-3">
            <p className={cn('tabular text-display', neg && 'text-orv-danger')}>
              {neg ? '−' : ''}
              {formatMoney(Math.abs(h.inHandMinor))}
            </p>
            <div className="flex flex-col gap-1.5 text-callout">
              <Line label="In your accounts" minor={h.cashMinor} tone="text-orv-success" />
              {h.duesMinor ? (
                <Line label="Card & loan dues" minor={-h.duesMinor} tone="text-orv-danger" />
              ) : null}
              {h.iOweMinor ? (
                <Line label="You owe people" minor={-h.iOweMinor} tone="text-orv-danger" />
              ) : null}
              {h.owedToMeSureMinor ? (
                <Line label="Surely coming back" minor={h.owedToMeSureMinor} tone="text-orv-success" />
              ) : null}
              {h.owedToMeMaybeMinor ? (
                <Line label="Maybe coming back (not counted)" minor={h.owedToMeMaybeMinor} muted />
              ) : null}
              {h.cardAvailableMinor ? (
                <Line label="Card limit left (not yours)" minor={h.cardAvailableMinor} muted />
              ) : null}
              {h.unknown.length ? (
                <p className="text-caption text-orv-text3">No balance yet: {h.unknown.join(', ')}</p>
              ) : null}
            </div>
          </div>
        ) : (
          <p className="text-callout text-orv-text2">
            Tell ORVYN your balances and card dues once; payments keep them current.
          </p>
        )}
      </Sheet>
      <BalancesSheet open={balances} onClose={() => setBalances(false)} accountsNow={h.accounts} />
    </>
  );
}

/** Plans → Accounts and balances: every account with what is in it (or owed on it) now. */
export function AccountsCard() {
  const h = useHand();
  const [balances, setBalances] = useState(false);
  const live = h.accounts;
  return (
    <section aria-label="Accounts and balances" className="card flex flex-col gap-2 p-4">
      <div className="flex min-h-8 items-center gap-2">
        <h2 className="text-label uppercase text-orv-text2">Accounts and balances</h2>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => setBalances(true)}>
          {live.length ? 'Update' : 'Set up'}
        </Button>
      </div>
      {h.known ? (
        <div className="flex items-baseline justify-between gap-2 border-b border-orv-line pb-2">
          <span className="text-callout text-orv-text2">In your hand</span>
          <span className={cn('tabular text-heading', h.inHandMinor < 0 && 'text-orv-danger')}>
            {h.inHandMinor < 0 ? '−' : ''}
            {formatMoney(Math.abs(h.inHandMinor))}
          </span>
        </div>
      ) : null}
      {live.length ? (
        <ul className="flex flex-col">
          {live.map((a) => {
            const Icon = accountIcon(a.kind);
            return (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => setBalances(true)}
                  className="flex min-h-10 w-full items-center gap-3 rounded-orv-sm px-1 py-1.5 text-left transition-colors hover:bg-orv-fill"
                >
                  <Icon size={16} strokeWidth={1.75} className="shrink-0 text-orv-text2" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-body">{a.name}</span>
                  {a.availableMinor !== null ? (
                    <span className="tabular text-caption text-orv-text3">
                      {formatMoney(a.availableMinor)} left
                    </span>
                  ) : null}
                  <span
                    className={cn(
                      'tabular text-body font-semibold',
                      a.nowMinor === null ? 'text-orv-text3' : a.owed && 'text-orv-danger',
                    )}
                  >
                    {a.nowMinor === null ? '—' : `${a.owed ? '−' : ''}${formatMoney(a.nowMinor)}`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-callout text-orv-text2">
          Add your bank accounts, cards and cash once; payments keep them current.
        </p>
      )}
      <BalancesSheet open={balances} onClose={() => setBalances(false)} accountsNow={h.accounts} />
    </section>
  );
}

function Line({
  label,
  minor,
  tone,
  muted,
}: {
  label: string;
  minor: number;
  tone?: string;
  muted?: boolean;
}) {
  return (
    <div className={cn('flex justify-between', muted && 'text-orv-text3')}>
      <span>{label}</span>
      <span className={cn('tabular-nums font-medium', tone)}>
        {minor < 0 ? '−' : ''}
        {formatMoney(Math.abs(minor))}
      </span>
    </div>
  );
}

function BalancesSheet({
  open,
  onClose,
  accountsNow,
}: {
  open: boolean;
  onClose(): void;
  accountsNow: ReturnType<typeof hand>['accounts'];
}) {
  const { accounts } = useMoney();
  const [editing, setEditing] = useState<Account | 'new' | null>(null);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Balances"
      subtitle="Check them against your bank app now and then; payments move them in between."
      footer={
        <Button variant="primary" onClick={() => setEditing('new')}>
          <Plus size={14} /> Add an account
        </Button>
      }
    >
      {editing ? (
        <AccountForm
          account={editing === 'new' ? null : editing}
          nowMinor={
            editing === 'new' ? null : (accountsNow.find((a) => a.id === editing.id)?.nowMinor ?? null)
          }
          onDone={() => setEditing(null)}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {!accountsNow.length ? (
            <p className="text-small text-orv-text2">Add your bank accounts, cards, cash and loans.</p>
          ) : null}
          {[false, true].map((owed) =>
            accountsNow.some((a) => a.owed === owed) ? (
              <div key={String(owed)} className="flex flex-col gap-1">
                <Label>{owed ? 'What you owe on' : 'What you have'}</Label>
                {accountsNow
                  .filter((a) => a.owed === owed)
                  .map((a) => {
                    const Icon = accountIcon(a.kind);
                    return (
                      <button
                        key={a.id}
                        className="flex items-center gap-3 rounded-orv-md px-2 py-2 text-left hover:bg-orv-fill"
                        onClick={() => setEditing(accounts.find((x) => x.id === a.id) ?? null)}
                      >
                        <Icon size={16} className="text-orv-text2" aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-medium">{a.name}</span>
                          <span className="block text-[12px] text-orv-text2">
                            {a.nowMinor === null
                              ? 'Tap to set'
                              : [
                                  a.movedMinor
                                    ? `${a.movedMinor > 0 ? '+' : '−'}${formatMoney(Math.abs(a.movedMinor))} since you set it`
                                    : null,
                                  a.availableMinor !== null ? `${formatMoney(a.availableMinor)} left` : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ') || 'Up to date'}
                          </span>
                        </span>
                        <span
                          className={cn(
                            'font-semibold tabular-nums',
                            a.nowMinor === null ? 'text-orv-text3' : owed && 'text-orv-danger',
                          )}
                        >
                          {a.nowMinor === null ? '—' : formatMoney(a.nowMinor)}
                        </span>
                      </button>
                    );
                  })}
              </div>
            ) : null,
          )}
        </div>
      )}
    </Sheet>
  );
}

const KINDS = [
  { value: 'bank', label: 'Bank' },
  { value: 'card', label: 'Credit card' },
  { value: 'cash', label: 'Cash' },
  { value: 'wallet', label: 'Wallet' },
  { value: 'upi', label: 'UPI' },
  { value: 'loan', label: 'Loan' },
] as const;

function AccountForm({
  account,
  nowMinor,
  onDone,
}: {
  account: Account | null;
  nowMinor: number | null;
  onDone(): void;
}) {
  const { saveAccount } = useMoney();
  const [name, setName] = useState(account?.name ?? '');
  const [kind, setKind] = useState<string>(account?.kind ?? 'bank');
  const [bal, setBal] = useState(nowMinor === null ? '' : rupees(nowMinor));
  const [limit, setLimit] = useState(account?.creditLimitMinor ? rupees(account.creditLimitMinor) : '');
  // spec 0034 §2: the bank and digits are how messages find this account
  const [bank, setBank] = useState<string>(account?.institution ?? institutionOf(account?.name) ?? '');
  const [bankTouched, setBankTouched] = useState(!!account?.institution);
  const [last4, setLast4] = useState(account?.last4 ?? '');
  const [identities, setIdentities] = useState(account?.identities ?? []);
  const owed = OWED.includes(kind);
  const banked = kind === 'bank' || kind === 'card' || kind === 'loan';
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        const b = bal.trim() === '0' ? 0 : toMinor(bal);
        const changed = b !== null && b !== nowMinor;
        await saveAccount(account?.id ?? null, {
          name: name.trim(),
          kind: kind as Account['kind'],
          institution: banked ? bank || null : null,
          last4: banked && /^\d{3,6}$/.test(last4) ? last4 : null,
          identities,
          ...(changed ? { balanceMinor: b, balanceAt: new Date().toISOString() } : {}),
          creditLimitMinor: kind === 'card' ? toMinor(limit) : null,
        });
        onDone();
      }}
    >
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Kind of account">
        {KINDS.map((k) => {
          const Icon = accountIcon(k.value);
          return (
            <button
              key={k.value}
              type="button"
              role="radio"
              aria-checked={kind === k.value}
              onClick={() => setKind(k.value)}
              className={cn(
                'flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px]',
                kind === k.value
                  ? 'border-orv-accent bg-orv-tile font-semibold text-orv-accent'
                  : 'border-orv-line',
              )}
            >
              <Icon size={13} aria-hidden /> {k.label}
            </button>
          );
        })}
      </div>
      <Field label="Name">
        {(id) => (
          <Input
            id={id}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (!bankTouched) setBank(institutionOf(e.target.value) ?? '');
            }}
            placeholder={owed ? 'ICICI Amazon card' : 'HDFC savings'}
            autoFocus
          />
        )}
      </Field>
      {banked ? (
        <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-3">
          <Field label="Bank">
            {(id) => (
              <select
                id={id}
                value={bank}
                onChange={(e) => {
                  setBank(e.target.value);
                  setBankTouched(true);
                }}
                className="h-10 w-full rounded-orv-md border border-orv-line-strong bg-orv-surface px-3 text-[14px]"
              >
                <option value="">Not a bank in the list</option>
                {BANK_NAMES.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Last digits">
            {(id) => (
              <Input
                id={id}
                inputMode="numeric"
                maxLength={6}
                value={last4}
                onChange={(e) => setLast4(e.target.value.replace(/\D/g, ''))}
                placeholder="4417"
              />
            )}
          </Field>
        </div>
      ) : null}
      {identities.length ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] text-orv-text2">Messages also name it</span>
          <div className="flex flex-wrap gap-1.5">
            {identities.map((i) => (
              <span
                key={`${i.t}:${i.v}`}
                className="flex h-8 items-center gap-1.5 rounded-full border border-orv-line bg-orv-raised pl-3 pr-1 text-[13px]"
              >
                {i.t === 'digits' ? `··${i.v}` : i.v}
                <span className="text-orv-text3">
                  {i.by === 'learned' ? 'learned' : i.by === 'answer' ? 'you said' : ''}
                </span>
                <button
                  type="button"
                  aria-label={`Forget ${i.v}`}
                  onClick={() => setIdentities((l) => l.filter((x) => x !== i))}
                  className="flex size-6 items-center justify-center rounded-full hover:bg-orv-fill"
                >
                  <X size={13} aria-hidden />
                </button>
              </span>
            ))}
          </div>
        </div>
      ) : null}
      <Field
        label={owed ? 'Owed on it right now (₹)' : 'In it right now (₹)'}
        hint="From now on, payments on this account move it."
      >
        {(id) => <Input id={id} inputMode="decimal" value={bal} onChange={(e) => setBal(e.target.value)} />}
      </Field>
      {kind === 'card' ? (
        <Field label="Credit limit (₹, optional)">
          {(id) => (
            <Input id={id} inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
          )}
        </Field>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Back
        </Button>
        <Button type="submit" variant="primary">
          Save account
        </Button>
      </div>
    </form>
  );
}

/** Who owes whom: net per person, biggest first; tap a person to record a payment or settle. */
export function PeopleCard({ limit = 6 }: { limit?: number }) {
  const { ious } = useMoney();
  const people = useMemo(() => peopleBalances(ious), [ious]);
  const [adding, setAdding] = useState(false);
  const [person, setPerson] = useState<string | null>(null);
  const toMe = people.filter((p) => p.netMinor > 0).reduce((a, p) => a + p.netMinor, 0);
  const iOwe = people.filter((p) => p.netMinor < 0).reduce((a, p) => a - p.netMinor, 0);
  return (
    <section className="card flex flex-col gap-1 p-4" aria-label="Who owes whom">
      <div className="flex min-h-8 items-center gap-2">
        <h2 className="text-label uppercase text-orv-text2">People</h2>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" aria-label="Add who owes whom" onClick={() => setAdding(true)}>
          <Plus size={14} />
        </Button>
      </div>
      {people.length ? (
        <>
          <p className="tabular pb-1 text-caption text-orv-text2">
            {toMe ? <span className="text-orv-success">{formatMoney(toMe)} coming to you</span> : null}
            {toMe && iOwe ? ' · ' : null}
            {iOwe ? <span>you owe {formatMoney(iOwe)}</span> : null}
          </p>
          {people.slice(0, limit).map((p) => (
            <button
              key={p.person}
              type="button"
              className="flex min-h-10 items-center gap-3 rounded-orv-sm px-1 py-1 text-left transition-colors hover:bg-orv-fill"
              onClick={() => setPerson(p.person)}
            >
              <span
                className={cn(
                  'grid size-7 shrink-0 place-items-center rounded-full text-caption font-semibold',
                  p.netMinor >= 0 ? 'bg-orv-success-soft text-orv-success' : 'bg-orv-fill text-orv-text2',
                )}
                aria-hidden
              >
                {p.person.slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1 truncate text-body">
                {p.netMinor >= 0 ? (
                  <>
                    {p.person} <span className="text-orv-text2">owes you</span>
                  </>
                ) : (
                  <>
                    <span className="text-orv-text2">You owe</span> {p.person}
                  </>
                )}
                {p.nextDue ? (
                  <span className="text-caption text-orv-text3">
                    {' '}
                    · by{' '}
                    {new Date(`${p.nextDue}T12:00:00`).toLocaleDateString(undefined, {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </span>
                ) : null}
              </span>
              <span className={cn('tabular text-body font-semibold', p.netMinor >= 0 && 'text-orv-success')}>
                {formatMoney(Math.abs(p.netMinor))}
              </span>
            </button>
          ))}
          {people.length > limit ? (
            <p className="px-1 text-caption text-orv-text3">and {people.length - limit} more</p>
          ) : null}
        </>
      ) : (
        <p className="text-callout text-orv-text2">
          Lent someone cash, or holding money for someone? Note it here — it counts in what’s in your hand.
        </p>
      )}
      <DebtSheet open={adding} onClose={() => setAdding(false)} />
      <PersonSheet person={person} onClose={() => setPerson(null)} />
    </section>
  );
}

export function DebtSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const { saveIou, addTransaction, accounts } = useMoney();
  const today = useTodayMaybe();
  const toast = useToast();
  const [dir, setDir] = useState<'owed_to_me' | 'i_owe'>('owed_to_me');
  const [amount, setAmount] = useState('');
  const [who, setWho] = useState('');
  const [note, setNote] = useState('');
  const [due, setDue] = useState('');
  const [sure, setSure] = useState(true);
  const [accountId, setAccountId] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const reset = () => {
    setAmount('');
    setWho('');
    setNote('');
    setDue('');
    setSure(true);
    setAccountId('');
    setProblem(null);
  };
  const save = async () => {
    const minor = toMinor(amount);
    if (!minor) return setProblem('Enter an amount above zero.');
    if (!who.trim()) return setProblem('Who is it with?');
    const owedToMe = dir === 'owed_to_me';
    let taskId: string | null = null;
    if (due && today) {
      taskId = await today.addTask({
        title: owedToMe
          ? `Get ${formatMoney(minor)} back from ${who.trim()}`
          : `Pay ${who.trim()} back ${formatMoney(minor)}`,
        dueDate: due,
        tags: ['money'],
      });
    }
    const id = await saveIou(null, {
      person: who.trim(),
      direction: dir,
      amountMinor: minor,
      note,
      dueDate: due || null,
      sure: owedToMe ? sure : true,
      taskId,
      startedAt: new Date().toISOString(),
    });
    if (accountId) {
      await addTransaction({
        amountMinor: minor,
        direction: owedToMe ? 'debit' : 'credit',
        title: owedToMe ? `Lent to ${who.trim()}` : `Borrowed from ${who.trim()}`,
        merchant: who.trim(),
        accountId,
        counted: false,
        iouId: id,
        occurredAt: new Date().toISOString(),
        reviewed: true,
      });
    }
    toast({
      title: owedToMe
        ? `${who.trim()} owes you ${formatMoney(minor)}`
        : `You owe ${who.trim()} ${formatMoney(minor)}`,
      body: taskId ? 'A reminder is in Today' : undefined,
      tone: 'success',
    });
    reset();
    onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Who owes whom"
      footer={
        <Button variant="primary" onClick={() => void save()}>
          Save
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <Segmented<'owed_to_me' | 'i_owe'>
          label="Direction"
          value={dir}
          onChange={setDir}
          options={[
            { value: 'owed_to_me', label: 'They owe me' },
            { value: 'i_owe', label: 'I owe them' },
          ]}
        />
        <div className="flex items-baseline justify-center gap-1">
          <span className="text-[28px] text-orv-text2">₹</span>
          <input
            aria-label="Amount"
            inputMode="decimal"
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0"
            className={cn(
              'w-48 bg-transparent text-center text-[44px] font-semibold tabular-nums outline-none',
              dir === 'owed_to_me' ? 'text-orv-success' : 'text-orv-danger',
            )}
          />
        </div>
        <Field label="Who">
          {(id) => <Input id={id} value={who} onChange={(e) => setWho(e.target.value)} placeholder="Rahul" />}
        </Field>
        <Field label="For what">
          {(id) => (
            <Input
              id={id}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Cash for his rent"
            />
          )}
        </Field>
        <Field
          label={dir === 'owed_to_me' ? 'Back by' : 'Pay back by'}
          hint="A reminder lands in Today on that day."
        >
          {(id) => <Input id={id} type="date" value={due} onChange={(e) => setDue(e.target.value)} />}
        </Field>
        {dir === 'owed_to_me' ? (
          <div className="flex items-center justify-between gap-3">
            <span className="text-[14px]">
              Sure to come back
              <span className="block text-[12px] text-orv-text2">Only sure money counts in your hand</span>
            </span>
            <Switch checked={sure} onChange={setSure} label="Sure to come back" />
          </div>
        ) : null}
        {accounts.length ? (
          <Field label={dir === 'owed_to_me' ? 'Money left from' : 'Money came into'}>
            {(id) => (
              <select
                id={id}
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="glass-pane h-10 rounded-orv-md px-3 text-[14px]"
              >
                <option value="">It didn’t move now</option>
                {accounts
                  .filter((a) => !a.archived)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            )}
          </Field>
        ) : null}
        {problem ? (
          <p role="alert" className="text-small text-orv-danger">
            {problem}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}

function PersonSheet({ person, onClose }: { person: string | null; onClose(): void }) {
  const { ious, saveIou, removeIou } = useMoney();
  const today = useTodayMaybe();
  const [paying, setPaying] = useState<{ id: string; amount: string } | null>(null);
  const mine = ious.filter((d) => person && d.person.trim().toLowerCase() === person.toLowerCase());
  const open = mine.filter((d) => !d.settledAt);
  const done = mine.filter((d) => d.settledAt);
  const left = (d: Iou) => Math.max(0, d.amountMinor - d.paidMinor);
  const settle = async (d: Iou, paid: number) => {
    const total = Math.min(d.amountMinor, d.paidMinor + paid);
    await saveIou(d.id, {
      paidMinor: total,
      ...(total >= d.amountMinor ? { settledAt: new Date().toISOString() } : {}),
    });
    if (total >= d.amountMinor && d.taskId && today)
      await today.updateTask(d.taskId, { completedAt: new Date().toISOString() });
  };
  return (
    <Sheet open={!!person} onClose={onClose} title={person ?? ''}>
      <div className="flex flex-col gap-3">
        {open.map((d) => (
          <div key={d.id} className="glass-pane flex flex-col gap-2 rounded-orv-md p-3">
            <div className="flex items-center gap-2">
              {d.direction === 'owed_to_me' ? (
                <ArrowDownLeft size={15} className="text-orv-success" aria-hidden />
              ) : (
                <ArrowUpRight size={15} className="text-orv-danger" aria-hidden />
              )}
              <span className="flex-1 text-[14px] font-medium">
                {d.direction === 'owed_to_me' ? 'Owes you' : 'You owe'} {formatMoney(left(d))}
                {d.paidMinor ? (
                  <span className="text-orv-text2"> of {formatMoney(d.amountMinor)}</span>
                ) : null}
              </span>
              {!d.sure ? <span className="text-[11px] text-orv-text3">not sure</span> : null}
            </div>
            {d.note ? <p className="text-[12px] text-orv-text2">{d.note}</p> : null}
            {paying?.id === d.id ? (
              <form
                className="flex gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const m = toMinor(paying.amount);
                  if (m) await settle(d, m);
                  setPaying(null);
                }}
              >
                <Input
                  aria-label="Amount paid"
                  inputMode="decimal"
                  autoFocus
                  value={paying.amount}
                  onChange={(e) => setPaying({ id: d.id, amount: e.target.value })}
                />
                <Button type="submit" size="sm" variant="primary">
                  Record
                </Button>
              </form>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setPaying({ id: d.id, amount: rupees(left(d)) })}
                >
                  {d.direction === 'owed_to_me' ? 'They paid some' : 'I paid some'}
                </Button>
                <Button size="sm" variant="primary" onClick={() => void settle(d, left(d))}>
                  Settled
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void removeIou(d.id)}>
                  Forget it
                </Button>
              </div>
            )}
          </div>
        ))}
        {done.length ? (
          <div className="flex flex-col gap-1">
            <Label>Settled</Label>
            {done.map((d) => (
              <p key={d.id} className="flex justify-between text-[13px] text-orv-text2">
                <span>
                  {d.direction === 'owed_to_me' ? 'Paid you back' : 'You paid back'}
                  {d.note ? ` · ${d.note}` : ''}
                </span>
                <span className="tabular-nums">{formatMoney(d.amountMinor)}</span>
              </p>
            ))}
          </div>
        ) : null}
      </div>
    </Sheet>
  );
}
