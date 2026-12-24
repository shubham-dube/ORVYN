'use client';

/**
 * Cards (spec 0034 §4, §5, §6; the Money redesign, "Cards"): what's owed, the limit left, what's due in 30 days and
 * what debt cost this month; each limit with its cards as they look in the hand; whether my money covers every due and
 * the cheapest way if not; and the cards I borrow, where only my part counts. Each card opens its own page.
 */
import { type Account, formatMoney } from '@orvyn/contracts';
import { AlertTriangle, Banknote, CreditCard, Plus, Share2, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Sheet } from '@/components/ui/bits';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { dayIn, zone } from './money-bits';
import { useCards } from './money-cards';
import { AccountForm } from './money-hand';
import {
  bankColour,
  Btn,
  BtnLink,
  CardFace,
  faceColour,
  faceName,
  money,
  Note,
  Panel,
  Pill,
  Row,
  Tile,
} from './money-kit';
import { useStanding } from './money-now';
import { initial } from './money-now-page';

/** The used colours, card by card on one limit. */
export const USED = ['var(--orv-chart-cards)', 'var(--orv-chart-cards2)', '#B8860B', '#8C6A3F'];
export const dueWords = (d: string) =>
  `Due ${new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })}`;
/** Whole rupees, rounded up: a plan never says ₹18,877.56. */
export const rupees = (m: number) => formatMoney(Math.ceil(m / 100) * 100);
const shortDate = (d: string) =>
  new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
