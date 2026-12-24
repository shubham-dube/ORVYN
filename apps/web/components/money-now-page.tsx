'use client';

/**
 * Now (spec 0034 §1, §12; the Money redesign, "Now: where my money stands"): In hand with its bar, then three columns:
 * where my money is and what needs me; what I owe on cards and the stable debt kept on purpose; why In hand changed
 * this month and the card dues of the next 30 days. Everything is worked out on the device from local data, except
 * the dues plan and cash questions, which the server reads with the statements.
 */
import { type AccountHint, blockedByAccount, formatMoney } from '@orvyn/contracts';
import {
  type DayFigures,
  dayFigures,
  hintOf,
  isSpending,
  nameFromHint,
  suggestJoins,
  whyChanged,
} from '@orvyn/money';
import {
  ArrowRightLeft,
  CalendarCheck,
  ChevronDown,
  Clock3,
  Coins,
  Combine,
  HelpCircle,
  Utensils,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Sheet, useToast } from '@/components/ui/bits';
import { api } from '@/lib/api';
import { useMoney } from '@/lib/money';
import { useSync } from '@/lib/sync';
import { zone } from './money-bits';
import { useCards } from './money-cards';
import { accountLabel, useWaiting } from './money-accounts';
import {
  bankColour,
  Btn,
  BtnLink,
  Figure,
  HATCH,
  Key,
  money,
  Note,
  Panel,
  Pill,
  Row,
  signedMoney,
  Tile,
  Track,
} from './money-kit';
import { ExpectedEditor, howKnown, useStanding, useStandingInput } from './money-now';
import { rupees } from './money-cards-page';
import { WithPeople } from './money-people';

const dayIn = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: zone() }).format(d);
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const shortDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
const weekDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
const monthWord = (m: string) =>
  new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
const letter = (name: string) => (name.trim()[0] ?? '?').toUpperCase();
/** A bank's initial on its tile (H for HDFC), else the name's. */
export const initial = (name: string, institution?: string | null) => letter(institution || name);
/** "With Rohan" shows R: the person, not the word. */
const partInitial = (name: string) => letter(name.replace(/^with\s+/i, ''));
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const word = (n: number) => WORDS[n] ?? String(n);

