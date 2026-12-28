'use client';

/**
 * Check balances and Is this the same bank? (spec 0034 §2, §3; the Money redesign, "Check" and "SameBank").
 *
 * Check: every account, what's on the way and every card or shared limit, filled in with what ORVYN says. Change
 * only what's wrong; the difference shows per line and In hand moves while typing. "All correct, save" writes each
 * figure as "You checked, now". A difference is kept as "not explained": payments are never changed to fit.
 *
 * Same bank: the accounts that look like one, the one to keep, the ones that aren't it, and what joining does.
 */
import { formatMoney, type JoinPreview, type JoinResult, MONEY_POINT } from '@orvyn/contracts';
import { type BalancePoint, suggestJoins } from '@orvyn/money';
import { Check, Copy, Landmark } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { api } from '@/lib/api';
import { useMoney } from '@/lib/money';
import { useSync } from '@/lib/sync';
import { accountLabel } from './money-accounts';
import { toMinor } from './money-extras';
import { bankColour, Btn, money, Panel, Row, SubHeader, Tile } from './money-kit';
import { howKnown, useStanding } from './money-now';
import { initial } from './money-now-page';

const rupeesText = (minor: number) => (minor / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });

type Line = {
  key: string;
  label: string;
  sub: string;
  tile: { colour: string; mark: string; bank?: string | null };
  nowMinor: number | null;
  accountId?: string;
  poolId?: string;
  /** on the way can't be typed: it follows the cash from cards */
  fixed?: boolean;
};