const daysTo = (d: string, today: string) =>
  Math.round((Date.parse(`${d.slice(0, 10)}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);

type St = ReturnType<typeof useStanding>;
export type CardGroup = {
  key: string;
  name: string;
  institution: string | null;
  /** null: the bank gave one figure for the limit, not card by card */
  cards: { acc: Account; usedMinor: number | null }[];
  /** used on the limit that no card explains */
  unplacedMinor: number;
  limitMinor: number | null;
  usedMinor: number;
  freeMinor: number | null;
  pooled: boolean;
};

/** My cards, by the limit they share: a pool and its cards, or a card on its own limit. */
export function useCardGroups(s: St, accounts: Account[]): { groups: CardGroup[]; borrowed: Account[] } {
  return useMemo(() => {
    const cards = accounts.filter((a) => a.kind === 'card' && !a.archived);
    const used = (id: string) => s.accounts.find((x) => x.id === id)?.nowMinor ?? null;
    const groups: CardGroup[] = [];
    for (const p of s.pools) {
      const inPool = cards.filter((a) => a.poolId === p.id && !a.holder);
      if (!inPool.length) continue;
      groups.push({
        key: p.id,
        name: p.name,
        institution: inPool[0]!.institution,
        cards: inPool.map((acc) => ({ acc, usedMinor: used(acc.id) })),
        limitMinor: p.limitMinor,
        usedMinor: p.usedMinor ?? inPool.reduce((a, c) => a + (used(c.id) ?? 0), 0),
        freeMinor: p.freeMinor,
        unplacedMinor: p.unplacedMinor,
        pooled: true,
      });
    }
    for (const acc of cards.filter((a) => !a.poolId && !a.holder)) {
      const st = s.accounts.find((x) => x.id === acc.id);
      groups.push({
        key: acc.id,
        name: acc.name,
        institution: acc.institution,
        cards: [{ acc, usedMinor: used(acc.id) }],
        limitMinor: st?.limitMinor ?? acc.creditLimitMinor ?? null,
        usedMinor: used(acc.id) ?? 0,
        freeMinor: st?.freeMinor ?? null,
        unplacedMinor: 0,
        pooled: false,
      });
    }
    return { groups, borrowed: cards.filter((a) => !!a.holder) };
  }, [s, accounts]);
}

export function CardsPage() {
  const s = useStanding();
  const { accounts } = useMoney();
  const cards = useCards();
  const tz = zone();
  const today = dayIn(new Date(), tz);
  const { groups, borrowed } = useCardGroups(s, accounts);
  const [adding, setAdding] = useState(false);
  const dues = cards.data?.dues;
  const dueOf = (ids: string[]) =>
    (dues?.dues ?? [])
      .filter((d) => ids.includes(d.id) && d.leftMinor > 0)
      .sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0];
  const limitLeft = groups.reduce((a, g) => a + Math.max(0, g.freeMinor ?? 0), 0);
  const limits = groups.filter((g) => g.freeMinor !== null).length;
  const month = today.slice(0, 7);
  const cost = cards.data?.costs.find((c) => c.month === month)?.costMinor ?? 0;
  const dueCards = (dues?.dues ?? []).filter((d) => d.leftMinor > 0);
  const holders = [...new Set(borrowed.map((b) => b.holder!))];
  const pooled = groups.filter((g) => g.cards.length > 1);
  const single = groups.filter((g) => g.cards.length === 1);

  return (
    <div className="flex flex-col gap-4">
      <Panel label="Cards in short" className="px-5 py-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <dl className="flex min-w-0 flex-wrap items-stretch gap-y-3 divide-x divide-orv-line">
            <Stat
              label="Owed on cards"
              value={money(s.onCardsMinor)}
              sub={holders.length ? `with ${holders.map((h) => `${h}’s`).join(' and ')} card` : undefined}
              strong
            />
            <Stat
              label="Limit left"
              value={money(limitLeft)}
              sub={`across ${limits} limit${limits === 1 ? '' : 's'}`}
            />
            <Stat
              label="Due in 30 days"
              value={money(dues?.totalMinor ?? 0)}
              sub={`${dueCards.length} card${dueCards.length === 1 ? '' : 's'}`}
            />
            <Stat label="Cost this month" value={money(cost)} sub="charges, interest, GST" />
          </dl>
          <div className="ml-auto flex flex-none items-center gap-2">
            <BtnLink href="/money/cards/share" size="sm">
              <Share2 size={15} aria-hidden />
              Share
            </BtnLink>
            <Btn size="sm" onClick={() => setAdding(true)}>
              <Plus size={15} aria-hidden />
              Add card
            </Btn>
            <BtnLink tone="primary" size="sm" href="/money/cash">
              <Banknote size={15} aria-hidden />
              Cash from card
            </BtnLink>
          </div>
        </div>
      </Panel>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          {pooled.map((g) => (
            <LimitPanel key={g.key} g={g} due={dueOf(g.cards.map((c) => c.acc.id))?.dueOn} today={today} />
          ))}
          {single.length ? (
            <div className="grid items-start gap-4 md:grid-cols-2">
              {single.map((g) => (
                <LimitPanel
                  key={g.key}
                  g={g}
                  due={dueOf(g.cards.map((c) => c.acc.id))?.dueOn}
                  today={today}
                />
              ))}
            </div>
          ) : null}
          {!groups.length ? (
            <Panel title="No cards yet">
              <p className="mb-3 text-[13px] text-orv-text2">
                Add a card and ORVYN keeps what’s used on it, its limit and its pay-by day. Cards of one bank
                can share a limit.
              </p>
              <Btn size="sm" tone="primary" onClick={() => setAdding(true)}>
                <Plus size={15} aria-hidden />
                Add card
              </Btn>
            </Panel>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Can I cover every due?">
            {dues && dues.totalMinor > 0 ? (
              <>
                <Row
                  tight
                  tile={
                    <Tile soft="neutral">
                      <Wallet size={17} />
                    </Tile>
                  }
                  title="My money now"
                  value={money(s.myMoneyMinor)}
                />
                <Row
                  tight
                  tile={
                    <Tile soft="neutral">
                      <CreditCard size={17} />
                    </Tile>
                  }
                  title={`Due by ${shortDate(
                    dueCards
                      .map((d) => d.dueOn)
                      .sort()
                      .at(-1) ?? today,
                  )}`}
                  value={`−${formatMoney(dues.totalMinor)}`}
                />
                {dues.shortMinor > 0 ? (
                  <Row
                    tight
                    tile={
                      <Tile soft="warning">
                        <AlertTriangle size={17} />
                      </Tile>
                    }
                    title="Short"
                    value={`−${formatMoney(dues.shortMinor)}`}
                    valueTone="warning"
                  />
                ) : (
                  <Row
                    tight
                    tile={
                      <Tile soft="success">
                        <Wallet size={17} />
                      </Tile>
                    }
                    title="Left after"
                    value={money(s.myMoneyMinor - dues.totalMinor)}
                    valueTone="success"
                  />
                )}
                {dues.shortMinor > 0 && dues.plan.length ? (
                  <Note className="mt-2">
                    <strong className="font-semibold text-orv-text">
                      Cheapest way: {rupees(dues.plan[0]!.amountMinor)} from {dues.plan[0]!.name}
                      {dues.plan[0]!.costMinor !== null ? `, cost ${rupees(dues.plan[0]!.costMinor)}` : ''}.
                    </strong>{' '}
                    {dues.plan
                      .slice(1)
                      .map(
                        (p) =>
                          `Then ${rupees(p.amountMinor)} from ${p.name}${p.costMinor !== null ? `, cost ${rupees(p.costMinor)}` : ''}.`,
                      )
                      .join(' ')}
                    {dues.uncoveredMinor > 0 ? ` ${rupees(dues.uncoveredMinor)} no card can cover.` : ''}
                    <div className="mt-2.5">
                      <BtnLink
                        size="sm"
                        href={`/money/cash?card=${dues.plan[0]!.cardId}&amount=${Math.ceil(dues.plan[0]!.amountMinor / 100)}`}
                      >
                        Plan it
                      </BtnLink>
                    </div>
                  </Note>
                ) : dues.shortMinor > 0 ? (
                  <Note className="mt-2">
                    No card has room to cover it. Pay what you can, the minimum first.
                  </Note>
                ) : null}
              </>
            ) : (
              <p className="text-[13px] text-orv-text2">Nothing due in the next 30 days.</p>
            )}
          </Panel>

          <Panel
            title="Cards I borrow"
            sub="Someone else’s card. Only what I used counts."
            aside={
              <Btn size="sm" onClick={() => setAdding(true)}>
                <Plus size={15} aria-hidden />
                Add
              </Btn>
            }
          >
            {borrowed.length ? (
              <div>
                {borrowed.map((b) => {
                  const st = s.accounts.find((x) => x.id === b.id);
                  const due = dueOf([b.id]);
                  return (
                    <Row
                      key={b.id}
                      href={`/money/cards/${b.id}`}
                      tile={
                        <Tile colour={bankColour(b.institution, 'card')} bank={b.institution}>
                          {initial(b.name, b.institution)}
                        </Tile>
                      }
                      title={b.name}
                      sub={due ? `To give back by ${shortDate(due.dueOn)}` : `${b.holder}’s card`}
                      value={st?.nowMinor === null || st?.nowMinor === undefined ? '—' : money(st.nowMinor)}
                    />
                  );
                })}
              </div>
            ) : (
              <p className="text-[13px] text-orv-text2">
                None. Add one when you use a card that isn’t yours.
              </p>
            )}
          </Panel>
        </div>
      </div>

      <Sheet open={adding} onClose={() => setAdding(false)} title="Add a card">
        {adding ? (
          <AccountForm account={null} nowMinor={null} kind="card" onDone={() => setAdding(false)} />
        ) : null}
      </Sheet>
    </div>
  );
}

function LimitPanel({ g, due, today }: { g: CardGroup; due?: string; today: string }) {
  const soon = due ? daysTo(due, today) <= 7 : false;
  const limit = g.limitMinor ?? 0;
  return (
    <section
      aria-label={g.name}
      className="min-w-0 rounded-[20px] border border-orv-line bg-orv-surface p-5 [animation:orv-in_.24s_ease-out]"
    >
      <div className="mb-4 flex items-center gap-3">
        <Tile colour={bankColour(g.institution, 'card')} bank={g.institution}>
          {initial(g.name, g.institution)}
        </Tile>
        <span className="min-w-0 flex-1">
          <h2 className="m-0 truncate text-[16px] font-semibold">
            {g.pooled ? g.name : (g.institution ?? g.name)}
          </h2>
          <span className="text-[13px] text-orv-text2">
            {g.pooled ? `${g.cards.length} cards share this limit` : '1 card'}
          </span>
        </span>
        {due ? <Pill tone={soon ? 'warning' : 'neutral'}>{dueWords(due)}</Pill> : null}
      </div>
      <div className="mb-[18px] flex flex-wrap gap-3.5">
        {g.cards.map(({ acc, usedMinor }, i) => (
          <Link
            key={acc.id}
            href={`/money/cards/${acc.id}`}
            className="group min-w-0 flex-[0_1_250px] rounded-[16px] outline-offset-4"
            aria-label={`${acc.name}, used ${usedMinor === null ? 'not known by card' : formatMoney(usedMinor)}`}
          >
            <CardFace
              name={faceName(acc.name, acc.institution)}
              last4={acc.last4}
              network={acc.network}
              bank={acc.institution}
              colour={faceColour(acc.institution, i)}
              width="100%"
              className="transition-transform duration-200 group-hover:-translate-y-0.5 group-active:scale-[.98]"
            />
            <span className="mt-2 flex items-center gap-[7px] text-[13px] text-orv-text2">
              <span className="size-[9px] rounded-[3px]" style={{ background: USED[i % USED.length] }} />
              {usedMinor === null ? (
                'Not split by card yet'
              ) : (
                <>
                  Used <span className="tabular font-semibold text-orv-text">{money(usedMinor)}</span>
                </>
              )}
            </span>
          </Link>
        ))}
      </div>
      {limit > 0 ? (
        <>
          <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-[10px] bg-orv-sunken">
            {g.cards.map(({ acc, usedMinor }, i) => (
              <span
                key={acc.id}
                className="transition-[width] duration-500"
                style={{
                  width: `${Math.min(100, (Math.max(0, usedMinor ?? 0) / limit) * 100)}%`,
                  background: USED[i % USED.length],
                }}
              />
            ))}
            {g.unplacedMinor > 0 ? (
              <span
                title="Used on the limit, not yet split by card"
                className="transition-[width] duration-500"
                style={{
                  width: `${Math.min(100, (g.unplacedMinor / limit) * 100)}%`,
                  background: 'var(--orv-chart-cards)',
                  opacity: 0.55,
                }}
              />
            ) : null}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-2.5 text-[13px] text-orv-text2">
            <span className="flex-1 whitespace-nowrap">
              <span className="tabular font-semibold text-orv-text">{money(g.usedMinor)}</span> used of{' '}
              <span className="tabular">{money(limit)}</span>
            </span>
            <span>
              <span className="tabular font-semibold text-orv-text">
                {money(Math.max(0, g.freeMinor ?? 0))}
              </span>{' '}
              free
            </span>
          </div>
        </>
      ) : (
        <p className="text-[13px] text-orv-text2">
          No limit told yet.{' '}
          <Link
            href={`/money/cards/${g.cards[0]!.acc.id}`}
            className="font-medium text-orv-accent-ink hover:underline"
          >
            Add it
          </Link>{' '}
          to see what’s free.
        </p>
      )}
    </section>
  );
}

/** One figure in the Cards strip: a small label over the amount, a quiet line under it. */
function Stat({
  label,
  value,
  sub,
  strong,
}: {
  label: string;
  value: string;
  sub?: string;
  strong?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col px-5 first:pl-0">
      <dt className="text-[12.5px] text-orv-text2">{label}</dt>
      <dd
        className={cn(
          'tabular mt-0.5 font-semibold tracking-[-0.01em]',
          strong ? 'text-[22px]' : 'text-[18px]',
        )}
      >
        {value}
      </dd>
      {sub ? <dd className="text-[12px] text-orv-text2">{sub}</dd> : null}
    </div>
  );
}
