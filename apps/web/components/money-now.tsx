'use client';

/**
 * Now (spec 0034 §1, §3, §4, §6): what's in hand, where it is, and Check balances.
 *
 * In hand = My money + Stable debt − On cards. Each figure says how it is known; after 3 days without one, "check
 * it". Check balances fills every account and card in, the person changes only what is wrong and sees In hand move
 * while typing; everything right is one tap. Worked out on the device from local data.
 */
import { type Account, formatMoney, MONEY_EXPECTED, MONEY_POINT, MONEY_STABLE } from '@orvyn/contracts';
import { type AccountStanding, type BalancePoint, type PoolStanding, standing } from '@orvyn/money';
import { AlertTriangle, Check, CreditCard, Plus, Trash2 } from 'lucide-react';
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

/** Where my money stands now, from local data (spec 0034 §1). `extra` are figures being typed in Check balances. */
export function useStanding(extra?: BalancePoint[]) {
  const { accounts, pools, points, transactions, stable, expected, groups } = useMoney();
  const now = useNow();
  return useMemo(
    () =>
      standing({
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
        cash: groups.map((g) => ({
          id: g.id,
          chargeIds: g.chargeIds,
          arrivalIds: g.arrivalIds,
          chargedAt: g.chargedAt,
          expectedMinor: g.expectedMinor,
          state: g.state,
        })),
      }),
    [accounts, pools, points, transactions, stable, expected, groups, now, extra],
  );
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

/** In hand, as the first thing in Money (spec 0034 §1, §12 Now). */
export function NowCard({ onDetails }: { onDetails(): void }) {
  const s = useStanding();
  const [check, setCheck] = useState(false);
  const toCheck = s.accounts.filter((a) => a.stale && a.nowMinor !== null).length + s.unknown.length;
  const top = Math.max(s.onCardsMinor, s.myMoneyMinor + s.stableDebtMinor, 1);
  const w = (m: number) => `${Math.max(0, Math.min(100, (m / top) * 100))}%`;
  return (
    <section aria-label="In hand" className="card flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className={cn('text-label uppercase', s.short ? 'text-orv-danger' : 'text-orv-text2')}>
            {s.short ? 'Short' : 'In hand'}
          </span>
          {s.anyKnown ? (
            <p
              className={cn('tabular text-display leading-none', s.short && 'text-orv-danger')}
              aria-label={`${s.short ? 'Short' : 'In hand'}: ${signed(s.inHandMinor)}`}
            >
              {signed(s.inHandMinor)}
            </p>
          ) : (
            <p className="max-w-md text-callout text-orv-text2">
              Tell ORVYN what&apos;s in your accounts and on your cards once. Bank messages keep it right
              after that.
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {toCheck ? (
            <span className="inline-flex h-7 items-center gap-1 rounded-full bg-orv-warning-soft px-2.5 text-caption font-semibold text-orv-warning">
              <AlertTriangle size={12} aria-hidden /> {toCheck} to check
            </span>
          ) : null}
          <Button size="sm" variant={s.anyKnown ? 'secondary' : 'primary'} onClick={() => setCheck(true)}>
            <Check size={14} aria-hidden /> Check balances
          </Button>
        </div>
      </div>
      {s.anyKnown ? (
        <>
          <div className="flex flex-col gap-1.5" role="img" aria-label={barsLabel(s)}>
            <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-orv-track">
              <span className="h-full rounded-l-full bg-orv-success" style={{ width: w(s.myMoneyMinor) }} />
              <span className="h-full bg-orv-accent-fill" style={{ width: w(s.stableDebtMinor) }} />
            </div>
            <div className="flex h-3 overflow-hidden rounded-full bg-orv-track">
              <span className="h-full rounded-full bg-orv-danger" style={{ width: w(s.onCardsMinor) }} />
            </div>
          </div>
          <dl className="grid grid-cols-3 gap-3 text-callout">
            <Part label="My money" minor={s.myMoneyMinor} dot="bg-orv-success" />
            <Part label="Stable debt" minor={s.stableDebtMinor} dot="bg-orv-accent-fill" />
            <Part label="On cards" minor={-s.onCardsMinor} dot="bg-orv-danger" />
          </dl>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-orv-line pt-3 text-caption text-orv-text2">
            {s.expectedMinor ? (
              <span>
                After what&apos;s coming{' '}
                <b className="tabular text-orv-text">{signed(s.afterExpectedMinor)}</b>
              </span>
            ) : null}
            <span>
              All debt cleared <b className="tabular text-orv-text">{signed(s.allClearedMinor)}</b>
            </span>
            {s.notExplained.length ? (
              <span className="text-orv-warning">{s.notExplained.length} not explained</span>
            ) : null}
            <span className="flex-1" />
            <button
              type="button"
              onClick={onDetails}
              className="font-semibold text-orv-accent-ink hover:underline"
            >
              Where it is
            </button>
          </div>
        </>
      ) : null}
      <CheckBalancesSheet open={check} onClose={() => setCheck(false)} />
    </section>
  );
}

function barsLabel(s: ReturnType<typeof standing>) {
  return `My money ${signed(s.myMoneyMinor)} and stable debt ${signed(s.stableDebtMinor)} against ${signed(s.onCardsMinor)} on cards`;
}

function Part({ label, minor, dot }: { label: string; minor: number; dot: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="flex items-center gap-1.5 text-caption text-orv-text2">
        <span className={cn('size-2 rounded-full', dot)} aria-hidden /> {label}
      </dt>
      <dd className="tabular font-semibold">{signed(minor)}</dd>
    </div>
  );
}

// ------------------------------------------------------------------ where it is

/** Where every rupee is: accounts, cards by their shared limit, loans; stable debt and what's coming (spec 0034 §12). */
export function NowSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const s = useStanding();
  const { accounts } = useMoney();
  const [check, setCheck] = useState(false);
  const mine = s.accounts.filter((a) => a.side === 'mine');
  const loose = s.accounts.filter((a) => a.side === 'card' && !a.poolId);
  const loans = s.accounts.filter((a) => a.side === 'loan');
  const nameOf = (id: string) =>
    s.accounts.find((a) => a.id === id)?.name ?? s.pools.find((p) => p.id === id)?.name ?? '';
  return (
    <>
      <Sheet
        open={open && !check}
        onClose={onClose}
        title={s.short ? 'Short' : 'In hand'}
        subtitle="My money + Stable debt − On cards. Payments move each figure from where it was last known."
        footer={
          <Button variant="primary" onClick={() => setCheck(true)}>
            <Check size={14} aria-hidden /> Check balances
          </Button>
        }
      >
        <div className="flex flex-col gap-5">
          <p className={cn('tabular text-display', s.short && 'text-orv-danger')}>{signed(s.inHandMinor)}</p>
          {mine.length ? (
            <Group title="My money" total={s.myMoneyMinor}>
              {mine.map((a) => (
                <Row key={a.id} a={a} />
              ))}
              {s.onTheWayMinor > 0 ? (
                <li className="flex items-center gap-3 py-1.5">
                  <span className="min-w-0 flex-1">
                    <span className="block text-body">On the way</span>
                    <span className="block text-caption text-orv-text3">
                      Cash from a card, not in the bank yet
                    </span>
                  </span>
                  <span className="tabular text-body font-semibold">{signed(s.onTheWayMinor)}</span>
                </li>
              ) : null}
            </Group>
          ) : null}
          {s.pools.length || loose.length ? (
            <Group title="On cards" total={-s.onCardsMinor}>
              {s.pools.map((p) => (
                <PoolRows key={p.id} p={p} cards={s.accounts.filter((a) => p.cards.includes(a.id))} />
              ))}
              {loose.map((a) => (
                <Row key={a.id} a={a} />
              ))}
            </Group>
          ) : null}
          <StableEditor />
          <ExpectedEditor />
          {loans.length ? (
            <Group title="Loans (not part of In hand)" total={-s.loansMinor}>
              {loans.map((a) => (
                <Row key={a.id} a={a} />
              ))}
            </Group>
          ) : null}
          {s.notExplained.length ? (
            <div className="flex flex-col gap-1">
              <Label>Not explained</Label>
              <p className="text-caption text-orv-text2">
                What payments don&apos;t account for between two figures. ORVYN never makes up a payment to
                fill it.
              </p>
              {s.notExplained.slice(0, 8).map((n) => (
                <div key={`${n.id}${n.at}`} className="flex justify-between gap-3 py-1 text-callout">
                  <span className="min-w-0 truncate">
                    {nameOf(n.id)} ·{' '}
                    {new Date(n.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                  </span>
                  <span className="tabular font-medium text-orv-warning">
                    {n.amountMinor > 0 ? '+' : '−'}
                    {formatMoney(Math.abs(n.amountMinor))} {n.amountMinor > 0 ? 'more' : 'less'}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
          {s.unknown.length ? (
            <p className="text-caption text-orv-text3">Not known yet: {s.unknown.join(', ')}</p>
          ) : null}
          {!accounts.length ? (
            <p className="text-callout text-orv-text2">Add your accounts and cards in Plans → Accounts.</p>
          ) : null}
        </div>
      </Sheet>
      <CheckBalancesSheet open={check} onClose={() => setCheck(false)} />
    </>
  );
}

function Group({ title, total, children }: { title: string; total: number; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between">
        <Label>{title}</Label>
        <span className="tabular text-callout font-semibold">{signed(total)}</span>
      </div>
      <ul className="flex flex-col">{children}</ul>
    </div>
  );
}

function Row({ a, inset }: { a: AccountStanding; inset?: boolean }) {
  const Icon = accountIcon(a.kind);
  return (
    <li className={cn('flex items-center gap-3 py-1.5', inset && 'pl-6')}>
      <Icon size={16} strokeWidth={1.75} className="shrink-0 text-orv-text2" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body">
          {a.name}
          {a.borrowed ? <span className="text-orv-text3"> · {a.borrowed}&apos;s, my part</span> : null}
        </span>
        <span
          className={cn('block text-caption', a.stale && !a.poolId ? 'text-orv-warning' : 'text-orv-text3')}
        >
          {a.poolId && !a.known ? 'Counted in the shared limit' : howKnown(a.known)}
          {a.stale && a.known ? ' · check it' : ''}
          {a.freeMinor !== null && !a.poolId ? ` · ${formatMoney(a.freeMinor)} free` : ''}
        </span>
      </span>
      <span className={cn('tabular text-body font-semibold', a.nowMinor === null && 'text-orv-text3')}>
        {a.nowMinor === null ? '—' : signed(a.side === 'mine' ? a.nowMinor : -a.nowMinor)}
      </span>
    </li>
  );
}

function PoolRows({ p, cards }: { p: PoolStanding; cards: AccountStanding[] }) {
  return (
    <>
      <li className="flex items-center gap-3 py-1.5">
        <CreditCard size={16} strokeWidth={1.75} className="shrink-0 text-orv-text2" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-medium">{p.name}</span>
          <span className={cn('block text-caption', p.stale ? 'text-orv-warning' : 'text-orv-text3')}>
            One limit of {formatMoney(p.limitMinor)}
            {p.freeMinor !== null ? ` · ${formatMoney(p.freeMinor)} free` : ''} · {howKnown(p.known)}
          </span>
        </span>
        <span className={cn('tabular text-body font-semibold', p.usedMinor === null && 'text-orv-text3')}>
          {p.usedMinor === null ? '—' : signed(-p.usedMinor)}
        </span>
      </li>
      {cards.map((a) => (
        <Row key={a.id} a={a} inset />
      ))}
      {p.unplacedMinor ? (
        <li className="py-1 pl-6 text-caption text-orv-text3">
          {formatMoney(p.unplacedMinor)} not placed on a card yet
        </li>
      ) : null}
    </>
  );
}

// ------------------------------------------------------------------ stable debt and what's coming

function StableEditor() {
  const { stable, put } = useMoney();
  const s = useStanding();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const change = (key: string, name: string, amountMinor: number) =>
    put(MONEY_STABLE, null, { key, name, amountMinor, from: today() });
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between">
        <Label>Stable debt</Label>
        <span className="tabular text-callout font-semibold">{signed(s.stableDebtMinor)}</span>
      </div>
      <p className="text-caption text-orv-text2">
        Debt you keep on the cards on purpose and roll from card to card. It isn&apos;t today&apos;s problem.
      </p>
      <ul className="flex flex-col">
        {s.stable.map((p) => (
          <StableRow
            key={p.key}
            name={p.name}
            minor={p.amountMinor}
            onSave={(m) => change(p.key, p.name, m)}
            onRemove={() => change(p.key, p.name, 0)}
          />
        ))}
      </ul>
      {adding ? (
        <form
          className="flex items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const m = toMinor(amount);
            if (!name.trim() || m === null || m <= 0) return;
            await change(crypto.randomUUID(), name.trim(), m);
            setAdding(false);
            setName('');
            setAmount('');
          }}
        >
          <Field label="Part">
            {(id) => (
              <Input
                id={id}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="My own"
                autoFocus
              />
            )}
          </Field>
          <Field label="Amount (₹)">
            {(id) => (
              <Input id={id} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            )}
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
          <Plus size={14} aria-hidden /> {stable.length ? 'Add a part' : 'Add stable debt'}
        </button>
      )}
    </div>
  );
}

function StableRow({
  name,
  minor,
  onSave,
  onRemove,
}: {
  name: string;
  minor: number;
  onSave(m: number): void;
  onRemove(): void;
}) {
  const [v, setV] = useState(rupees(minor));
  useEffect(() => setV(rupees(minor)), [minor]);
  return (
    <li className="flex items-center gap-2 py-1">
      <span className="min-w-0 flex-1 truncate text-body">{name}</span>
      <div className="w-36 shrink-0">
        <Input
          aria-label={`${name}, amount`}
          className="text-right tabular"
          inputMode="decimal"
          value={v}
          onChange={(e) => setV(e.target.value)}
          onBlur={() => {
            const m = toMinor(v);
            if (m !== null && m >= 0 && m !== minor) onSave(m);
          }}
        />
      </div>
      <button
        type="button"
        aria-label={`Remove ${name}`}
        onClick={onRemove}
        className="grid size-8 place-items-center rounded-orv-sm text-orv-text3 hover:bg-orv-fill"
      >
        <Trash2 size={14} aria-hidden />
      </button>
    </li>
  );
}

function ExpectedEditor() {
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