export function CheckPage() {
  const s0 = useStanding();
  const { accounts, put, drop, ready, groups, transactions } = useMoney();
  const toast = useToast();
  const router = useRouter();
  const now = Date.now();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const untouched = !Object.keys(typed).length;
  // the figures to start from hold still once typing starts; until then an account that has just arrived joins in
  const [base, setBase] = useState<typeof s0 | null>(null);
  useEffect(() => {
    if (ready && (!base || untouched)) setBase(s0);
  }, [ready, base, untouched, s0]);
  const b = base ?? s0;
  const accOf = (id: string) => accounts.find((a) => a.id === id);
  const mine = useMemo<Line[]>(() => {
    const out: Line[] = [];
    for (const a of b.accounts) {
      if (a.side !== 'mine' || a.borrowed) continue;
      const acc = accOf(a.id);
      if (!acc || acc.archived) continue;
      const cash = acc.kind === 'cash';
      out.push({
        key: a.id,
        label: accountLabel(acc),
        sub: a.nowMinor === null ? 'Not known yet' : howKnown(a.known, now),
        tile: {
          bank: acc.institution,
          colour: cash ? '#0B6E49' : bankColour(acc.institution, acc.kind),
          mark: cash ? '₹' : initial(acc.name, acc.institution),
        },
        nowMinor: a.nowMinor,
        accountId: a.id,
      });
    }
    out.sort((x, y) => (y.nowMinor ?? -1) - (x.nowMinor ?? -1));
    if (b.onTheWayMinor > 0) {
      const g = groups.find((x) => x.id === b.onTheWay[0]?.id);
      const charge = transactions.find((t) => g?.chargeIds.includes(t.id));
      out.push({
        key: 'on-the-way',
        label: 'On the way',
        sub: `From ${accOf(charge?.accountId ?? '')?.name ?? 'a card'}`,
        tile: { colour: 'var(--orv-accent-fill)', mark: '→' },
        nowMinor: b.onTheWayMinor,
        fixed: true,
      });
    }
    return out;
  }, [base, accounts.length]);
  const owed = useMemo<Line[]>(() => {
    const out: Line[] = [];
    for (const p of b.pools) {
      const first = accOf(p.cards[0] ?? '');
      out.push({
        key: p.id,
        label: `${p.name}, ${p.cards.length} card${p.cards.length === 1 ? '' : 's'}`,
        sub:
          p.freeMinor === null
            ? 'Limit left not known'
            : `Limit left ${formatMoney(Math.max(0, p.freeMinor))}`,
        tile: {
          bank: first?.institution,
          colour: bankColour(first?.institution, 'card'),
          mark: initial(p.name, first?.institution),
        },
        nowMinor: p.usedMinor,
        poolId: p.id,
      });
    }
    for (const a of b.accounts) {
      if (a.side === 'mine' || a.poolId) continue;
      const acc = accOf(a.id);
      if (!acc || acc.archived) continue;
      out.push({
        key: a.id,
        label: accountLabel(acc),
        sub: a.borrowed
          ? 'Only what I used'
          : a.freeMinor !== null
            ? `Limit left ${formatMoney(Math.max(0, a.freeMinor))}`
            : a.side === 'loan'
              ? 'Owed on it'
              : 'Used on it',
        tile: {
          bank: acc.institution,
          colour: bankColour(acc.institution, 'card'),
          mark: initial(acc.name, acc.institution),
        },
        nowMinor: a.nowMinor,
        accountId: a.id,
      });
    }
    return out;
  }, [base, accounts.length]);
  const all = [...mine, ...owed].filter((l) => !l.fixed);
  const changed = all.filter(
    (l) =>
      typed[l.key] !== undefined && toMinor(typed[l.key]!) !== null && toMinor(typed[l.key]!) !== l.nowMinor,
  );
  const at = useMemo(() => new Date().toISOString(), [typed]);
  const extra = useMemo<BalancePoint[]>(
    () =>
      changed.map((l) => ({
        accountId: l.accountId ?? null,
        poolId: l.poolId ?? null,
        at,
        kind: 'balance' as const,
        amountMinor: toMinor(typed[l.key]!)!,
        source: 'person',
      })),
    [JSON.stringify(typed), at],
  );
  const live = useStanding(extra);
  const save = async () => {
    const when = new Date().toISOString();
    const made: string[] = [];
    for (const l of all) {
      const m = typed[l.key] !== undefined ? toMinor(typed[l.key]!) : l.nowMinor;
      if (m === null) continue;
      made.push(
        await put(MONEY_POINT, null, {
          accountId: l.accountId ?? null,
          poolId: l.poolId ?? null,
          at: when,
          kind: 'balance',
          amountMinor: m,
          source: 'person',
        }),
      );
    }
    toast({
      title: changed.length
        ? `${changed.length} figure${changed.length === 1 ? '' : 's'} corrected`
        : 'All checked',
      body: 'Saved as today’s snapshot',
      tone: 'success',
      action: { label: 'Undo', run: () => void Promise.all(made.map((id) => drop(MONEY_POINT, id))) },
    });
    router.push('/money');
  };
  const copy = async () => {
    const rows = [
      ['Account', 'ORVYN says', 'It really is'],
      ...[...mine, ...owed].map((l) => [
        l.label,
        l.nowMinor === null ? '' : rupeesText(l.nowMinor),
        typed[l.key] ?? (l.nowMinor === null ? '' : rupeesText(l.nowMinor)),
      ]),
    ];
    await navigator.clipboard.writeText(rows.map((r) => r.join('\t')).join('\n'));
    toast({ title: 'Copied', body: 'Paste it into a sheet.' });
  };
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  const table = (title: string, lines: Line[], first: string) => (
    <>
      <h2 className="mt-1 mb-3 text-[16px] font-semibold first:mt-0">{title}</h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] border-separate border-spacing-0">
          <thead>
            <tr className="text-left text-[12px] text-orv-text2">
              <th scope="col" className="px-2.5 py-2 font-medium">
                {first}
              </th>
              <th scope="col" className="w-[120px] px-2.5 py-2 text-right font-medium">
                ORVYN says
              </th>
              <th scope="col" className="w-[140px] px-2.5 py-2 text-right font-medium">
                It really is
              </th>
              <th scope="col" className="w-[130px] px-2.5 py-2 text-right font-medium">
                Difference
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const v = typed[l.key] ?? (l.nowMinor === null ? '' : rupeesText(l.nowMinor));
              const m = toMinor(v);
              const diff = m !== null && l.nowMinor !== null ? m - l.nowMinor : null;
              return (
                <tr key={l.key} className="[&>*]:border-t [&>*]:border-orv-line">
                  <th scope="row" className="px-2.5 py-2 text-left font-normal">
                    <span className="flex items-center gap-3">
                      <Tile colour={l.tile.colour} bank={l.tile.bank}>
                        {l.tile.mark}
                      </Tile>
                      <span className="min-w-0">
                        <span className="block truncate text-[14px] font-medium">{l.label}</span>
                        <span className="block truncate text-[12px] text-orv-text2">{l.sub}</span>
                      </span>
                    </span>
                  </th>
                  <td className="tabular px-2.5 py-2 text-right text-[14px] text-orv-text2">
                    {l.nowMinor === null ? '—' : money(l.nowMinor)}
                  </td>
                  <td className="px-2.5 py-2 text-right">
                    <input
                      aria-label={`${l.label}: it really is`}
                      inputMode="decimal"
                      value={v}
                      placeholder="—"
                      disabled={l.fixed}
                      onChange={(e) => setTyped((t) => ({ ...t, [l.key]: e.target.value }))}
                      className={
                        'tabular h-10 w-[116px] rounded-[12px] border bg-orv-field px-3 text-right text-[15px] font-semibold outline-none transition-colors focus:border-orv-accent-fill disabled:opacity-70 ' +
                        (diff ? 'border-orv-warning' : 'border-orv-line-strong')
                      }
                    />
                  </td>
                  <td className="tabular px-2.5 py-2 text-right text-[14px] font-semibold" aria-live="polite">
                    {l.nowMinor === null && m === null ? (
                      <span className="font-normal text-orv-text3">—</span>
                    ) : diff === 0 || (diff === null && m !== null && l.nowMinor === null) ? (
                      l.nowMinor === null ? (
                        <span className="text-orv-accent-ink">New</span>
                      ) : (
                        <span className="text-orv-success">Matches</span>
                      )
                    ) : diff !== null ? (
                      <span className="text-orv-warning">
                        {diff > 0 ? '+' : '−'}
                        {formatMoney(Math.abs(diff))}
                      </span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );

  return (
    <>
      <SubHeader
        title="Check balances"
        sub={`${today}. Everything is filled in. Change only what’s wrong.`}
        actions={
          <Btn onClick={() => void copy()}>
            <Copy size={16} aria-hidden />
            Copy to a sheet
          </Btn>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel>
          {mine.length ? table('My money', mine, 'Account') : null}
          {owed.length ? (
            <div className={mine.length ? 'mt-6' : ''}>{table('What I owe on cards', owed, 'Card')}</div>
          ) : null}
          {!mine.length && !owed.length && ready ? (
            <p className="text-[13px] text-orv-text2">
              Add your bank accounts and cards first, on Accounts and Cards.
            </p>
          ) : null}
        </Panel>
        <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-6">
          <Panel>
            <span className="block text-[14px] text-orv-text2">{live.short ? 'Short' : 'In hand'}</span>
            <span
              aria-live="polite"
              aria-label={`In hand while checking: ${money(live.inHandMinor)}`}
              className={
                'tabular block text-[44px] leading-[1.1] font-semibold tracking-[-0.035em] ' +
                (live.short ? 'text-orv-danger' : '')
              }
            >
              {money(live.inHandMinor)}
            </span>
            <span className="mt-1 block text-[13px] text-orv-text2">
              {changed.length
                ? `${live.inHandMinor >= b.inHandMinor ? '+' : '−'}${formatMoney(Math.abs(live.inHandMinor - b.inHandMinor))} against what ORVYN worked out`
                : 'Same as ORVYN worked out.'}
            </span>
            <div className="mt-4">
              <Row tight title="My money" value={money(live.myMoneyMinor)} />
              <Row tight title="On cards" value={money(live.onCardsMinor)} />
              <Row tight title="Net debt" value={money(Math.max(0, live.onCardsMinor - live.myMoneyMinor))} />
              <Row tight title="Stable debt" value={money(live.stableDebtMinor)} />
            </div>
            <Btn
              tone="primary"
              size="lg"
              className="mt-4 w-full"
              disabled={!all.length}
              onClick={() => void save()}
            >
              <Check size={18} aria-hidden />
              {changed.length
                ? `Save ${changed.length} correction${changed.length === 1 ? '' : 's'}`
                : 'All correct, save'}
            </Btn>
            <p className="mt-2.5 text-[12px] text-orv-text2">
              Saved as today’s snapshot. You can change it later.
            </p>
          </Panel>
          <Panel title="If something is off">
            <p className="text-[13px] leading-[1.55] text-orv-text2">
              The difference is kept as “not explained” on today, until a statement or you say what it was.
              ORVYN never changes your payments to make the sum work.
            </p>
          </Panel>
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ is this the same bank?

export function SameBankPage() {
  const { accounts, transactions, ready } = useMoney();
  const s = useStanding();
  const { client } = useSync();
  const toast = useToast();
  const router = useRouter();
  const asked = useSearchParams().get('bank');
  const count = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of transactions) if (t.accountId) m.set(t.accountId, (m.get(t.accountId) ?? 0) + 1);
    return m;
  }, [transactions]);
  const suggestions = useMemo(() => suggestJoins(accounts, (id) => count.get(id) ?? 0), [accounts, count]);
  const start = suggestions.find((x) => x.bank.toLowerCase() === asked?.toLowerCase()) ?? suggestions[0];
  const group = start ? [start.keep, ...start.others, ...start.maybe] : [];
  const [keep, setKeep] = useState<string | null>(null);
  const [notThis, setNotThis] = useState<string[]>([]);
  const [preview, setPreview] = useState<JoinPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const k = keep ?? start?.keep ?? '';
  const others = group.filter((id) => id !== k && !notThis.includes(id));
  useEffect(() => {
    if (start && !notThis.length) setNotThis(start.maybe);
  }, [start?.bank]);
  useEffect(() => {
    setPreview(null);
    if (!others.length) return;
    let alive = true;
    const t = setTimeout(() => {
      void api<JoinPreview>('/money/accounts/join/preview', { method: 'POST', body: { keep: k, others } })
        .then((p) => alive && setPreview(p))
        .catch(() => undefined);
    }, 120);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [k, others.join()]);
  const join = async () => {
    setBusy(true);
    try {
      const r = await api<JoinResult>('/money/accounts/join', { method: 'POST', body: { keep: k, others } });
      await client.sync().catch(() => undefined);
      toast({
        title: `Joined into ${accounts.find((a) => a.id === k)?.name ?? 'one account'}`,
        body: `${r.moving} payments moved${r.doubles ? `, ${r.doubles} counted twice now once` : ''}.`,
        tone: 'success',
        action: {
          label: 'Undo',
          run: () =>
            void api(`/money/accounts/joins/${r.id}/undo`, { method: 'POST' }).then(() => client.sync()),
        },
      });
      router.push(`/money?view=accounts&account=${k}`);
    } catch {
      toast({ title: 'Couldn’t join them. Nothing changed.', tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  const kept = accounts.find((a) => a.id === k);
  const words = (id: string) => {
    const a = accounts.find((x) => x.id === id)!;
    const ka = kept;
    if (id === k) return a.last4 ? `You added it, ends ${a.last4}` : 'The one to keep';
    if (a.kind === 'upi')
      return `An app, not an account. Its payments also show in ${ka?.institution ?? 'the bank'}.`;
    if (a.kind === 'card')
      return `A card. Its payments leave ${ka?.name ?? 'the bank'} at the same minute if it’s your debit card.`;
    if (a.last4 && a.last4 === ka?.last4) return 'Same digits. A message made it before ORVYN knew.';
    if (a.last4 && ka?.last4 && ka.last4.endsWith(a.last4))
      return 'Same digits, shorter. The bank’s SMS prints fewer.';
    return 'Made from a message, with the same bank name.';
  };
  const balance = s.accounts.find((a) => a.id === k);
  const remembers = [
    ...new Set(
      [
        kept?.last4,
        ...group
          .filter((id) => others.includes(id))
          .map((id) => accounts.find((a) => a.id === id)?.last4 ?? accounts.find((a) => a.id === id)?.name),
      ].filter(Boolean),
    ),
  ];

  if (!ready) return <SubHeader title="Is this the same bank?" back="/money?view=accounts" />;
  if (!start)
    return (
      <>
        <SubHeader title="Is this the same bank?" back="/money?view=accounts" />
        <Panel>
          <p className="text-[13px] text-orv-text2">
            Nothing looks doubled. When a message makes a second account for a bank you have, it shows here.
          </p>
        </Panel>
      </>
    );
  const n = group.length;
  return (
    <>
      <SubHeader
        title="Is this the same bank?"
        back="/money?view=accounts"
        sub={`ORVYN found ${n === 2 ? 'two' : n === 3 ? 'three' : n === 4 ? 'four' : n} ${start.bank} accounts`}
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel
          title="These are one account"
          sub={`You made one. The other${n > 2 ? 's' : ''} came from messages.`}
        >
          <div className="flex flex-col gap-2">
            {group.map((id) => {
              const a = accounts.find((x) => x.id === id);
              if (!a) return null;
              const isKeep = id === k;
              const out = notThis.includes(id);
              return (
                <div
                  key={id}
                  className={
                    'flex min-w-0 items-center gap-3 rounded-[14px] border px-3.5 py-3 transition-[background,border-color,opacity] ' +
                    (isKeep
                      ? 'border-orv-accent-fill bg-orv-accent-soft'
                      : 'border-orv-line hover:border-orv-line-strong') +
                    (out ? ' opacity-55' : '')
                  }
                >
                  <Tile
                    colour={a.kind === 'upi' ? '#5F5E5A' : bankColour(a.institution, a.kind)}
                    bank={a.institution}
                  >
                    {a.kind === 'upi' ? '?' : initial(a.name, a.institution)}
                  </Tile>
                  {!isKeep && !out && a.kind !== 'upi' ? (
                    // the row itself picks which one to keep, the way the design reads: no extra button
                    <button
                      type="button"
                      onClick={() => setKeep(id)}
                      title="Keep this one instead"
                      className="min-w-0 flex-1 text-left"
                    >
                      <span className="block truncate font-medium">{accountLabel(a)}</span>
                      <span className="block text-[13px] text-orv-text2">{words(id)}</span>
                      <span className="sr-only">. Keep this one instead</span>
                    </button>
                  ) : (
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{accountLabel(a)}</span>
                      <span className="block text-[13px] text-orv-text2">{words(id)}</span>
                    </span>
                  )}
                  <span className="tabular hidden text-[13px] text-orv-text2 sm:inline">
                    {count.get(id) ?? 0} payments
                  </span>
                  {isKeep ? (
                    <span className="rounded-full bg-orv-surface px-2.5 py-1 text-[12px] font-medium text-orv-accent-ink">
                      Keep this one
                    </span>
                  ) : out ? (
                    <Btn size="sm" onClick={() => setNotThis((x) => x.filter((y) => y !== id))}>
                      It is
                    </Btn>
                  ) : (
                    <Btn size="sm" onClick={() => setNotThis((x) => [...x, id])}>
                      Not this
                    </Btn>
                  )}
                </div>
              );
            })}
          </div>
        </Panel>
        <Panel title="After joining">
          <Row
            tile={
              <Tile soft="neutral">
                <Landmark size={17} />
              </Tile>
            }
            title={`One ${kept?.name ?? start.bank} account`}
            sub={
              remembers.length
                ? `It remembers ${remembers.map((r) => (/^\d+$/.test(String(r)) ? `··${r}` : r)).join(', ')}`
                : undefined
            }
            value={String(
              (count.get(k) ?? 0) +
                others.reduce((a2, id) => a2 + (count.get(id) ?? 0), 0) -
                (preview?.doubles ?? 0),
            )}
            note="payments"
            noteTone="muted"
          />
          <Row
            tile={
              <Tile soft="neutral">
                <Copy size={17} />
              </Tile>
            }
            title={
              preview
                ? preview.doubles
                  ? `${preview.doubles} payments were counted twice`
                  : 'Nothing was counted twice'
                : others.length
                  ? 'Working out what moves…'
                  : 'Tick at least one to join'
            }
            sub={preview?.doubles ? 'Same amount and time, seen in two accounts' : undefined}
            value={preview?.doubles ? `−${formatMoney(preview.doublesMinor)}` : undefined}
            valueTone="success"
            note={preview?.doubles ? 'off spending' : undefined}
            noteTone="muted"
          />
          {balance?.nowMinor !== null && balance?.nowMinor !== undefined ? (
            <Row
              tile={
                <Tile soft="success">
                  <Check size={17} />
                </Tile>
              }
              title="Balance stays as the bank says"
              sub={howKnown(balance.known)}
              value={money(balance.nowMinor)}
            />
          ) : null}
          <Btn
            tone="primary"
            size="lg"
            className="mt-4 w-full"
            busy={busy}
            disabled={!others.length}
            onClick={() => void join()}
          >
            Join into one account
          </Btn>
          <p className="mt-3 text-[12px] text-orv-text2">
            You can undo this for 30 days. From now on ORVYN asks instead of making a new account.
          </p>
        </Panel>
      </div>
    </>
  );
}
