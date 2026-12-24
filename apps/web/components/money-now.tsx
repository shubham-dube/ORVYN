'use client';

/**
 * Now (spec 0034 §1, §3, §4, §6): what's in hand, where it is, and Check balances.
 *
 * In hand = My money + Stable debt − On cards. Each figure says how it is known; after 3 days without one, "check
 * it". Check balances fills every account and card in, the person changes only what is wrong and sees In hand move
 * while typing; everything right is one tap. Worked out on the device from local data.
 */
import { type Account, formatMoney, MONEY_EXPECTED, MONEY_POINT, type Transaction } from '@orvyn/contracts';
import { type BalancePoint, standing, type StandingInput } from '@orvyn/money';
import { Check, CreditCard, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Label, Sheet, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { accountIcon } from './money-hand';

const signed = (m: number) => `${m < 0 ? '−' : ''}${formatMoney(Math.abs(m))}`;
const toMinor = (s: string) => {
  const t = s.replace(/[,₹\s]/g, '');
  if (!t || t === '-' || t === '−') return null;
  const n = Number(t.replace('−', '-'));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};
const rupees = (m: number) => (m % 100 === 0 ? String(m / 100) : (m / 100).toFixed(2));
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The clock In hand is worked out for: now, moving each minute. */
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** What In hand is worked out from, at this moment: the same input for now and for any past day. */
export function useStandingInput(extra?: BalancePoint[]): StandingInput & { txs: Transaction[] } {
  const { accounts, pools, points, transactions, stable, expected, groups, people, personEntries } =
    useMoney();
  const now = useNow();
  const owed = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of personEntries) m.set(e.personId, (m.get(e.personId) ?? 0) + e.amountMinor);
    return people.map((p) => ({ balanceMinor: m.get(p.id) ?? 0, sure: p.sure, archived: p.archived }));
  }, [people, personEntries]);
  return useMemo(
    () => ({
      // the moment it is worked out: a figure just saved is never in the future (now only ticks the clock)
      asOf: new Date(Math.max(now.getTime(), Date.now())).toISOString(),
      day: today(),
      accounts: accounts.map((a) => ({
        ...a,
        balanceMinor: a.balanceMinor ?? null,
        balanceAt: a.balanceAt ?? null,
      })),
      pools,
      points: [...points, ...(extra ?? [])],
      txs: transactions,
      stable,
      expected,
      people: owed,
      cash: groups.map((g) => ({
        id: g.id,
        chargeIds: g.chargeIds,
        arrivalIds: g.arrivalIds,
        chargedAt: g.chargedAt,
        expectedMinor: g.expectedMinor,
        state: g.state,
      })),
    }),
    [accounts, pools, points, transactions, stable, expected, groups, owed, now, extra],
  );
}

/** Where my money stands now, from local data (spec 0034 §1). `extra` are figures being typed in Check balances. */
export function useStanding(extra?: BalancePoint[]) {
  const input = useStandingInput(extra);
  return useMemo(() => standing(input), [input]);
}

const SOURCE: Record<string, string> = {
  statement: 'Statement',
  person: 'You checked',
  sms: 'Bank SMS',
  mail: 'Bank mail',
};

/** "Bank SMS, 2:14 pm" or "You checked, 4 days ago". */
export function howKnown(k: { source: string; at: string } | null, now = Date.now()): string {
  if (!k) return 'Not known yet';
  const at = new Date(k.at);
  if (at.getTime() < 86_400_000) return SOURCE[k.source] ?? 'Known';
  const days = Math.floor((now - at.getTime()) / 86_400_000);
  const sameDay = new Date(now).toDateString() === at.toDateString();
  const when = sameDay
    ? at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
    : days <= 1
      ? 'yesterday'
      : `${days} days ago`;
  return `${SOURCE[k.source] ?? 'Known'}, ${when}`;
}

// ------------------------------------------------------------------ the card

// ------------------------------------------------------------------ where it is

// ------------------------------------------------------------------ stable debt and what's coming