export function NowPage() {
  const cards = useCards();
  return (
    <div className="flex flex-col gap-4">
      <InHand />
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4">
          <WhereMyMoneyIs />
          <WithPeople />
          <NeedsYou suggestions={cards.data?.suggestions ?? []} reload={cards.load} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <OwedOnCards />
          <StableDebt costMinor={cards.data?.costs[0]?.costMinor ?? 0} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <HowItHappened />
          <BackTo />
          <WhyItChanged />
          {cards.data ? <CardDues dues={cards.data.dues} /> : null}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ In hand

/**
 * Short (board PShort): the day In hand went below zero and stayed there, from the kept days and today, with the
 * days since. Null when In hand isn't short, or was never above zero in what's kept.
 */
function useCrossed(): { day: string; since: DayFigures[] } | null {
  const s = useStanding();
  const input = useStandingInput();
  const { days } = useMoney();
  return useMemo(() => {
    if (!s.anyKnown || s.inHandMinor >= 0) return null;
    const today = dayIn(new Date());
    const figs = days
      .filter((d) => d.day < today)
      .map((d) => d.corrected as unknown as DayFigures)
      .sort((a, b) => a.day.localeCompare(b.day));
    figs.push(dayFigures(input, today, (iso) => dayIn(new Date(iso))));
    for (let i = figs.length - 2; i >= 0; i--) {
      if (figs[i]!.inHandMinor >= 0) return { day: figs[i + 1]!.day, since: figs.slice(i + 1) };
    }
    return null;
  }, [days, input, s.anyKnown, s.inHandMinor]);
}

/** Short: what took In hand below zero since that day. */
function HowItHappened() {
  const crossed = useCrossed();
  const { accounts, transactions } = useMoney();
  if (!crossed) return null;
  const cardIds = new Set(accounts.filter((a) => a.kind === 'card').map((a) => a.id));
  const paid = transactions.filter(
    (t) =>
      !t.transfer &&
      t.counted !== false &&
      isSpending(t, cardIds) &&
      dayIn(new Date(t.occurredAt)) >= crossed.day,
  );
  const spent = paid.reduce((a, t) => a + t.amountMinor, 0);
  const cost = crossed.since.reduce((a, f) => a + (f.costMinor ?? 0), 0);
  const costDays = crossed.since.filter((f) => (f.costMinor ?? 0) > 0).length;
  const odd = crossed.since.filter((f) => (f.notExplainedMinor ?? 0) !== 0);
  const notExplained = odd.reduce((a, f) => a + f.notExplainedMinor, 0);
  const biggest = [...odd].sort((a, b) => Math.abs(b.notExplainedMinor) - Math.abs(a.notExplainedMinor))[0];
  const d = new Date(`${crossed.day}T12:00:00Z`);
  const rows = [
    spent > 0 && (
      <Row
        key="spent"
        tile={
          <Tile soft="neutral" size={40}>
            <Utensils size={17} />
          </Tile>
        }
        title="Spent"
        sub={`${paid.length} payment${paid.length === 1 ? '' : 's'}`}
        value={`−${money(spent)}`}
        href="/money?view=spending"
      />
    ),
    cost > 0 && (
      <Row
        key="cost"
        tile={
          <Tile soft="warning" size={40}>
            <Coins size={17} />
          </Tile>
        }
        title="Cost of cash"
        sub={costDays === 1 ? 'Once' : `${costDays} times`}
        value={`−${money(cost)}`}
        href="/money/cost"
      />
    ),
    notExplained !== 0 && (
      <Row
        key="odd"
        tile={
          <Tile soft="danger" size={40}>
            <HelpCircle size={17} />
          </Tile>
        }
        title="Not explained"
        sub={biggest ? shortDay(biggest.day) : undefined}
        value={<span className="text-orv-danger">{signedMoney(notExplained)}</span>}
      />
    ),
  ].filter(Boolean);
  if (!rows.length) return null;
  return (
    <Panel
      title="How it happened"
      sub={`Since ${d.getUTCDate()} ${d.toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' })}`}
    >
      <div className="flex flex-col">{rows}</div>
    </Panel>
  );
}

/** Short: the first day money that is expected brings In hand back above zero. */
function BackTo() {
  const s = useStanding();
  if (s.inHandMinor >= 0) return null;
  const coming = s.expected
    .filter((e) => !e.doneAt && e.by && e.amountMinor > 0)
    .sort((a, b) => a.by!.localeCompare(b.by!));
  let hand = s.inHandMinor;
  const used: typeof coming = [];
  for (const e of coming) {
    hand += e.amountMinor;
    used.push(e);
    if (hand >= 0) break;
  }
  if (!used.length || hand < 0) return null;
  const last = used[used.length - 1]!;
  return (
    <Panel label="Back above zero">
      <div className="flex items-center gap-3.5">
        <Tile soft="success" size={40}>
          <CalendarCheck size={18} />
        </Tile>
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-semibold">
            Back to {money(hand)} on {shortDay(last.by!.slice(0, 10))}
          </p>
          <p className="text-[14px] text-orv-text2">
            {used.length === 1
              ? `If the ${money(last.amountMinor)} ${last.name || 'expected'} arrives`
              : `If ${used.length} expected amounts arrive, ${money(used.reduce((a, e) => a + e.amountMinor, 0))} in all`}
          </p>
        </div>
      </div>
    </Panel>
  );
}

function InHand() {
  const s = useStanding();
  const input = useStandingInput();
  const { days } = useMoney();
  const today = dayIn(new Date());
  const yesterday = addDays(today, -1);
  const before = useMemo(() => {
    const kept = days.find((d) => d.day === yesterday);
    if (kept) return (kept.corrected as unknown as DayFigures).inHandMinor;
    if (!s.anyKnown) return null;
    return dayFigures({ ...input, asOf: new Date(`${yesterday}T23:59:59`).toISOString() }, yesterday, (iso) =>
      dayIn(new Date(iso)),
    ).inHandMinor;
  }, [days, yesterday, input, s.anyKnown]);
  const crossed = useCrossed();
  const mine = s.accounts.filter((a) => a.side === 'mine' && !a.borrowed && a.nowMinor !== null);
  const fresh = mine.filter((a) => !a.stale).length;
  const next = s.expected
    .filter((e) => !e.doneAt)
    .sort((a, b) => (a.by ?? '9').localeCompare(b.by ?? '9'))[0];
  const short = s.inHandMinor < 0;
  const [coming, setComing] = useState(false);
  // the two rows share one scale: what covers the cards, and what's owed on them
  const cover = s.stableDebtMinor + s.myMoneyMinor + s.withPeopleMinor;
  const scale = Math.max(cover, s.onCardsMinor + s.holdForOthersMinor, 1);
  // what people hold of mine counts with my money; what I hold of theirs is owed, like the cards
  const ours = s.myMoneyMinor + s.withPeopleMinor;
  const label = short
    ? `You owe ${money(s.onCardsMinor)} on cards. Your money ${money(s.myMoneyMinor)} plus stable debt ${money(s.stableDebtMinor)} leaves you ${money(-s.inHandMinor)} short.`
    : `You owe ${money(s.onCardsMinor)} on cards. Your money ${money(s.myMoneyMinor)} plus stable debt ${money(s.stableDebtMinor)} covers it with ${money(s.inHandMinor)} left over.`;
  return (
    <Panel className="p-6" label="In hand">
      <div className="mb-[22px] flex flex-wrap items-start gap-x-8 gap-y-4">
        <div className="min-w-0 flex-[1_1_320px]">
          <h2 className="mb-1 text-[14px] font-medium text-orv-text2">
            {short ? 'Short, with your stable debt left alone' : 'In hand, with your stable debt left alone'}
          </h2>
          <span
            aria-label={`${short ? 'Short' : 'In hand'}: ${money(s.inHandMinor)}`}
            className={
              'tabular whitespace-nowrap text-[44px] font-semibold leading-[1.1] tracking-[-0.035em]' +
              (short ? ' text-orv-danger' : '')
            }
          >
            {money(s.inHandMinor)}
          </span>
          <div className="mt-3 flex flex-wrap gap-2">
            {short && crossed ? (
              <Pill tone="danger">Crossed zero on {weekDay(crossed.day)}</Pill>
            ) : before !== null ? (
              <Pill>
                {s.inHandMinor - before === 0
                  ? 'Same as yesterday'
                  : `${signedMoney(s.inHandMinor - before)} since yesterday`}
              </Pill>
            ) : null}
            {mine.length ? (
              <Pill tone={fresh === mine.length || fresh * 2 > mine.length ? 'success' : 'warning'}>
                {fresh === mine.length
                  ? 'Every balance matches the bank'
                  : `${fresh} of ${mine.length} balances match the bank`}
              </Pill>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-x-8 gap-y-3 pt-1">
          <button
            type="button"
            onClick={() => setComing(true)}
            title="Money that will come"
            className="-m-2 rounded-[12px] p-2 text-left transition-colors hover:bg-orv-sunken"
          >
            <Figure
              label="After what’s coming"
              value={money(s.afterExpectedMinor)}
              sub={
                next
                  ? `${formatMoney(next.amountMinor)} ${next.name}${next.by ? `, ${shortDay(next.by)}` : ''}`
                  : 'add money that will come'
              }
            />
          </button>
          <Sheet open={coming} onClose={() => setComing(false)} title="Money that will come">
            <ExpectedEditor />
          </Sheet>
          <Figure
            label="If you cleared all debt"
            value={money(s.allClearedMinor)}
            sub="your money minus every card"
          />
        </div>
      </div>
      <div role="img" aria-label={label} className="flex flex-col gap-2 text-[13px]">
        <div className="flex">
          <Key colour="var(--orv-chart-cards)" label="On cards" value={money(s.onCardsMinor)} />
        </div>
        <Bar
          parts={[
            { share: s.onCardsMinor / scale, colour: 'var(--orv-chart-cards)' },
            ...(s.holdForOthersMinor
              ? [{ share: s.holdForOthersMinor / scale, colour: 'var(--orv-chart-cards)', hatch: true }]
              : []),
          ]}
        />
        <Bar
          parts={[
            { share: s.stableDebtMinor / scale, colour: '', hatch: true },
            {
              share: (short ? ours : ours - s.inHandMinor) / scale,
              colour: 'var(--orv-chart-mine)',
            },
            short
              ? { share: -s.inHandMinor / scale, colour: 'var(--orv-chart-bad)', hatch: false, outline: true }
              : { share: s.inHandMinor / scale, colour: 'var(--orv-chart-hand)' },
          ]}
        />
        <div className="flex flex-wrap gap-x-[22px] gap-y-1">
          <Key hatch label="Stable debt" value={money(s.stableDebtMinor)} />
          <Key colour="var(--orv-chart-mine)" label="My money" value={money(s.myMoneyMinor)} />
          {s.withPeopleMinor ? (
            <Key colour="var(--orv-chart-mine)" label="With people" value={money(s.withPeopleMinor)} />
          ) : null}
          {s.holdForOthersMinor ? (
            <Key hatch label="I hold for others" value={money(s.holdForOthersMinor)} />
          ) : null}
          {short ? (
            <Key colour="var(--orv-chart-bad)" label="Short" value={money(-s.inHandMinor)} />
          ) : (
            <Key colour="var(--orv-chart-hand)" label="In hand" value={money(s.inHandMinor)} />
          )}
        </div>
      </div>
    </Panel>
  );
}

/** One 30 px row of the In hand bar. */
function Bar({ parts }: { parts: { share: number; colour: string; hatch?: boolean; outline?: boolean }[] }) {
  return (
    <div className="flex h-[30px] gap-0.5" aria-hidden>
      {parts.map((p, i) =>
        p.share > 0 ? (
          <span
            key={i}
            className="rounded-[6px] transition-[width] duration-500 ease-[cubic-bezier(.2,.9,.3,1)]"
            style={{
              width: `${Math.min(100, p.share * 100)}%`,
              background: p.hatch ? HATCH : p.outline ? 'transparent' : p.colour,
              boxShadow: p.outline ? `inset 0 0 0 2px ${p.colour}` : undefined,
            }}
          />
        ) : null,
      )}
    </div>
  );
}

// ------------------------------------------------------------------ where my money is

function WhereMyMoneyIs() {
  const s = useStanding();
  const { accounts, transactions, groups, holds } = useMoney();
  const now = Date.now();
  // spec 0035 §6: still my money, but not free until the IPO is decided
  const blocked = useMemo(() => blockedByAccount(holds), [holds]);
  const rows = useMemo(() => {
    const out: { key: string; minor: number; node: (first: boolean) => React.ReactNode }[] = [];
    for (const a of s.accounts) {
      if (a.side !== 'mine' || a.borrowed) continue;
      const acc = accounts.find((x) => x.id === a.id);
      if (!acc) continue;
      const cash = acc.kind === 'cash';
      out.push({
        key: a.id,
        minor: a.nowMinor ?? -Infinity,
        node: () => (
          <Row
            key={a.id}
            href={`/money?view=accounts&account=${a.id}`}
            tile={
              <Tile colour={cash ? '#0B6E49' : bankColour(acc.institution, acc.kind)} bank={acc.institution}>
                {cash ? '₹' : initial(acc.name, acc.institution)}
              </Tile>
            }
            title={accountLabel(acc)}
            sub={
              (a.nowMinor === null ? 'Not known yet' : howKnown(a.known, now)) +
              (blocked.get(a.id) ? ` · ${money(blocked.get(a.id)!)} blocked for IPO` : '')
            }
            value={a.nowMinor === null ? '—' : money(a.nowMinor)}
            note={a.stale ? 'check it' : undefined}
            noteTone="warning"
          />
        ),
      });
    }
    if (s.onTheWayMinor > 0) {
      const first = s.onTheWay[0];
      const group = groups.find((g) => g.id === first?.id);
      const charge = transactions.find((t) => group?.chargeIds.includes(t.id));
      const card = accounts.find((a) => a.id === charge?.accountId);
      out.push({
        key: 'on-the-way',
        minor: s.onTheWayMinor,
        node: () => (
          <Row
            key="on-the-way"
            href="/money?view=cards"
            tile={<Tile colour="var(--orv-accent-fill)">→</Tile>}
            title="On the way"
            sub={
              s.onTheWay.length > 1
                ? `${s.onTheWay.length} transfers not arrived yet`
                : `From ${card?.name ?? 'a card'}${first ? `, sent ${time(first.since)}` : ''}`
            }
            value={money(s.onTheWayMinor)}
          />
        ),
      });
    }
    return out.sort((a, b) => b.minor - a.minor);
  }, [s, accounts, transactions, groups, now, blocked]);
  return (
    <Panel title="Where my money is" total={money(s.myMoneyMinor)}>
      {rows.length ? (
        <div>{rows.map((r, i) => r.node(i === 0))}</div>
      ) : (
        <p className="text-[13px] text-orv-text2">
          Add your bank accounts and cash, or import a statement, and ORVYN keeps them up to date.
        </p>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ needs you

type Suggestion = NonNullable<ReturnType<typeof useCards>['data']>['suggestions'][number];

function NeedsYou({ suggestions, reload }: { suggestions: Suggestion[]; reload(): Promise<void> | void }) {
  const waiting = useWaiting();
  const { accounts, transactions } = useMoney();
  const { client } = useSync();
  const toast = useToast();
  const router = useRouter();
  // answered here: gone at once, before the server says so
  const [done, setDone] = useState<Set<string>>(() => new Set());
  const [other, setOther] = useState<string | null>(null);
  const hide = (k: string) => setDone((d) => new Set(d).add(k));
  const show = (k: string) =>
    setDone((d) => {
      const n = new Set(d);
      n.delete(k);
      return n;
    });
  const joins = useMemo(() => {
    const count = new Map<string, number>();
    for (const t of transactions) if (t.accountId) count.set(t.accountId, (count.get(t.accountId) ?? 0) + 1);
    return suggestJoins(accounts, (id) => count.get(id) ?? 0);
  }, [accounts, transactions]);
  const nameOf = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? 'a card';

  const claim = async (key: string, hint: AccountHint, accountId: string | null) => {
    hide(key);
    setOther(null);
    try {
      const n = hintOf(hint);
      const r = await api<{ moved: number }>('/money/accounts/claim', {
        method: 'POST',
        body: accountId
          ? { hint, accountId }
          : { hint, create: { name: nameFromHint(hint), kind: n.kind === 'card' ? 'card' : 'bank' } },
      });
      await client.sync().catch(() => undefined);
      const name = accountId ? accounts.find((a) => a.id === accountId)?.name : nameFromHint(hint);
      toast({
        title: `${r.moved === 1 ? '1 payment' : `${r.moved} payments`} moved to ${name}`,
        body: 'ORVYN won’t ask about these digits again.',
        tone: 'success',
      });
    } catch {
      show(key);
      toast({ title: 'Couldn’t save that. Try again in a moment.', tone: 'danger' });
    }
  };
  const cash = async (sg: Suggestion, yes: boolean) => {
    const key = `cash:${sg.chargeId}`;
    hide(key);
    try {
      const made = yes
        ? await api<{ id: string }>('/money/cash', {
            method: 'POST',
            body: {
              chargeIds: [sg.chargeId],
              arrivalIds: sg.arrivalId ? [sg.arrivalId] : [],
              expectedMinor: sg.expectedMinor,
            },
          })
        : (await api(`/money/cash/not/${sg.chargeId}`, { method: 'POST' }), null);
      toast({
        title: yes
          ? `Cash from ${nameOf(sg.cardId)}: only the ${formatMoney(sg.costMinor)} counts`
          : 'Kept as a payment',
        tone: 'success',
        ...(made
          ? {
              action: {
                label: 'Undo',
                run: () =>
                  void api(`/money/cash/${made.id}/undo`, { method: 'POST' })
                    .then(() => client.sync().catch(() => undefined))
                    .then(() => reload())
                    .then(() => show(key)),
              },
            }
          : {}),
      });
      await client.sync().catch(() => undefined);
      await reload();
    } catch {
      show(key);
      toast({ title: 'Couldn’t save that. Try again in a moment.', tone: 'danger' });
    }
  };

  const items: React.ReactNode[] = [];
  for (const g of waiting) {
    if (done.has(g.key)) continue;
    const n = hintOf(g.hint);
    const ask = n.app
      ? `Which account do you use ${n.app} with?`
      : `Which account is ${[n.bank, n.kind === 'card' ? 'card' : null, n.last4 ? `··${n.last4}` : null].filter(Boolean).join(' ')}?`;
    const picks = g.choices
      .map((id) => accounts.find((a) => a.id === id))
      .filter((a): a is NonNullable<typeof a> => !!a);
    const rest = accounts.filter((a) => !a.archived && !picks.slice(0, 1).some((p) => p.id === a.id));
    items.push(
      <Need
        key={g.key}
        icon={<HelpCircle size={18} />}
        title={ask}
        sub={
          g.ids.length === 1
            ? `${g.payee}.`
            : `${g.ids.length} payments, ${formatMoney(g.minor)}. Latest ${g.payee}.`
        }
      >
        {picks[0] ? (
          <Btn size="sm" tone="soft" onClick={() => void claim(g.key, g.hint, picks[0]!.id)}>
            {accountLabel(picks[0])}
          </Btn>
        ) : null}
        {other === g.key ? (
          <select
            autoFocus
            aria-label={`Which account for ${nameFromHint(g.hint)}`}
            className="h-8 rounded-[10px] border border-orv-line-strong bg-orv-surface px-2 text-[13px]"
            defaultValue=""
            onChange={(e) => void claim(g.key, g.hint, e.target.value === 'new' ? null : e.target.value)}
            onBlur={() => setOther(null)}
          >
            <option value="" disabled>
              Choose…
            </option>
            {rest.map((a) => (
              <option key={a.id} value={a.id}>
                {accountLabel(a)}
              </option>
            ))}
            <option value="new">Add {nameFromHint(g.hint)}</option>
          </select>
        ) : (
          <Btn size="sm" onClick={() => setOther(g.key)}>
            Another
          </Btn>
        )}
      </Need>,
    );
  }
  for (const sg of suggestions) {
    if (done.has(`cash:${sg.chargeId}`)) continue;
    items.push(
      <Need
        key={sg.chargeId}
        icon={<ArrowRightLeft size={18} />}
        title={`${formatMoney(sg.chargeMinor)} on ${nameOf(sg.cardId)}: cash?`}
        sub={`${formatMoney(sg.expectedMinor)} should reach a bank, cost ${formatMoney(sg.costMinor)}`}
      >
        <Btn size="sm" tone="soft" onClick={() => void cash(sg, true)}>
          Yes, cash
        </Btn>
        <Btn size="sm" onClick={() => void cash(sg, false)}>
          No, I bought something
        </Btn>
      </Need>,
    );
  }
  for (const j of joins) {
    const made = j.others.length + j.maybe.length;
    items.push(
      <Need
        key={`join:${j.bank}`}
        icon={<Combine size={18} />}
        title={`${j.bank} is here ${1 + made} times`}
        sub={`You added one, messages made ${word(made)}`}
      >
        <Btn size="sm" onClick={() => router.push(`/money/same-bank?bank=${encodeURIComponent(j.bank)}`)}>
          Join them
        </Btn>
      </Need>,
    );
  }
  if (!items.length) return null;
  return (
    <Panel title="Needs you" aside={<Pill>{items.length}</Pill>}>
      <div>{items}</div>
    </Panel>
  );
}

function Need({
  icon,
  title,
  sub,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  sub: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={title}
      className="flex gap-3 border-t border-orv-line py-3 first:border-t-0 first:pt-0 animate-[orv-in_.2s_ease-out]"
    >
      <Tile soft="accent">{icon}</Tile>
      <span className="min-w-0 flex-1">
        <span className="block font-medium leading-[1.35]">{title}</span>
        <span className="block text-[13px] text-orv-text2">{sub}</span>
        <span className="mt-2 flex flex-wrap gap-1.5">{children}</span>
      </span>
    </div>
  );
}

// ------------------------------------------------------------------ cards

function OwedOnCards() {
  const s = useStanding();
  const { accounts } = useMoney();
  const acc = (id: string) => accounts.find((a) => a.id === id);
  const cards = s.accounts.filter((a) => a.side === 'card');
  const pooled = new Set(s.pools.flatMap((p) => p.cards));
  const own = cards.filter((c) => !c.borrowed && !pooled.has(c.id));
  const borrowed = cards.filter((c) => c.borrowed);
  if (!cards.length && !s.pools.length) return null;
  const block = (key: string, first: boolean, inner: React.ReactNode, href: string) => (
    <Link
      key={key}
      href={href}
      className={'orv-row-press block py-2.5 text-orv-text ' + (first ? 'pt-0' : 'border-t border-orv-line')}
    >
      {inner}
    </Link>
  );
  let n = 0;
  return (
    <Panel title="What I owe on cards" total={money(s.onCardsMinor)}>
      {s.pools.map((p) => {
        const inst = acc(p.cards[0] ?? '')?.institution;
        const parts = p.cards.map((id, i) => ({
          share: (cards.find((c) => c.id === id)?.nowMinor ?? 0) / Math.max(p.limitMinor, 1),
          colour: i % 2 ? 'var(--orv-chart-cards2)' : 'var(--orv-chart-cards)',
        }));
        const placed = parts.reduce((x, q) => x + q.share, 0);
        const used = (p.usedMinor ?? 0) / Math.max(p.limitMinor, 1);
        if (used > placed) parts.push({ share: used - placed, colour: 'var(--orv-chart-cards)' });
        return block(
          p.id,
          n++ === 0,
          <>
            <div className="mb-2 flex items-center gap-3">
              <Tile colour={bankColour(inst)} bank={inst}>
                {initial(p.name, inst)}
              </Tile>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{p.name}</span>
                <span className="block text-[13px] text-orv-text2">
                  {p.cards.length} card{p.cards.length === 1 ? '' : 's'}, one limit.
                  {p.freeMinor !== null ? ` ${formatMoney(p.freeMinor)} free` : ''}
                </span>
              </span>
              <span className="flex-none text-right">
                <span className="tabular block whitespace-nowrap font-semibold">
                  {p.usedMinor === null ? '—' : money(p.usedMinor)}
                </span>
                <span className="tabular block whitespace-nowrap text-[12px] text-orv-text3">
                  of {formatMoney(p.limitMinor)}
                </span>
              </span>
            </div>
            <Track parts={parts} />
          </>,
          `/money/cards/${p.cards[0] ?? ''}`,
        );
      })}
      {own.map((c) => {
        const a = acc(c.id);
        return block(
          c.id,
          n++ === 0,
          <>
            <div className="mb-2 flex items-center gap-3">
              <Tile colour={bankColour(a?.institution)} bank={a?.institution}>
                {initial(c.name, a?.institution)}
              </Tile>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{a ? accountLabel(a) : c.name}</span>
                <span className="block text-[13px] text-orv-text2">
                  {c.freeMinor !== null ? `${formatMoney(c.freeMinor)} free` : 'Limit not known'}
                </span>
              </span>
              <span className="flex-none text-right">
                <span className="tabular block whitespace-nowrap font-semibold">
                  {c.nowMinor === null ? '—' : money(c.nowMinor)}
                </span>
                {c.limitMinor ? (
                  <span className="tabular block whitespace-nowrap text-[12px] text-orv-text3">
                    of {formatMoney(c.limitMinor)}
                  </span>
                ) : null}
              </span>
            </div>
            <Track
              parts={[
                {
                  share: (c.nowMinor ?? 0) / Math.max(c.limitMinor ?? 1, 1),
                  colour: 'var(--orv-chart-cards)',
                },
              ]}
            />
          </>,
          `/money/cards/${c.id}`,
        );
      })}
      {borrowed.length ? (
        <div className={n ? 'mt-0.5 border-t border-orv-line pt-1' : ''}>
          {borrowed.map((c) => {
            const a = acc(c.id);
            return (
              <Row
                key={c.id}
                href={`/money/cards/${c.id}`}
                tile={
                  <Tile colour={bankColour(a?.institution)} bank={a?.institution}>
                    {initial(c.name, a?.institution)}
                  </Tile>
                }
                title={c.name}
                sub="Borrowed. Only what I used"
                value={c.nowMinor === null ? '—' : money(c.nowMinor)}
              />
            );
          })}
        </div>
      ) : null}
    </Panel>
  );
}

function StableDebt({ costMinor }: { costMinor: number }) {
  const s = useStanding();
  const parts = s.stable.filter((p) => p.amountMinor > 0);
  const total = s.stableDebtMinor;
  const COL = ['var(--orv-chart-part1)', 'var(--orv-chart-part2)', 'var(--orv-chart-part3)'];
  return (
    <Panel
      title="Stable debt"
      aside={
        <Link href="/money/stable" className="text-[13px] font-medium text-orv-accent-ink hover:underline">
          Edit
        </Link>
      }
      sub="What I keep on cards on purpose"
    >
      {parts.length ? (
        <>
          <Track
            height={10}
            parts={parts.map((p, i) => ({ share: p.amountMinor / Math.max(total, 1), colour: COL[i % 3]! }))}
          />
          <div className="h-1.5" />
          <div>
            {parts.map((p) => (
              <Row
                key={p.key}
                tight
                tile={<Tile colour="#5F5E5A">{partInitial(p.name)}</Tile>}
                title={p.name}
                value={money(p.amountMinor)}
              />
            ))}
          </div>
          {costMinor > 0 ? (
            <p className="mt-2 border-t border-orv-line pt-3 text-[13px] text-orv-text2">
              Keeping it cost{' '}
              <strong className="font-semibold text-orv-text">{formatMoney(costMinor)}</strong> this month,{' '}
              {((costMinor / Math.max(total, 1)) * 100).toFixed(1)}% of it. At this pace that’s about{' '}
              {formatMoney(Math.round((costMinor * 12) / 10_000) * 10_000)} a year.{' '}
              <Link href="/money/cost" className="font-medium text-orv-accent-ink hover:underline">
                See the cost
              </Link>
            </p>
          ) : null}
        </>
      ) : (
        <p className="text-[13px] text-orv-text2">
          Nothing yet. If you keep some debt on cards on purpose, name it here and In hand leaves it alone.
        </p>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ why it changed

function WhyItChanged() {
  const input = useStandingInput();
  const s = useStanding();
  const { days, accounts, pools } = useMoney();
  const today = dayIn(new Date());
  const thisMonth = today.slice(0, 7);
  const months = useMemo(() => {
    const out = [thisMonth];
    const first = days[0]?.day.slice(0, 7);
    let m = thisMonth;
    for (let i = 0; i < 11 && first && m > first; i++) {
      const [y, mo] = m.split('-').map(Number) as [number, number];
      m = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
      out.push(m);
    }
    return out;
  }, [days, thisMonth]);
  const [month, setMonth] = useState(thisMonth);
  const why = useMemo(() => {
    if (!s.anyKnown) return null;
    const dayOf = (iso: string) => dayIn(new Date(iso));
    const kept = new Map(days.map((d) => [d.day, d.corrected as unknown as DayFigures]));
    const fig = (day: string) =>
      (day < today ? kept.get(day) : undefined) ??
      dayFigures(
        { ...input, asOf: day >= today ? input.asOf : new Date(`${day}T23:59:59`).toISOString() },
        day,
        dayOf,
      );
    const start = addDays(`${month}-01`, -1);
    const last = month === thisMonth ? today : addDays(`${nextMonthOf(month)}-01`, -1);
    const between: DayFigures[] = [];
    for (let d = `${month}-01`; d <= last; d = addDays(d, 1)) between.push(fig(d));
    const from = fig(start);
    const to = between[between.length - 1] ?? from;
    return { start, last, w: whyChanged(from, to, between) };
  }, [s.anyKnown, days, input, month, thisMonth, today]);
  if (!why) return null;
  const { w } = why;
  const steps: { label: string; delta: number; colour: string; bad?: boolean }[] = [
    { label: 'Came in', delta: w.cameInMinor, colour: 'var(--orv-chart-mine)' },
    { label: 'Spent', delta: -w.spentMinor, colour: 'var(--orv-chart-cards)' },
  ];
  if (w.costMinor)
    steps.push({ label: 'Cost of cash from cards', delta: -w.costMinor, colour: 'var(--orv-chart-cards)' });
  if (w.lentMinor)
    steps.push({ label: 'Lent or paid for others', delta: -w.lentMinor, colour: 'var(--orv-chart-cards)' });
  if (w.stableChangeMinor)
    steps.push({ label: 'Stable debt moved', delta: w.stableChangeMinor, colour: 'var(--orv-chart-past)' });
  if (w.notExplainedMinor)
    steps.push({
      label: 'Not explained',
      delta: w.notExplainedMinor,
      colour: 'var(--orv-chart-bad)',
      bad: true,
    });
  // a waterfall on one scale that holds every running total
  const runs = [w.fromMinor];
  for (const st of steps) runs.push(runs[runs.length - 1]! + st.delta);
  const lo = Math.min(0, ...runs);
  const hi = Math.max(1, ...runs);
  const x = (v: number) => ((v - lo) / (hi - lo)) * 100;
  const bars: {
    label: string;
    from: number;
    to: number;
    colour: string;
    value: string;
    bad?: boolean;
    strong?: boolean;
  }[] = [
    {
      label: `On ${shortDay(why.start)}`,
      from: 0,
      to: w.fromMinor,
      colour: 'var(--orv-chart-past)',
      value: money(w.fromMinor),
    },
  ];
  let run = w.fromMinor;
  for (const st of steps) {
    bars.push({
      label: st.label,
      from: run,
      to: run + st.delta,
      colour: st.colour,
      value: signedMoney(st.delta),
      bad: st.bad,
    });
    run += st.delta;
  }
  bars.push({
    label: month === thisMonth ? 'Now' : `On ${shortDay(why.last)}`,
    from: 0,
    to: w.toMinor,
    colour: 'var(--orv-chart-hand)',
    value: money(w.toMinor),
    strong: true,
  });
  // the biggest move ORVYN couldn't explain this month, to go and find
  const lost = s.notExplained
    .filter((n) => dayIn(new Date(n.at)).slice(0, 7) === month)
    .sort((a, b) => Math.abs(b.amountMinor) - Math.abs(a.amountMinor))[0];
  const lostName = lost
    ? (accounts.find((a) => a.id === lost.id)?.name ??
      pools.find((p) => p.id === lost.id)?.name ??
      'an account')
    : '';
  const lostDay = lost ? dayIn(new Date(lost.at)) : '';
  return (
    <Panel
      title="Why it changed"
      aside={
        <label className="relative inline-flex h-8 items-center gap-[7px] rounded-[10px] px-1.5 text-[13px] font-medium text-orv-text2 hover:bg-orv-fill">
          {monthWord(month)}
          <ChevronDown size={14} aria-hidden />
          <select
            aria-label="Month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="absolute inset-0 cursor-pointer opacity-0"
          >
            {months.map((m) => (
              <option key={m} value={m}>
                {monthWord(m)}
              </option>
            ))}
          </select>
        </label>
      }
    >
      <div
        className="flex flex-col gap-2.5"
        role="list"
        aria-label={`Why In hand changed in ${monthWord(month)}`}
      >
        {bars.map((b) => {
          const a = Math.min(x(b.from), x(b.to));
          const width = Math.max(Math.abs(x(b.to) - x(b.from)), b.to === b.from ? 0 : 0.8);
          return (
            <div
              role="listitem"
              key={b.label}
              className="grid grid-cols-[96px_minmax(0,1fr)_72px] items-center gap-2.5 text-[13px] leading-[1.3]"
            >
              <span className={b.strong ? 'font-semibold' : 'text-orv-text2'}>{b.label}</span>
              <span className="relative h-4 rounded-[4px] bg-orv-sunken">
                <span
                  className="absolute inset-y-0 rounded-[4px] transition-[left,width] duration-500"
                  style={{ left: `${a}%`, width: `${width}%`, background: b.colour }}
                />
              </span>
              <span
                className={
                  'tabular whitespace-nowrap text-right font-semibold' + (b.bad ? ' text-orv-danger' : '')
                }
              >
                {b.value}
              </span>
            </div>
          );
        })}
      </div>
      {lost ? (
        <div className="mt-4 flex items-center gap-2.5 border-t border-orv-line pt-3">
          <span className="flex-1 text-[13px] text-orv-text2">
            {formatMoney(Math.abs(lost.amountMinor))} {lost.amountMinor < 0 ? 'left' : 'came into'} {lostName}{' '}
            on {shortDay(lostDay)} with no message
          </span>
          <BtnLink size="sm" href={`/money?view=history&day=${lostDay}`}>
            Find it
          </BtnLink>
        </div>
      ) : null}
    </Panel>
  );
}

const nextMonthOf = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
};

// ------------------------------------------------------------------ card dues

function CardDues({ dues }: { dues: NonNullable<ReturnType<typeof useCards>['data']>['dues'] }) {
  const today = dayIn(new Date());
  const list = dues.dues.filter((d) => d.leftMinor > 0);
  if (!list.length) return null;
  const left = (d: string) =>
    Math.round((Date.parse(`${d}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  const n = list.length;
  const plan = dues.plan[0];
  return (
    <Panel title="Card dues, next 30 days" total={money(dues.totalMinor)}>
      <div>
        {list.map((d) => {
          const k = left(d.dueOn);
          const soon = k <= 7;
          return (
            <Row
              key={d.id}
              href={`/money/cards/${d.id}`}
              tile={
                <Tile soft={soon ? 'warning' : 'neutral'}>
                  <Clock3 size={18} />
                </Tile>
              }
              title={d.name}
              sub={`Due ${weekDay(d.dueOn)}`}
              value={money(d.leftMinor)}
              note={k <= 0 ? 'today' : k === 1 ? 'tomorrow' : `${k} days`}
              noteTone={soon ? 'warning' : 'muted'}
            />
          );
        })}
      </div>
      <Note className="mt-2">
        {dues.shortMinor > 0 ? (
          <>
            <strong className="font-semibold text-orv-text">
              You’re {formatMoney(dues.shortMinor)} short of{' '}
              {n === 1 ? 'it' : n === 2 ? 'both' : `all ${word(n)}`}.
            </strong>{' '}
            {plan
              ? `Cheapest way: take ${rupees(plan.amountMinor)} from ${plan.name}.${plan.costMinor !== null ? ` It costs ${rupees(plan.costMinor)}.` : ''}`
              : 'No card has enough limit free to cover it.'}
            {plan ? (
              <div className="mt-2.5">
                <BtnLink
                  size="sm"
                  href={`/money/cash?card=${plan.cardId}&amount=${Math.ceil(plan.amountMinor / 100) * 100}`}
                >
                  Plan it
                </BtnLink>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <strong className="font-semibold text-orv-text">
              Your money covers {n === 1 ? 'it' : `all ${word(n)}`}.
            </strong>{' '}
            Nothing to plan.
          </>
        )}
      </Note>
    </Panel>
  );
}
