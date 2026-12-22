'use client';

/**
 * Cards (spec 0034 §4, §5): cash taken from a card (said yes to, on its way, arrived, undone), the next 30 days of
 * dues with the cheapest cover when money is short, and what debt costs by month. ORVYN records and plans; it never
 * moves money.
 */
import { type CardsView as CardsData, formatMoney } from '@orvyn/contracts';
import { ArrowRight, Banknote, CalendarClock, Percent } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Label, Sheet, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { YourCards } from './money-card-share';
import { useSync } from '@/lib/sync';

const LOAN_KEY = 'orvyn.money.loanRate';
const dayName = (d: string) =>
  new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
const monthName = (m: string) =>
  new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
const pct = (bp: number) => `${(bp / 100).toLocaleString('en-IN', { maximumFractionDigits: 1 })} %`;
const KIND: Record<string, string> = {
  cash: 'Cash charges',
  interest: 'Interest',
  late: 'Late fees',
  gst: 'GST',
  fee: 'Card fees',
};

/** The Cards screen's figures from the server, again whenever anything syncs. */
function useCards() {
  const { version } = useSync();
  const [loanRate, setLoanRate] = useState(() =>
    typeof window === 'undefined' ? '' : (localStorage.getItem(LOAN_KEY) ?? ''),
  );
  const [data, setData] = useState<CardsData | null>(null);
  const [failed, setFailed] = useState(false);
  const rateBp = /^\d+(\.\d+)?$/.test(loanRate) ? Math.round(Number(loanRate) * 100) : null;
  const load = useCallback(async () => {
    try {
      setData(await api<CardsData>(`/money/cards${rateBp ? `?loanRateBp=${rateBp}` : ''}`));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [rateBp]);
  useEffect(() => {
    void load();
  }, [load, version]);
  const setRate = (v: string) => {
    setLoanRate(v);
    localStorage.setItem(LOAN_KEY, v);
  };
  return { data, failed, load, loanRate, setRate };
}

export function CardsView() {
  const { data, failed, load, loanRate, setRate } = useCards();
  const { accounts, transactions } = useMoney();
  const { client } = useSync();
  const toast = useToast();
  const [byHand, setByHand] = useState(false);
  const nameOf = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? '';
  const txOf = (id: string) => transactions.find((t) => t.id === id);
  const act = async (path: string, body?: unknown, done?: string) => {
    try {
      await api(path, { method: 'POST', body });
      if (done) toast({ title: done, tone: 'success' });
      await client.sync().catch(() => undefined);
      await load();
    } catch (e) {
      toast({ title: (e as Error).message || 'That didn’t work', tone: 'danger' });
    }
  };

  if (!data)
    return (
      <p className="card p-5 text-body text-orv-text2">
        {failed ? 'Cards need the internet to open.' : 'Opening…'}
      </p>
    );
  const onWay = data.groups.filter((g) => g.state === 'on_the_way');
  const done = data.groups.filter((g) => g.state === 'arrived').slice(0, 6);
  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Cash from a card" className="card flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-title3">Cash from a card</h2>
            <p className="text-caption text-orv-text2">
              The charge isn’t spending and the arrival isn’t income: only the difference is a cost. Until it
              arrives it is on the way, and counts as your money.
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setByHand(true)}>
            <Banknote size={14} aria-hidden /> I took cash from a card
          </Button>
        </div>
        {data.suggestions.length ? (
          <ul aria-label="Was this cash from a card?" className="flex flex-col gap-2">
            {data.suggestions.map((s) => (
              <li key={s.chargeId} className="flex flex-col gap-2 rounded-orv-md border border-orv-line p-3">
                <p className="text-body">
                  <span className="font-semibold">{formatMoney(s.chargeMinor)}</span> on {nameOf(s.cardId)} to{' '}
                  {s.payee || 'someone'}, {dayName(s.day)}
                  {s.arrivalId ? (
                    <>
                      {' '}
                      <ArrowRight size={12} className="inline" aria-hidden /> {formatMoney(s.expectedMinor)}{' '}
                      in {nameOf(s.toAccountId)}
                    </>
                  ) : null}
                </p>
                <p className="text-caption text-orv-text2">
                  {s.reason === 'amount'
                    ? `A credit ${pct(Math.round((s.costMinor * 10_000) / s.chargeMinor))} smaller came soon after.`
                    : 'You used this payee for cash before.'}{' '}
                  Cost {formatMoney(s.costMinor)}.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    aria-label={`Yes, cash from the card: ${s.payee} ${dayName(s.day)}`}
                    onClick={() =>
                      act(
                        '/money/cash',
                        {
                          chargeIds: [s.chargeId],
                          arrivalIds: s.arrivalId ? [s.arrivalId] : [],
                          expectedMinor: s.expectedMinor,
                        },
                        'Cash from the card: only the cost counts',
                      )
                    }
                  >
                    Yes
                  </Button>
                  {s.payee ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        act(
                          '/money/cash',
                          {
                            chargeIds: [s.chargeId],
                            arrivalIds: s.arrivalId ? [s.arrivalId] : [],
                            expectedMinor: s.expectedMinor,
                            always: true,
                          },
                          `Always for ${s.payee}`,
                        )
                      }
                    >
                      Yes, always for {s.payee}
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`No, not cash: ${s.payee} ${dayName(s.day)}`}
                    onClick={() => act(`/money/cash/not/${s.chargeId}`)}
                  >
                    No
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {onWay.length ? (
          <div className="flex flex-col gap-1">
            <Label>On the way</Label>
            <ul className="flex flex-col">
              {onWay.map((g) => {
                const arrival = g.arrivalId ? txOf(g.arrivalId) : undefined;
                return (
                  <li key={g.id} className="flex flex-wrap items-center gap-3 py-1.5">
                    <span className="min-w-0 flex-1">
                      <span className="block text-body">
                        {formatMoney(g.expectedMinor - g.arrivedMinor)} from {g.payee || 'a card'}
                      </span>
                      <span
                        className={cn('block text-caption', g.late ? 'text-orv-warning' : 'text-orv-text3')}
                      >
                        Charged {dayName(g.chargedAt)} · cost {formatMoney(g.costMinor)}
                        {g.late ? ' · late: did it arrive?' : ''}
                      </span>
                    </span>
                    {arrival ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          act(`/money/cash/${g.id}/arrived`, { arrivalIds: [arrival.id] }, 'Arrived')
                        }
                      >
                        Arrived: {formatMoney(arrival.amountMinor)} {dayName(arrival.occurredAt)}
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => act(`/money/cash/${g.id}/undo`, undefined, 'Taken back')}
                    >
                      Undo
                    </Button>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        {done.length ? (
          <div className="flex flex-col gap-1">
            <Label>Arrived</Label>
            <ul className="flex flex-col">
              {done.map((g) => (
                <li key={g.id} className="flex items-center gap-3 py-1.5">
                  <span className="min-w-0 flex-1 text-body">
                    {formatMoney(g.chargeMinor)} → {formatMoney(g.arrivedMinor)}
                    <span className="text-orv-text3">
                      {' '}
                      · {g.payee || 'a card'}, {dayName(g.chargedAt)}
                      {g.auto ? ' · always' : ''}
                    </span>
                  </span>
                  <span className="tabular text-callout text-orv-danger">−{formatMoney(g.costMinor)}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Undo cash from ${g.payee || 'a card'} ${dayName(g.chargedAt)}`}
                    onClick={() => act(`/money/cash/${g.id}/undo`, undefined, 'Taken back')}
                  >
                    Undo
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {!data.suggestions.length && !data.groups.length ? (
          <p className="text-callout text-orv-text2">Nothing looks like cash from a card.</p>
        ) : null}
        <p className="text-caption text-orv-text3">
          Banks and card networks may cut a limit or block a card for repeated card-to-cash payments.
        </p>
      </section>

      <section aria-label="Card dues" className="card flex flex-col gap-3 p-5">
        <div className="flex items-center gap-2">
          <CalendarClock size={16} className="text-orv-text2" aria-hidden />
          <h2 className="text-title3">Card dues, next 30 days</h2>
        </div>
        {data.dues.dues.length ? (
          <ul className="flex flex-col">
            {data.dues.dues.map((d) => (
              <li key={d.id} className="flex items-center gap-3 py-1.5">
                <span className="min-w-0 flex-1">
                  <span className="block text-body">{d.name}</span>
                  <span className="block text-caption text-orv-text3">
                    Pay by {dayName(d.dueOn)}
                    {d.guessed
                      ? ' · nothing billed yet: what’s used on it'
                      : ` · billed ${formatMoney(d.billedMinor ?? 0)}`}
                    {d.paidMinor ? ` · paid ${formatMoney(d.paidMinor)}` : ''}
                  </span>
                </span>
                <span className="tabular text-body font-semibold">{formatMoney(d.leftMinor)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-callout text-orv-text2">
            No card wants paying in the next 30 days (or no pay-by day is set).
          </p>
        )}
        {data.dues.shortMinor > 0 ? (
          <div role="note" aria-label="Cheapest cover" className="rounded-orv-md bg-orv-warning/10 p-3">
            <p className="text-body">
              Short by <span className="font-semibold">{formatMoney(data.dues.shortMinor)}</span> for{' '}
              {formatMoney(data.dues.totalMinor)} due.
            </p>
            {data.dues.plan.length ? (
              <ul className="mt-1 flex flex-col">
                {data.dues.plan.map((p) => (
                  <li key={p.cardId} className="text-callout">
                    Cash {formatMoney(p.amountMinor)} from {p.name}
                    {p.costMinor === null
                      ? ' (its cash charge isn’t set)'
                      : `, costing about ${formatMoney(p.costMinor)}`}
                  </li>
                ))}
              </ul>
            ) : null}
            {data.dues.uncoveredMinor > 0 ? (
              <p className="text-callout text-orv-danger">
                {formatMoney(data.dues.uncoveredMinor)} can’t be covered from free limits.
              </p>
            ) : null}
            <p className="mt-1 text-caption text-orv-text2">This only plans. ORVYN never moves money.</p>
          </div>
        ) : data.dues.totalMinor ? (
          <p className="text-callout text-orv-text2">Your money covers it.</p>
        ) : null}
      </section>

      <section aria-label="Cost of debt" className="card flex flex-col gap-3 p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex items-center gap-2">
            <Percent size={16} className="text-orv-text2" aria-hidden />
            <h2 className="text-title3">Cost of debt</h2>
          </div>
          <label className="flex items-center gap-2 text-callout text-orv-text2">
            Against a loan at
            <Input
              aria-label="Loan rate a year (%)"
              inputMode="decimal"
              className="w-20"
              value={loanRate}
              onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ''))}
              placeholder="12"
            />
            % a year
          </label>
        </div>
        <p className="text-caption text-orv-text2">
          Cash charges, interest, late fees and GST, kept apart from spending. The rate a year is the month’s
          cost against what was on your cards on an average day.
        </p>
        {data.costs.length ? (
          <ul className="flex flex-col">
            {data.costs.map((m) => (
              <li key={m.month} className="flex items-start gap-3 py-1.5">
                <span className="min-w-0 flex-1">
                  <span className="block text-body">{monthName(m.month)}</span>
                  <span className="block text-caption text-orv-text3">
                    {Object.entries(m.byKind)
                      .map(([k, v]) => `${KIND[k] ?? k} ${formatMoney(v ?? 0)}`)
                      .join(' · ')}
                    {m.yearRateBp !== null ? ` · ${pct(m.yearRateBp)} a year` : ''}
                    {m.loanMinor !== null ? ` · a loan: ${formatMoney(m.loanMinor)}` : ''}
                  </span>
                </span>
                <span className="tabular text-body font-semibold text-orv-danger">
                  −{formatMoney(m.costMinor)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-callout text-orv-text2">No cost of debt yet.</p>
        )}
      </section>

      <YourCards />

      <CashByHand open={byHand} onClose={() => setByHand(false)} onDone={() => void load()} />
    </div>
  );
}

/** "I took cash from a card": the card charge, and what should arrive. */
function CashByHand({ open, onClose, onDone }: { open: boolean; onClose(): void; onDone(): void }) {
  const { accounts, transactions } = useMoney();
  const { client } = useSync();
  const toast = useToast();
  const cards = useMemo(
    () => new Set(accounts.filter((a) => a.kind === 'card').map((a) => a.id)),
    [accounts],
  );
  const charges = useMemo(
    () =>
      transactions
        .filter((t) => t.direction === 'debit' && t.accountId && cards.has(t.accountId) && !t.groupId)
        .slice(0, 40),
    [transactions, cards],
  );
  const [chargeId, setChargeId] = useState('');
  const [arrive, setArrive] = useState('');
  const charge = charges.find((t) => t.id === chargeId);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Cash from a card"
      subtitle="Pick the charge on the card; say what should reach the bank."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!charge}
            onClick={async () => {
              if (!charge) return;
              const minor = arrive.trim() ? Math.round(Number(arrive.replace(/,/g, '')) * 100) : undefined;
              try {
                const r = await api<{ costMinor: number }>('/money/cash', {
                  method: 'POST',
                  body: { chargeIds: [charge.id], ...(minor !== undefined ? { expectedMinor: minor } : {}) },
                });
                toast({ title: `On the way · cost ${formatMoney(r.costMinor)}`, tone: 'success' });
                await client.sync().catch(() => undefined);
                onDone();
                onClose();
              } catch (e) {
                toast({ title: (e as Error).message, tone: 'danger' });
              }
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="The charge on the card">
          {(id) => (
            <select
              id={id}
              className="h-10 rounded-orv-md border border-orv-line bg-orv-surface px-3 text-body"
              value={chargeId}
              onChange={(e) => setChargeId(e.target.value)}
            >
              <option value="">Choose…</option>
              {charges.map((t) => (
                <option key={t.id} value={t.id}>
                  {formatMoney(t.amountMinor)} · {t.merchant || 'Card'} · {dayName(t.occurredAt)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field
          label="Should arrive (₹)"
          hint="Leave empty to take the card’s usual cash charge (2 % when not set)."
        >
          {(id) => (
            <Input id={id} inputMode="decimal" value={arrive} onChange={(e) => setArrive(e.target.value)} />
          )}
        </Field>
      </div>
    </Sheet>
  );
}
