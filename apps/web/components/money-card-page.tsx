'use client';

/**
 * One card (spec 0034 §4, §5, §6; the Money redesign, "CardPage"): the card as it looks, its details from the Vault,
 * what's used on it against its limit (and the cards it shares one with), its days, what it costs me, and what's on it.
 */
import { type Account, formatMoney, type Transaction } from '@orvyn/contracts';
import { costKindOf } from '@orvyn/money';
import { Banknote, Check, FileDown, Link2, Pencil, Share2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Sheet, useToast } from '@/components/ui/bits';
import { useMoney } from '@/lib/money';
import { accountLabel } from './money-accounts';
import { dayIn, txName, zone } from './money-bits';
import { CardDetailsPanel } from './money-card-share';
import { useCards } from './money-cards';
import { dueWords, USED } from './money-cards-page';
import { toMinor } from './money-extras';
import { AccountForm } from './money-hand';
import {
  Btn,
  BtnLink,
  CardFace,
  faceColour,
  Figure,
  Key,
  money,
  MoneySkeleton,
  Panel,
  Row,
  SubHeader,
} from './money-kit';
import { useStanding } from './money-now';

const ordinal = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
const shortDay = (iso: string, tz: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: tz });
const lakh = (minor: number) =>
  minor >= 1_00_000_00
    ? `₹${(minor / 1_00_000_00).toLocaleString('en-IN', { maximumFractionDigits: 2 })} lakh`
    : formatMoney(minor);

