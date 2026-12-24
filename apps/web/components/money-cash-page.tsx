'use client';

/**
 * Cash from a card (spec 0034 §5; the Money redesign, "CashOut"): pick the card, say what was taken and what it
 * charged, and see what arrives, what it costs, and what In hand is after, before writing it down. The charge isn't
 * spending and the arrival isn't income; only the difference is a cost. ORVYN only writes it down: it never moves money.
 */
import { formatMoney } from '@orvyn/contracts';
import { BadgePercent, Clock, Coins, CreditCard } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Switch, useToast } from '@/components/ui/bits';
import { api } from '@/lib/api';
import { useMoney } from '@/lib/money';
import { useSync } from '@/lib/sync';
import { accountLabel } from './money-accounts';
import { dayIn, zone } from './money-bits';
import { toMinor } from './money-extras';
import { bankColour, Btn, money, Panel, Row, SubHeader, Tile } from './money-kit';
import { useStanding } from './money-now';
import { initial } from './money-now-page';

const DEFAULT_BP = 200;
const pctWord = (bp: number) => `${(bp / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;
const shortDay = (iso: string, tz: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: tz });

export function CashPage() {
  const { accounts, transactions, groups, addTransaction, removeTransaction, ready } = useMoney();
  const { client } = useSync();
  const s = useStanding();
  const toast = useToast();
  const router = useRouter();
  const params = useSearchParams();
  const tz = zone();
  const today = dayIn(new Date(), tz);
  const cards = useMemo(
    () => accounts.filter((a) => a.kind === 'card' && !a.archived && !a.holder),
    [accounts],
  );
  const banks = useMemo(
    () =>
      accounts.filter((a) => !a.archived && (a.kind === 'bank' || a.kind === 'wallet' || a.kind === 'upi')),
    [accounts],
  );
  const freeOf = (id: string) => {
    const st = s.accounts.find((a) => a.id === id);
    const acc = accounts.find((a) => a.id === id);
    if (acc?.poolId) return s.pools.find((p) => p.id === acc.poolId)?.freeMinor ?? null;
    return st?.freeMinor ?? null;
  };
  const [card, setCard] = useState('');
  const [amount, setAmount] = useState('');
  const [charge, setCharge] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  // spec 0035 §7: taken for IPOs, its cost is a cost of that month's IPOs (the cash stays card debt)
  const [forIpos, setForIpos] = useState(false);
  const [purposeOf, setPurposeOf] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (!ready) return;
    const asked = params.get('card');
    const first =
      cards.find((c) => c.id === asked) ??
      [...cards].sort((a, b) => (freeOf(b.id) ?? 0) - (freeOf(a.id) ?? 0))[0];
    if (first && !card) setCard(first.id);
    if (params.get('amount') && !amount) setAmount(params.get('amount')!);
    if (params.get('for') === 'ipo') setForIpos(true);
    if (!to && banks[0]) setTo(banks[0].id);
    // once the data is here; the picks are kept after
  }, [ready, cards.length, banks.length]);
  const acc = cards.find((c) => c.id === card);
  useEffect(() => {
    if (acc) setCharge(pctWord(acc.cashChargeBp ?? DEFAULT_BP).replace('%', ''));
  }, [acc?.id]);
  const taken = toMinor(amount) ?? 0;
  const bp = Math.round(Number(charge.replace(',', '.')) * 100);
  const okBp = Number.isFinite(bp) && bp >= 0 && bp <= 2000;
  const cost = okBp ? Math.round((taken * bp) / 10_000) : 0;
  const arrives = Math.max(0, taken - cost);
  const free = acc ? freeOf(acc.id) : null;
  const inHandAfter = s.inHandMinor - cost;
  const yearPct = okBp ? Math.round(bp * 12) / 100 : 0;
  const toAcc = banks.find((b) => b.id === to);

  const last = useMemo(
    () =>
      groups
        .filter((g) => g.state !== 'cancelled')
        .map((g) => {
          const ch = transactions.filter((t) => g.chargeIds.includes(t.id));
          const chargeMinor = ch.reduce((a, t) => a + t.amountMinor, 0);
          const arr = transactions.filter((t) => g.arrivalIds.includes(t.id));
          return {
            g,
            chargeMinor,
            card: accounts.find((a) => a.id === ch[0]?.accountId),
            arrivedAt: arr[0]?.occurredAt ?? null,
          };
        })
        .sort((a, b) => b.g.chargedAt.localeCompare(a.g.chargedAt))
        .slice(0, 6),
    [groups, transactions, accounts],
  );
  const monthCost = last
    .filter((x) => dayIn(new Date(x.g.chargedAt), tz).slice(0, 7) === today.slice(0, 7))
    .reduce((a, x) => a + Math.max(0, x.chargeMinor - x.g.expectedMinor), 0);

  const record = async () => {
    if (!acc || taken <= 0 || !okBp) return;
    setBusy(true);
    let chargeId: string | null = null;
    try {
      chargeId = await addTransaction({
        amountMinor: taken,
        direction: 'debit',
        accountId: acc.id,
        merchant: 'Cash from card',
        occurredAt: new Date().toISOString(),
        reviewed: true,
        source: 'manual',
      });
      await client.sync().catch(() => undefined);
      const r = await api<{ id: string; costMinor: number }>('/money/cash', {
        method: 'POST',
        body: {
          chargeIds: [chargeId],
          expectedMinor: arrives,
          ...(to ? { toAccountId: to } : {}),
          ...(forIpos ? { purpose: 'ipo' } : {}),
        },
      });
      await client.sync().catch(() => undefined);
      toast({
        title: `${formatMoney(arrives)} on the way`,
        body: `Cost ${formatMoney(r.costMinor ?? cost)}, kept apart from spending`,
        tone: 'success',
        action: {
          label: 'Undo',
          run: () =>
            void api(`/money/cash/${r.id}/undo`, { method: 'POST' })
              .then(() => removeTransaction(chargeId!))
              .then(() => client.sync().catch(() => undefined)),
        },
      });
      router.push('/money');
    } catch (e) {
      if (chargeId) await removeTransaction(chargeId).catch(() => undefined);
      toast({ title: 'Not written down', body: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SubHeader title="Cash from card" back="/money?view=cards" />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Take cash from a card">
            <span className="mb-2 block text-[13px] text-orv-text2">From</span>
            {cards.length ? (
              <div role="radiogroup" aria-label="From card" className="mb-4 grid gap-2.5 sm:grid-cols-3">
                {cards.map((c) => {
                  const on = c.id === card;
                  const f = freeOf(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setCard(c.id)}
                      className={
                        'flex min-w-0 items-center gap-3 rounded-[14px] border px-3 py-2.5 text-left transition-[background,border-color,transform] active:scale-[.98] ' +
                        (on
                          ? 'border-orv-accent-fill bg-orv-accent-soft'
                          : 'border-orv-line hover:bg-orv-sunken')
                      }
                    >
                      <Tile size={30} colour={bankColour(c.institution, 'card')} bank={c.institution}>
                        {initial(c.name, c.institution)}
                      </Tile>
                      <span className="min-w-0">
                        <span className="block truncate text-[14px] font-medium">{c.name}</span>
                        <span className="tabular block text-[12px] text-orv-text2">
                          {f === null ? 'limit not told' : `${formatMoney(Math.max(0, f))} free`}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="mb-4 text-[13px] text-orv-text2">Add a card first, on the Cards page.</p>
            )}
            <div className="grid grid-cols-[minmax(0,2.3fr)_minmax(0,1fr)] gap-3">
              <label className="flex flex-col gap-1.5 text-[13px] text-orv-text2">
                Taken on the card, ₹
                <input
                  inputMode="decimal"
                  value={amount}
                  autoFocus
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0"
                  className="tabular h-[52px] rounded-[12px] border border-orv-line-strong bg-orv-field px-3.5 text-[22px] font-semibold text-orv-text outline-none focus:border-orv-accent-fill"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-[13px] text-orv-text2">
                Charge, %
                <input
                  inputMode="decimal"
                  value={charge}
                  onChange={(e) => setCharge(e.target.value)}
                  aria-invalid={!okBp}
                  className="tabular h-[52px] rounded-[12px] border border-orv-line-strong bg-orv-field px-3.5 text-[22px] font-semibold text-orv-text outline-none focus:border-orv-accent-fill aria-invalid:border-orv-danger"
                />
              </label>
            </div>
            <p className="mt-2 mb-4 text-[13px] text-orv-text2" aria-live="polite">
              {free === null
                ? ' '
                : taken > free
                  ? `${formatMoney(taken - free)} more than the limit left`
                  : `${formatMoney(free - taken)} of the limit left after this`}
            </p>
            <div className="grid grid-cols-2 gap-4 rounded-[14px] bg-orv-raised p-3.5">
              <div>
                <span className="block text-[13px] text-orv-text2">Arrives</span>
                <span className="tabular block text-[22px] font-semibold tracking-[-0.015em]">
                  {money(arrives)}
                </span>
                <label className="block text-[13px] text-orv-text2">
                  <span className="sr-only">Arrives in</span>
                  in{' '}
                  <select
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    className="cursor-pointer rounded-[6px] bg-transparent text-orv-text2 underline decoration-dotted underline-offset-2 hover:text-orv-text"
                  >
                    {banks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {accountLabel(b)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div>
                <span className="block text-[13px] text-orv-text2">Costs</span>
                <span className="tabular block text-[22px] font-semibold tracking-[-0.015em] text-orv-warning">
                  {money(cost)}
                </span>
                <span className="block text-[13px] text-orv-text2">
                  {forIpos ? 'a cost of this month’s IPOs' : 'cost of debt'}
                </span>
              </div>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium">For IPOs</span>
                <span className="block text-[12px] text-orv-text2">
                  Its cost is split over this month’s IPO rounds. The cash is still card debt.
                </span>
              </span>
              <Switch checked={forIpos} onChange={setForIpos} label="For IPOs" />
            </div>
          </Panel>

          <Panel title="Last times" total={monthCost ? `${formatMoney(monthCost)} this month` : undefined}>
            {last.length ? (
              <div>
                {last.map(({ g, chargeMinor, card: c, arrivedAt }) => {
                  const costMinor = Math.max(0, chargeMinor - g.expectedMinor);
                  const days = arrivedAt
                    ? Math.round(
                        (Date.parse(dayIn(new Date(arrivedAt), tz)) -
                          Date.parse(dayIn(new Date(g.chargedAt), tz))) /
                          86_400_000,
                      )
                    : null;
                  const when =
                    dayIn(new Date(g.chargedAt), tz) === today ? 'Today' : shortDay(g.chargedAt, tz);
                  const ipo = purposeOf[g.id] ?? g.purpose === 'ipo';
                  const setIpo = (on: boolean) => {
                    setPurposeOf((m) => ({ ...m, [g.id]: on }));
                    void api(`/money/cash/${g.id}/purpose`, {
                      method: 'POST',
                      body: { purpose: on ? 'ipo' : null },
                    })
                      .then(() => client.sync().catch(() => undefined))
                      .catch((e: Error) => {
                        setPurposeOf((m) => ({ ...m, [g.id]: !on }));
                        toast({ title: 'Not changed', body: e.message, tone: 'danger' });
                      });
                  };
                  return (
                    <div key={g.id} className="flex items-center gap-2">
                      <Row
                        className="min-w-0 flex-1"
                        tile={
                          <Tile colour={bankColour(c?.institution, 'card')} bank={c?.institution}>
                            {initial(c?.name ?? '?', c?.institution)}
                          </Tile>
                        }
                        title={`${formatMoney(chargeMinor)} from ${c?.name ?? 'a card'}`}
                        sub={
                          (g.state === 'arrived'
                            ? `${when}, arrived ${days === 0 ? 'the same day' : days === 1 ? 'the next day' : `in ${days} days`}`
                            : `${when}, ${formatMoney(g.expectedMinor)} on the way`) +
                          (ipo ? ' · for IPOs' : '')
                        }
                        value={money(costMinor)}
                        note={
                          chargeMinor ? pctWord(Math.round((costMinor / chargeMinor) * 10_000)) : undefined
                        }
                        noteTone="muted"
                      />
                      <Switch
                        checked={ipo}
                        onChange={setIpo}
                        label={`For IPOs: ${formatMoney(chargeMinor)} from ${c?.name ?? 'a card'}`}
                      />
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-[13px] text-orv-text2">None yet.</p>
            )}
          </Panel>
        </div>

        <Panel title="What this does" className="lg:sticky lg:top-6">
          <Row
            tile={
              <Tile soft="neutral">
                <CreditCard size={17} />
              </Tile>
            }
            title="The card goes up"
            sub="Not counted as spending"
          />
          <Row
            tile={
              <Tile soft="neutral">
                <Clock size={17} />
              </Tile>
            }
            title="It waits under On the way"
            sub={`Until the bank’s SMS says it arrived${toAcc ? ` in ${toAcc.name}` : ''}`}
          />
          <Row
            tile={
              <Tile soft="warning">
                <Coins size={17} />
              </Tile>
            }
            title="The charge comes off In hand"
            value={money(inHandAfter)}
            note="in hand after"
            noteTone="muted"
          />
          <Row
            tile={
              <Tile soft="neutral">
                <BadgePercent size={17} />
              </Tile>
            }
            title="Done every month, this charge is"
            value={`${yearPct.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`}
            note="a year"
            noteTone="muted"
          />
          <Btn
            tone="primary"
            size="lg"
            busy={busy}
            disabled={!acc || taken <= 0 || !okBp}
            onClick={() => void record()}
            className="mt-4 w-full"
          >
            Record it
          </Btn>
          <p className="mt-2.5 text-[12px] text-orv-text2">
            ORVYN only writes it down. It never moves money.
          </p>
        </Panel>
      </div>
    </>
  );
}