export function ExpectedEditor() {
  const { expected, put, drop } = useMoney();
  const open = expected.filter((e) => !e.doneAt);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [by, setBy] = useState('');
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between">
        <Label>Expected</Label>
        <span className="tabular text-callout font-semibold text-orv-text2">
          {formatMoney(open.reduce((s, e) => s + e.amountMinor, 0))}
        </span>
      </div>
      <p className="text-caption text-orv-text2">Money that will come. It never counts in In hand.</p>
      <ul className="flex flex-col">
        {open.map((e) => (
          <li key={e.id} className="flex items-center gap-2 py-1">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-body">{e.name}</span>
              {e.by ? (
                <span className="block text-caption text-orv-text3">
                  by{' '}
                  {new Date(`${e.by}T00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                </span>
              ) : null}
            </span>
            <span className="tabular text-body font-semibold">{formatMoney(e.amountMinor)}</span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => put(MONEY_EXPECTED, e.id, { doneAt: new Date().toISOString() })}
            >
              It came
            </Button>
            <button
              type="button"
              aria-label={`Remove ${e.name}`}
              onClick={() => drop(MONEY_EXPECTED, e.id)}
              className="grid size-8 place-items-center rounded-orv-sm text-orv-text3 hover:bg-orv-fill"
            >
              <Trash2 size={14} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {adding ? (
        <form
          className="grid grid-cols-[minmax(0,1fr)_110px_140px_auto] items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const m = toMinor(amount);
            if (!name.trim() || m === null || m <= 0) return;
            await put(MONEY_EXPECTED, null, { name: name.trim(), amountMinor: m, by: by || null });
            setAdding(false);
            setName('');
            setAmount('');
            setBy('');
          }}
        >
          <Field label="What">
            {(id) => (
              <Input
                id={id}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Bonus"
                autoFocus
              />
            )}
          </Field>
          <Field label="₹">
            {(id) => (
              <Input id={id} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            )}
          </Field>
          <Field label="By">
            {(id) => <Input id={id} type="date" value={by} onChange={(e) => setBy(e.target.value)} />}
          </Field>
          <Button type="submit" variant="primary">
            Add
          </Button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="flex items-center gap-1.5 self-start py-1 text-callout font-semibold text-orv-accent-ink"
        >
          <Plus size={14} aria-hidden /> Add money that will come
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Check balances

interface CheckLine {
  key: string;
  label: string;
  sub: string;
  accountId?: string;
  poolId?: string;
  kind: 'balance' | 'free';
  /** what ORVYN thinks now, as it is typed (free limit for a pool) */
  nowMinor: number | null;
  owed: boolean;
}

/**
 * Check balances (spec 0034 §3): every account and card filled in with what ORVYN thinks; change only what's wrong
 * and see In hand move while typing. Everything right: one tap, and each figure is "You checked, now".
 */
export function CheckBalancesSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const { accounts, put } = useMoney();
  const toast = useToast();
  const base = useStanding();
  const lines = useMemo<CheckLine[]>(() => {
    const out: CheckLine[] = [];
    for (const a of base.accounts) {
      if (a.poolId) continue;
      out.push({
        key: a.id,
        label: a.name,
        sub:
          a.side === 'mine'
            ? 'In it now'
            : a.side === 'loan'
              ? 'Owed on it'
              : a.borrowed
                ? `My part on ${a.borrowed}'s card`
                : 'Used on it',
        accountId: a.id,
        kind: 'balance',
        nowMinor: a.nowMinor,
        owed: a.side !== 'mine',
      });
    }
    for (const p of base.pools)
      out.push({
        key: p.id,
        label: p.name,
        sub: `Free limit, of ${formatMoney(p.limitMinor)} shared by ${p.cards.length} card${p.cards.length === 1 ? '' : 's'}`,
        poolId: p.id,
        kind: 'free',
        nowMinor: p.freeMinor,
        owed: false,
      });
    return out;
    // the figures to start from are taken when the sheet opens, not on every payment while typing
  }, [open, accounts.length, base.pools.length]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  useEffect(() => {
    if (open) setTyped({});
  }, [open]);
  const at = useMemo(() => new Date().toISOString(), [typed]);
  const changed = lines.filter((l) => typed[l.key] !== undefined && toMinor(typed[l.key]!) !== l.nowMinor);
  const extra = useMemo<BalancePoint[]>(
    () =>
      changed
        .map((l) => ({ l, m: toMinor(typed[l.key]!) }))
        .filter((x) => x.m !== null)
        .map(({ l, m }) => ({
          accountId: l.accountId ?? null,
          poolId: l.poolId ?? null,
          at,
          kind: l.kind,
          amountMinor: m!,
          source: 'person',
        })),
    [typed, at],
  );
  const live = useStanding(extra);
  const save = async () => {
    const now = new Date().toISOString();
    const rows = lines
      .map((l) => ({ l, m: typed[l.key] !== undefined ? toMinor(typed[l.key]!) : l.nowMinor }))
      .filter((x) => x.m !== null);
    for (const { l, m } of rows)
      await put(MONEY_POINT, null, {
        accountId: l.accountId ?? null,
        poolId: l.poolId ?? null,
        at: now,
        kind: l.kind,
        amountMinor: m,
        source: 'person',
      });
    toast({
      title: changed.length
        ? `${changed.length} figure${changed.length === 1 ? '' : 's'} corrected`
        : 'All checked',
    });
    onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Check balances"
      subtitle="Look at your bank apps and change only what's wrong."
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-callout text-orv-text2">
            {live.short ? 'Short' : 'In hand'}{' '}
            <b
              className={cn('tabular text-heading', live.short ? 'text-orv-danger' : 'text-orv-text')}
              aria-live="polite"
              aria-label={`In hand while checking: ${signed(live.inHandMinor)}`}
            >
              {signed(live.inHandMinor)}
            </b>
          </span>
          <Button variant="primary" onClick={save} disabled={!lines.length}>
            <Check size={14} aria-hidden /> {changed.length ? 'Save' : 'All right'}
          </Button>
        </div>
      }
    >
      {lines.length ? (
        <ul className="flex flex-col gap-1">
          {lines.map((l) => {
            const a = accounts.find((x) => x.id === l.accountId) as Account | undefined;
            const Icon = l.poolId ? CreditCard : accountIcon(a?.kind ?? 'bank');
            const v = typed[l.key] ?? (l.nowMinor === null ? '' : rupees(l.nowMinor));
            const isChanged = changed.includes(l);
            return (
              <li key={l.key} className="flex items-center gap-3 py-1.5">
                <Icon size={16} strokeWidth={1.75} className="shrink-0 text-orv-text2" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body">{l.label}</span>
                  <span className="block text-caption text-orv-text3">{l.sub}</span>
                </span>
                <div className="w-36 shrink-0">
                  <Input
                    aria-label={`${l.label}: ${l.sub}`}
                    inputMode="decimal"
                    className={cn('text-right tabular', isChanged && 'border-orv-accent')}
                    value={v}
                    placeholder="—"
                    onChange={(e) => setTyped((t) => ({ ...t, [l.key]: e.target.value }))}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-callout text-orv-text2">
          Add your bank accounts and cards first, in Plans → Accounts.
        </p>
      )}
    </Sheet>
  );
}