export function CardPage({ id }: { id: string }) {
  const { accounts, transactions, categories, groups: cashGroups, ready } = useMoney();
  const s = useStanding();
  const cards = useCards();
  const tz = zone();
  const today = dayIn(new Date(), tz);
  const [editing, setEditing] = useState(false);
  const [paying, setPaying] = useState(false);
  const acc = accounts.find((a) => a.id === id);
  const st = s.accounts.find((a) => a.id === id);
  const pool = acc?.poolId ? s.pools.find((p) => p.id === acc.poolId) : null;
  const mates = useMemo(
    () =>
      acc?.poolId
        ? accounts.filter((a) => a.poolId === acc.poolId && !a.archived && !a.holder)
        : acc
          ? [acc]
          : [],
    [accounts, acc],
  );
  const usedOf = (a: Account) => s.accounts.find((x) => x.id === a.id)?.nowMinor ?? 0;
  const due = cards.data?.dues.dues.find((d) => d.id === id);
  const on = useMemo(
    () => transactions.filter((t) => t.accountId === id || t.toAccountId === id),
    [transactions, id],
  );
  const year = today.slice(0, 4);
  const paidThisYear = on
    .filter((t) => t.accountId === id && t.direction === 'debit' && t.occurredAt.slice(0, 4) === year)
    .filter((t) => costKindOf(`${t.merchant ?? ''} ${t.rawMerchant ?? ''} ${t.note ?? ''}`) !== null)
    .reduce((a, t) => a + t.amountMinor, 0);
  const lastCash = cashGroups
    .filter((g) => g.state !== 'cancelled')
    .map((g) => ({ g, charge: transactions.find((t) => g.chargeIds.includes(t.id)) }))
    .filter((x) => x.charge?.accountId === id)
    .sort((a, b) => b.g.chargedAt.localeCompare(a.g.chargedAt))[0];
  const lastCashBp = lastCash?.charge
    ? Math.round(
        ((lastCash.charge.amountMinor - lastCash.g.expectedMinor) / lastCash.charge.amountMinor) * 10_000,
      )
    : null;

  if (!ready) return <MoneySkeleton view="cards" />;
  if (!acc)
    return (
      <>
        <SubHeader title="Card not found" back="/money?view=cards" />
        <Panel>
          <p className="text-[13px] text-orv-text2">It may have been removed on another device.</p>
        </Panel>
      </>
    );
  const limit = pool?.limitMinor ?? st?.limitMinor ?? acc.creditLimitMinor ?? null;
  const free = pool ? pool.freeMinor : (st?.freeMinor ?? null);
  const used = st?.nowMinor ?? null;
  const idx = Math.max(
    0,
    mates.findIndex((m) => m.id === acc.id),
  );

  const what = (t: Transaction) => {
    if (t.groupId) {
      const g = cashGroups.find((x) => x.id === t.groupId);
      const to = accounts.find((a) => a.id === g?.toAccountId);
      return g
        ? `${formatMoney(g.expectedMinor)}${to ? ` to ${to.institution ?? to.name}` : ''}, ${g.state === 'arrived' ? 'arrived' : 'on the way'}`
        : 'Cash from card';
    }
    if (t.toAccountId === id) return 'Not spending';
    if (costKindOf(`${t.merchant ?? ''} ${t.rawMerchant ?? ''}`)) return 'Cost of debt';
    return categories.find((c) => c.id === t.categoryId)?.name ?? (t.reviewed ? 'Not filed' : 'To check');
  };
  const title = (t: Transaction) => {
    if (t.groupId) return 'Cash from card';
    if (t.toAccountId === id) {
      const from = accounts.find((a) => a.id === t.accountId);
      return `Bill paid${from ? ` from ${from.name}` : ''}`;
    }
    return txName(
      t,
      categories.find((c) => c.id === t.categoryId),
    );
  };

  return (
    <>
      <SubHeader
        title={accountLabel(acc)}
        back="/money?view=cards"
        actions={
          <>
            <BtnLink href={`/money/cards/share?card=${acc.id}`}>
              <Share2 size={16} aria-hidden />
              Share details
            </BtnLink>
            <BtnLink href="/money/cards/links">
              <Link2 size={16} aria-hidden />
              Shared links
            </BtnLink>
            <Btn onClick={() => setEditing(true)}>
              <Pencil size={16} aria-hidden />
              Edit
            </Btn>
          </>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <CardFace
            name={acc.name}
            sub={acc.holder ? `${acc.holder}’s card` : null}
            last4={acc.last4}
            network={acc.network}
            bank={acc.institution}
            colour={faceColour(acc.institution, idx, !!acc.holder)}
            width="100%"
            digits="long"
            className="[animation:orv-in_.24s_ease-out]"
          />
          <CardDetailsPanel account={acc} />
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel label="Used on this card">
            <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
              <div className="flex-[1_1_220px]">
                <span className="block text-[13px] text-orv-text2">Used on this card</span>
                <span className="tabular block text-[30px] leading-[1.2] font-semibold tracking-[-0.025em]">
                  {used === null ? '—' : money(used)}
                </span>
                {used === null && pool ? (
                  <span className="block text-[13px] text-orv-text2">
                    The bank gave one figure for the limit: {money(pool.usedMinor ?? 0)} used across its cards
                  </span>
                ) : null}
              </div>
              {due ? (
                <Figure
                  label={`Bill, ${dueWords(due.dueOn).replace(/^Due/, 'due')}`}
                  value={money(due.billedMinor ?? due.leftMinor)}
                  sub={due.paidMinor > 0 ? `${formatMoney(due.paidMinor)} paid` : undefined}
                />
              ) : null}
              {free !== null ? (
                <Figure
                  label={pool ? 'Free on the shared limit' : 'Free on the limit'}
                  value={money(Math.max(0, free))}
                />
              ) : null}
            </div>
            {limit ? (
              <>
                <div className="mt-4 flex h-2.5 gap-0.5 overflow-hidden rounded-[10px] bg-orv-sunken">
                  {mates.map((m, i) => (
                    <span
                      key={m.id}
                      className="transition-[width] duration-500"
                      style={{
                        width: `${Math.min(100, (Math.max(0, usedOf(m)) / limit) * 100)}%`,
                        background: USED[i % USED.length],
                        opacity: m.id === acc.id || mates.length === 1 ? 1 : 0.85,
                      }}
                    />
                  ))}
                </div>
                <div className="mt-2.5 flex flex-wrap gap-x-[18px] gap-y-1">
                  {mates.map((m, i) => (
                    <Key
                      key={m.id}
                      colour={USED[i % USED.length]}
                      label={m.name.replace(new RegExp(`^${m.institution ?? '\\0'}\\s+`, 'i'), '')}
                      value={money(usedOf(m))}
                    />
                  ))}
                  <span className="text-[13px] text-orv-text2">
                    Limit <span className="tabular">{money(limit)}</span>
                  </span>
                </div>
              </>
            ) : null}
            <div className="mt-[18px] flex flex-wrap gap-2">
              {acc.holder ? null : (
                <BtnLink size="sm" href={`/money/cash?card=${acc.id}`}>
                  <Banknote size={15} aria-hidden />
                  Cash from this card
                </BtnLink>
              )}
              <Btn size="sm" onClick={() => setPaying(true)}>
                <Check size={15} aria-hidden />I paid the bill
              </Btn>
              <BtnLink size="sm" href="/money/import">
                <FileDown size={15} aria-hidden />
                Import statement
              </BtnLink>
            </div>
          </Panel>

          <div className="grid items-start gap-4 md:grid-cols-2">
            <Panel title="Dates">
              <Row tight title="Statement" value={acc.statementDay ? ordinal(acc.statementDay) : '—'} />
              <Row tight title="Pay by" value={acc.dueDay ? ordinal(acc.dueDay) : '—'} />
              <Row
                tight
                title="Best day to buy"
                sub="Longest time to pay"
                value={acc.statementDay ? ordinal((acc.statementDay % 31) + 1) : '—'}
              />
              {!acc.statementDay || !acc.dueDay ? (
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="mt-2 text-[13px] font-medium text-orv-accent-ink hover:underline"
                >
                  Add its days
                </button>
              ) : null}
            </Panel>
            <Panel title="What this card costs me">
              <Row
                tight
                title={lastCashBp !== null ? 'Cash charge, last time' : 'Cash charge'}
                value={
                  lastCashBp !== null
                    ? `${(lastCashBp / 100).toFixed(1)}%`
                    : acc.cashChargeBp !== null && acc.cashChargeBp !== undefined
                      ? `${(acc.cashChargeBp / 100).toFixed(1)}%`
                      : '—'
                }
              />
              <Row tight title="Paid this year" sub="Charges, interest, GST" value={money(paidThisYear)} />
              <Row
                tight
                title="Yearly fee"
                sub={acc.feeWaiverMinor ? `Given back at ${lakh(acc.feeWaiverMinor)} spent` : undefined}
                value={acc.yearlyFeeMinor ? money(acc.yearlyFeeMinor) : 'None'}
              />
            </Panel>
          </div>

          <Panel title="On this card">
            {on.length ? (
              <div>
                {on.slice(0, 30).map((t) => {
                  const credit = t.toAccountId === id || t.direction === 'credit';
                  return (
                    <div
                      key={t.id}
                      className="flex min-w-0 items-center gap-4 border-t border-orv-line py-[11px] first:border-t-0"
                    >
                      <span className="w-[46px] flex-none text-[13px] text-orv-text2">
                        {shortDay(t.occurredAt, tz)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{title(t)}</span>
                        <span className="block truncate text-[13px] text-orv-text2">{what(t)}</span>
                      </span>
                      <span
                        className={
                          'tabular font-semibold whitespace-nowrap ' + (credit ? 'text-orv-success' : '')
                        }
                      >
                        {credit ? '+' : '−'}
                        {formatMoney(t.amountMinor)}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-[13px] text-orv-text2">Nothing yet. Card SMS and statements fill this in.</p>
            )}
          </Panel>
        </div>
      </div>

      <Sheet open={editing} onClose={() => setEditing(false)} title={acc.name}>
        {editing ? <AccountForm account={acc} nowMinor={used} onDone={() => setEditing(false)} /> : null}
      </Sheet>
      <PaidSheet
        open={paying}
        card={acc}
        suggested={due?.leftMinor ?? used ?? 0}
        onClose={() => setPaying(false)}
      />
    </>
  );
}

/** "I paid the bill": a move from my bank to the card. Never spending; Undo takes it back. */
function PaidSheet({
  open,
  card,
  suggested,
  onClose,
}: {
  open: boolean;
  card: Account;
  suggested: number;
  onClose(): void;
}) {
  const { accounts, addTransaction, removeTransaction } = useMoney();
  const toast = useToast();
  const banks = accounts.filter(
    (a) => !a.archived && (a.kind === 'bank' || a.kind === 'upi' || a.kind === 'wallet'),
  );
  const [from, setFrom] = useState('');
  const [v, setV] = useState('');
  const m = toMinor(v || String(suggested / 100));
  const fromId = from || banks[0]?.id || '';
  const save = async () => {
    if (!m || !fromId) return;
    const bank = accounts.find((a) => a.id === fromId);
    const id = await addTransaction({
      amountMinor: m,
      direction: 'debit',
      accountId: fromId,
      toAccountId: card.id,
      transfer: true,
      merchant: `${card.name} bill`,
      occurredAt: new Date().toISOString(),
      reviewed: true,
      source: 'manual',
    });
    onClose();
    setV('');
    toast({
      title: `${formatMoney(m)} paid to ${card.name}`,
      body: bank ? `From ${bank.name}. Not spending.` : 'Not spending.',
      tone: 'success',
      action: { label: 'Undo', run: () => void removeTransaction(id) },
    });
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="I paid the bill"
      subtitle="Paying a card moves your own money. It’s never spending."
      footer={
        <div className="flex justify-end gap-2">
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn tone="primary" disabled={!m || !fromId} onClick={() => void save()}>
            Save
          </Btn>
        </div>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="flex flex-col gap-1 text-[13px] text-orv-text2">
          Amount
          <input
            autoFocus
            inputMode="decimal"
            value={v}
            placeholder={String(suggested / 100)}
            onChange={(e) => setV(e.target.value)}
            className="tabular h-10 rounded-[10px] border border-orv-line-strong bg-orv-field px-3 text-[16px] text-orv-text outline-none focus:border-orv-accent-fill"
          />
        </label>
        <label className="flex flex-col gap-1 text-[13px] text-orv-text2">
          From
          <select
            value={fromId}
            onChange={(e) => setFrom(e.target.value)}
            className="h-10 rounded-[10px] border border-orv-line-strong bg-orv-field px-2 text-[14px] text-orv-text"
          >
            {banks.map((a) => (
              <option key={a.id} value={a.id}>
                {accountLabel(a)}
              </option>
            ))}
          </select>
        </label>
      </form>
    </Sheet>
  );
}
