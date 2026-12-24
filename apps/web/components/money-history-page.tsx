'use client';

/**
 * History (spec 0034 §8; the Money redesign, "History"): the year as net debt against stable debt (in hand where net
 * debt is under it, short where it's over), every day with its figures and what happened, and one day account by
 * account against the day before, with why In hand moved. Days are kept each night and corrected after an import;
 * today is worked out live and still open.
 */
import { formatMoney, type MoneyDay } from '@orvyn/contracts';
import { dayFigures, type DayFigures, whyChanged } from '@orvyn/money';
import { ChevronRight, FileDown } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useMemo, useRef, useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { useMoney } from '@/lib/money';
import { dayIn, zone } from './money-bits';
import { initial } from './money-now-page';
import { bankColour, Btn, money, MoneySkeleton, Panel, Pill, Tile } from './money-kit';
import { useStandingInput } from './money-now';

type Fig = Pick<
  DayFigures,
  | 'day'
  | 'inHandMinor'
  | 'myMoneyMinor'
  | 'onCardsMinor'
  | 'stableDebtMinor'
  | 'accounts'
  | 'pools'
  | 'cameInMinor'
  | 'spentMinor'
  | 'costMinor'
  | 'lentMinor'
  | 'notExplainedMinor'
>;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dShort = (d: string) =>
  new Date(`${d}T12:00:00Z`)
    .toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .replace(',', '');
const dLong = (d: string) =>
  new Date(`${d}T12:00:00Z`)
    .toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    .replace(',', '');
const lakh = (minor: number) => {
  const r = minor / 100;
  return Math.abs(r) >= 1_00_000
    ? `${(r / 1_00_000).toLocaleString('en-IN', { maximumFractionDigits: 1 })}L`
    : `₹${Math.round(r / 1000)}k`;
};
const net = (f: Fig) => f.onCardsMinor - f.myMoneyMinor;

export function HistoryPage() {
  const { days, transactions, accounts, groups, ready } = useMoney();
  const input = useStandingInput();
  const tz = zone();
  const today = dayIn(new Date(), tz);
  const toast = useToast();
  const dayOf = useMemo(() => {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return (iso: string) => f.format(new Date(iso));
  }, [tz]);
  // every kept day (as corrected), and today worked out live
  const figs = useMemo<Fig[]>(() => {
    const kept = days
      .filter((d: MoneyDay) => d.day < today)
      .map((d) => ({ ...(d.corrected as unknown as Fig), day: d.day }));
    const live = dayFigures(input, today, dayOf) as Fig;
    return [...kept, live];
  }, [days, input, today, dayOf]);
  const years = [...new Set(figs.map((f) => f.day.slice(0, 4)))].sort();
  const [year, setYear] = useState(today.slice(0, 4));
  const inYear = figs.filter((f) => f.day.startsWith(year));
  const [picked, setPicked] = useState(today);
  const pickedIdx = figs.findIndex((f) => f.day === picked);
  const sel = figs[pickedIdx] ?? figs.at(-1)!;
  const prev = pickedIdx > 0 ? figs[pickedIdx - 1] : undefined;

  // what happened on a day, in a few words
  const happened = useMemo(() => {
    const by = new Map<string, string[]>();
    const add = (d: string, w: string) => by.set(d, [...(by.get(d) ?? []), w]);
    const name = (id: string | null) => {
      const a = accounts.find((x) => x.id === id);
      return a ? (a.kind === 'card' ? a.name : (a.institution ?? a.name)) : 'a card';
    };
    for (const g of groups.filter((x) => x.state !== 'cancelled')) {
      const ch = transactions.filter((t) => g.chargeIds.includes(t.id));
      const amt = ch.reduce((a, t) => a + t.amountMinor, 0);
      add(
        dayOf(g.chargedAt),
        `Took ${formatMoney(amt)} from ${name(ch[0]?.accountId ?? null)}, cost ${formatMoney(Math.max(0, amt - g.expectedMinor))}`,
      );
    }
    for (const t of transactions) {
      if (t.groupId) continue;
      const to = accounts.find((a) => a.id === t.toAccountId);
      if (to?.kind === 'card') add(dayOf(t.occurredAt), `Paid ${to.name} ${formatMoney(t.amountMinor)}`);
      else if (to) add(dayOf(t.occurredAt), `Moved ${formatMoney(t.amountMinor)} from ${name(t.accountId)}`);
    }
    return by;
  }, [groups, transactions, accounts, dayOf]);
  const spentWords = useMemo(() => {
    const by = new Map<string, Map<string, number>>();
    for (const t of transactions) {
      if (t.direction !== 'debit' || t.transfer || t.toAccountId || t.groupId || !t.counted) continue;
      const d = dayOf(t.occurredAt);
      const m = by.get(d) ?? new Map<string, number>();
      const k = (t.merchant || t.title || 'a payment').trim();
      m.set(k, (m.get(k) ?? 0) + t.amountMinor);
      by.set(d, m);
    }
    return by;
  }, [transactions, dayOf]);
  const words = (f: Fig) => {
    const w = happened.get(f.day);
    if (w?.length) return w.slice(0, 2).join('. ');
    const s = spentWords.get(f.day);
    if (s?.size)
      return [...s]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([k]) => k)
        .join(', ');
    return f.cameInMinor ? `${formatMoney(f.cameInMinor)} came in` : '';
  };
  // only the days something happened, newest first: a quiet day says nothing the day before didn't
  const [more, setMore] = useState(0);
  const busy = useMemo(
    () =>
      [...figs].reverse().filter((f, i, all) => {
        const before = all[i + 1];
        return (
          f.day === today ||
          f.day === picked ||
          !before ||
          f.inHandMinor !== before.inHandMinor ||
          !!f.notExplainedMinor ||
          !!happened.get(f.day)?.length
        );
      }),
    [figs, today, picked, happened],
  );
  const rows = busy.slice(0, 12 + more);
  const exportCsv = () => {
    const lines = [
      ['Day', 'My money', 'On cards', 'In hand', 'Stable debt', 'Not explained'],
      ...[...figs].map((f) => [
        f.day,
        f.myMoneyMinor / 100,
        f.onCardsMinor / 100,
        f.inHandMinor / 100,
        f.stableDebtMinor / 100,
        f.notExplainedMinor / 100,
      ]),
    ];
    const url = URL.createObjectURL(
      new Blob([lines.map((l) => l.join(',')).join('\n')], { type: 'text/csv' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = `orvyn-days-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: `${figs.length} days saved`, body: 'A CSV that opens in any spreadsheet.' });
  };

  const why = prev ? whyChanged(prev as DayFigures, sel as DayFigures, [sel as DayFigures]) : null;
  const where = useMemo(() => {
    const list: {
      key: string;
      name: string;
      was: number | null;
      now: number | null;
      owed: boolean;
      href: string | null;
      tile: { colour: string; mark: string; bank?: string | null } | null;
    }[] = [];
    const tileOf = (a: (typeof accounts)[number] | undefined) =>
      a
        ? {
            bank: a.institution,
            colour: a.kind === 'cash' ? '#0B6E49' : bankColour(a.institution, a.kind),
            mark: a.kind === 'cash' ? '₹' : initial(a.name, a.institution),
          }
        : null;
    const hrefOf = (a: (typeof accounts)[number] | undefined) =>
      !a ? null : a.kind === 'card' ? `/money/cards/${a.id}` : `/money?view=accounts&account=${a.id}`;
    for (const a of sel.accounts ?? []) {
      if (a.side === 'loan') continue;
      const p = prev?.accounts?.find((x) => x.id === a.id);
      const owed = a.side === 'card';
      const acc = accounts.find((x) => x.id === a.id);
      if (owed && acc?.poolId) continue;
      list.push({
        key: a.id,
        name: a.name,
        was: p?.nowMinor ?? null,
        now: a.nowMinor,
        owed,
        href: hrefOf(acc),
        tile: tileOf(acc),
      });
    }
    for (const p of sel.pools ?? []) {
      const q = prev?.pools?.find((x) => x.id === p.id);
      const cards = accounts.filter((a) => a.poolId === p.id && !a.archived);
      const n = cards.length;
      list.push({
        key: p.id,
        name: `${p.name}, ${n} card${n === 1 ? '' : 's'}`,
        was: q?.usedMinor ?? null,
        now: p.usedMinor,
        owed: true,
        href: cards[0] ? `/money/cards/${cards[0].id}` : '/money?view=cards',
        tile: cards[0]
          ? {
              bank: cards[0].institution,
              colour: bankColour(cards[0].institution, 'card'),
              mark: initial(p.name, cards[0].institution),
            }
          : null,
      });
    }
    return list.sort((a, b) => Number(a.owed) - Number(b.owed) || (b.now ?? 0) - (a.now ?? 0));
  }, [sel, prev, accounts]);

  if (!ready) return <MoneySkeleton view="history" />;
  return (
    <div className="flex flex-col gap-4">
      <Panel
        label="The year"
        title={
          years.length > 1 ? (
            <select
              value={year}
              onChange={(e) => setYear(e.target.value)}
              aria-label="Year"
              className="cursor-pointer rounded-[8px] bg-transparent text-[16px] font-semibold"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          ) : (
            year
          )
        }
        aside={
          <span className="hidden flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-orv-text2 md:flex">
            <span className="flex items-center gap-1.5">
              <span className="h-0.5 w-5 bg-[var(--orv-chart-cards)]" />
              Net debt
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-5 border-t-2 border-dashed border-orv-text2" />
              Stable debt
            </span>
            <span className="flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-[3px]"
                style={{ background: 'var(--orv-chart-hand)', opacity: 0.45 }}
              />
              In hand
            </span>
            <span className="flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-[3px]"
                style={{ background: 'var(--orv-chart-bad)', opacity: 0.45 }}
              />
              Short
            </span>
          </span>
        }
      >
        <YearChart figs={inYear} year={year} today={today} picked={sel.day} onPick={setPicked} />
      </Panel>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <Panel
          title="Every day"
          aside={
            <Btn size="sm" onClick={exportCsv}>
              <FileDown size={15} aria-hidden />
              Export
            </Btn>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] border-separate border-spacing-0 text-[14px]">
              <thead>
                <tr className="text-left text-[12px] text-orv-text2">
                  <th scope="col" className="px-2.5 py-2 font-medium">
                    Day
                  </th>
                  <th scope="col" className="px-2.5 py-2 text-right font-medium">
                    My money
                  </th>
                  <th scope="col" className="px-2.5 py-2 text-right font-medium">
                    On cards
                  </th>
                  <th scope="col" className="px-2.5 py-2 text-right font-medium">
                    In hand
                  </th>
                  <th scope="col" className="px-2.5 py-2 text-right font-medium">
                    Change
                  </th>
                  <th scope="col" className="px-2.5 py-2 font-medium">
                    What happened
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((f) => {
                  const i = figs.findIndex((x) => x.day === f.day);
                  const before = i > 0 ? figs[i - 1] : undefined;
                  const change = before ? f.inHandMinor - before.inHandMinor : null;
                  const on = f.day === sel.day;
                  return (
                    <tr
                      key={f.day}
                      onClick={() => setPicked(f.day)}
                      aria-selected={on}
                      className={
                        'cursor-pointer transition-colors [&>*]:border-t [&>*]:border-orv-line ' +
                        (on ? 'bg-orv-accent-soft' : 'hover:bg-orv-sunken')
                      }
                    >
                      <th scope="row" className="px-2.5 py-3 text-left font-medium whitespace-nowrap">
                        <button type="button" className="text-left" onClick={() => setPicked(f.day)}>
                          {dShort(f.day)}
                        </button>
                      </th>
                      <td className="tabular px-2.5 py-3 text-right text-orv-text2">
                        {money(f.myMoneyMinor)}
                      </td>
                      <td className="tabular px-2.5 py-3 text-right text-orv-text2">
                        {money(f.onCardsMinor)}
                      </td>
                      <td
                        className={
                          'tabular px-2.5 py-3 text-right font-semibold ' +
                          (f.inHandMinor < 0 ? 'text-orv-danger' : '')
                        }
                      >
                        {money(f.inHandMinor)}
                      </td>
                      <td className="tabular px-2.5 py-3 text-right text-orv-text2">
                        {change === null ? '—' : `${change >= 0 ? '+' : '−'}${formatMoney(Math.abs(change))}`}
                      </td>
                      <td className="px-2.5 py-3 text-[13px] text-orv-text2">
                        {f.notExplainedMinor ? (
                          <span className="rounded-full bg-orv-danger-soft px-2 py-0.5 text-[12px] font-medium text-orv-danger">
                            {formatMoney(Math.abs(f.notExplainedMinor))} not explained
                          </span>
                        ) : (
                          words(f)
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {busy.length > rows.length ? (
            <button
              type="button"
              onClick={() => setMore((m) => m + 30)}
              className="mt-3 text-[13px] font-medium text-orv-accent-ink hover:underline"
            >
              Show more days
            </button>
          ) : null}
          {figs.length < 2 ? (
            <p className="mt-3 text-[13px] text-orv-text2">
              Each night at 23:55 the day is kept. Bring in your Excel snapshots on Import to fill the days
              before.
            </p>
          ) : null}
        </Panel>

        <Panel
          title={dLong(sel.day)}
          aside={
            sel.day === today ? (
              <Pill tone="neutral">Still open</Pill>
            ) : days.find((d) => d.day === sel.day)?.correctedAt ? (
              <Pill tone="accent">Corrected</Pill>
            ) : null
          }
        >
          <table className="w-full border-separate border-spacing-0 text-[14px]">
            <thead>
              <tr className="text-left text-[12px] text-orv-text2">
                <th scope="col" className="px-2.5 py-2 font-medium">
                  Where
                </th>
                <th scope="col" className="px-2.5 py-2 text-right font-medium">
                  {prev ? (prev.day === dayBefore(sel.day) ? 'Yesterday' : dShort(prev.day)) : 'Before'}
                </th>
                <th scope="col" className="px-2.5 py-2 text-right font-medium">
                  {sel.day === today ? 'Today' : 'That day'}
                </th>
              </tr>
            </thead>
            <tbody className="[&_td]:border-t [&_td]:border-orv-line [&_td]:px-2.5 [&_td]:py-2.5 [&_th]:border-t [&_th]:border-orv-line">
              {where.map((w, i) => {
                const sign = (m: number | null) =>
                  m === null ? '—' : w.owed ? `−${formatMoney(m)}` : money(m);
                const mark = w.tile ? (
                  <Tile colour={w.tile.colour} bank={w.tile.bank} size={28}>
                    {w.tile.mark}
                  </Tile>
                ) : (
                  <Tile soft="neutral" size={28}>
                    ?
                  </Tile>
                );
                const group = i === 0 || where[i - 1]!.owed !== w.owed;
                return (
                  <Fragment key={w.key}>
                    {group ? (
                      <tr>
                        <th
                          colSpan={3}
                          scope="colgroup"
                          className="!border-t-0 px-2.5 pt-4 pb-1.5 text-left text-[12px] font-medium tracking-[0.02em] text-orv-text2 uppercase"
                        >
                          {w.owed ? 'On cards' : 'My money'}
                        </th>
                      </tr>
                    ) : null}
                    <tr className="group transition-colors hover:bg-orv-fill">
                      <th scope="row" className="px-2.5 py-2 text-left font-medium">
                        {w.href ? (
                          <Link
                            href={w.href}
                            className="flex min-w-0 items-center gap-2.5 rounded-[8px] outline-offset-2 hover:text-orv-accent-ink"
                          >
                            {mark}
                            <span className="truncate">{w.name}</span>
                            <ChevronRight
                              size={14}
                              aria-hidden
                              className="flex-none -translate-x-1 text-orv-text2 opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100"
                            />
                          </Link>
                        ) : (
                          <span className="flex min-w-0 items-center gap-2.5">
                            {mark}
                            <span className="truncate">{w.name}</span>
                          </span>
                        )}
                      </th>
                      <td className="tabular text-right text-orv-text2">{sign(w.was)}</td>
                      <td
                        className={
                          'tabular text-right ' + (w.was !== w.now ? 'font-semibold' : 'text-orv-text2')
                        }
                      >
                        {sign(w.now)}
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          {why ? (
            <p className="mt-4 border-t border-orv-line pt-4 text-[13px] text-orv-text2">
              In hand {why.changeMinor >= 0 ? 'rose' : 'fell'}{' '}
              <strong className="font-semibold text-orv-text">
                {formatMoney(Math.abs(why.changeMinor))}
              </strong>
              {sel.spentMinor || sel.costMinor || sel.cameInMinor ? ': ' : '.'}
              {[
                sel.spentMinor ? `${formatMoney(sel.spentMinor)} spent` : '',
                sel.costMinor ? `${formatMoney(sel.costMinor)} to keep the debt` : '',
                sel.cameInMinor ? `${formatMoney(sel.cameInMinor)} came in` : '',
              ]
                .filter(Boolean)
                .join(' and ')}
              {sel.spentMinor || sel.costMinor || sel.cameInMinor ? '. ' : ' '}
              {sel.notExplainedMinor
                ? `${formatMoney(Math.abs(sel.notExplainedMinor))} is not explained yet.`
                : 'Everything is explained.'}
            </p>
          ) : null}
        </Panel>
      </div>
    </div>
  );
}

const dayBefore = (d: string) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() - 1);
  return x.toISOString().slice(0, 10);
};

const W = 1040;
const H = 300;
const PAD = { l: 44, r: 16, t: 14, b: 28 };

function YearChart({
  figs,
  year,
  today,
  picked,
  onPick,
}: {
  figs: Fig[];
  year: string;
  today: string;
  picked: string;
  onPick(d: string): void;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const start = Date.parse(`${year}-01-01T12:00:00Z`);
  const end = Date.parse(`${year}-12-31T12:00:00Z`);
  const x = (d: string) =>
    PAD.l + ((Date.parse(`${d}T12:00:00Z`) - start) / (end - start)) * (W - PAD.l - PAD.r);
  const vals = figs.flatMap((f) => [net(f), f.stableDebtMinor]);
  // the range of the debt itself, not from zero: the line has to show what changed
  const min = Math.min(...vals);
  const max = Math.max(...vals, min + 1);
  const lo0 = min - (max - min) * 0.15;
  const hi0 = max + (max - min) * 0.1;
  const step = niceStep((hi0 - lo0) / 3);
  const lo = Math.floor(lo0 / step) * step;
  const hi = Math.ceil(hi0 / step) * step || step;
  const y = (m: number) => PAD.t + (1 - (m - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const shown = figs.find((f) => f.day === (hover ?? picked)) ?? figs.at(-1);
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1; v += step) ticks.push(v);
  const netPath = figs
    .map((f, i) => `${i ? 'L' : 'M'}${x(f.day).toFixed(1)},${y(net(f)).toFixed(1)}`)
    .join('');
  const stablePath = figs
    .map((f, i) => `${i ? 'L' : 'M'}${x(f.day).toFixed(1)},${y(f.stableDebtMinor).toFixed(1)}`)
    .join('');
  const segs = figs.slice(1).map((f, i) => {
    const a = figs[i]!;
    const short = (net(a) - a.stableDebtMinor + net(f) - f.stableDebtMinor) / 2 > 0;
    return {
      key: f.day,
      d: `M${x(a.day)},${y(net(a))}L${x(f.day)},${y(net(f))}L${x(f.day)},${y(f.stableDebtMinor)}L${x(a.day)},${y(a.stableDebtMinor)}Z`,
      short,
    };
  });
  const nearest = (clientX: number) => {
    const r = svg.current!.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * W;
    let best = figs[0];
    for (const f of figs) if (Math.abs(x(f.day) - px) < Math.abs(x(best!.day) - px)) best = f;
    return best?.day ?? null;
  };
  const todayX = today.startsWith(year) ? x(today) : null;
  return (
    <>
      {shown ? (
        <div
          className="mb-2 flex flex-wrap items-center gap-x-6 gap-y-1 rounded-[14px] bg-orv-raised px-3.5 py-2.5 text-[13px] text-orv-text2"
          aria-live="polite"
        >
          <span className="min-w-[64px] font-semibold text-orv-text">
            {new Date(`${shown.day}T12:00:00Z`).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
              timeZone: 'UTC',
            })}
          </span>
          <span>
            Net debt <b className="tabular font-semibold text-orv-text">{money(net(shown))}</b>
          </span>
          <span>
            Stable <b className="tabular font-semibold text-orv-text">{money(shown.stableDebtMinor)}</b>
          </span>
          <span>
            {shown.inHandMinor < 0 ? 'Short' : 'In hand'}{' '}
            <b
              className={
                'tabular font-semibold ' + (shown.inHandMinor < 0 ? 'text-orv-danger' : 'text-orv-accent-ink')
              }
            >
              {money(Math.abs(shown.inHandMinor))}
            </b>
          </span>
        </div>
      ) : null}
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full touch-none select-none"
        role="img"
        aria-label={`Net debt against stable debt in ${year}`}
        onPointerMove={(e) => setHover(nearest(e.clientX))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => {
          const d = nearest(e.clientX);
          if (d) onPick(d);
        }}
      >
        {todayX !== null ? (
          <rect
            x={todayX - 26}
            y={PAD.t - 8}
            width={52}
            height={H - PAD.t - PAD.b + 8}
            fill="var(--color-orv-sunken)"
            opacity={0.8}
          />
        ) : null}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="var(--color-orv-line)" />
            <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end" fontSize="12" fill="var(--color-orv-text2)">
              {lakh(t)}
            </text>
          </g>
        ))}
        {MONTHS.map((m, i) => (
          <text
            key={m}
            x={x(`${year}-${String(i + 1).padStart(2, '0')}-15`)}
            y={H - 6}
            textAnchor="middle"
            fontSize="12"
            fill="var(--color-orv-text2)"
          >
            {m}
          </text>
        ))}
        {segs.map((s) => (
          <path
            key={s.key}
            d={s.d}
            fill={s.short ? 'var(--orv-chart-bad)' : 'var(--orv-chart-hand)'}
            opacity={0.28}
          />
        ))}
        <path
          d={stablePath}
          fill="none"
          stroke="var(--color-orv-text2)"
          strokeWidth="2"
          strokeDasharray="5 4"
        />
        <path
          d={netPath}
          fill="none"
          stroke="var(--orv-chart-cards)"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        {figs.length === 1 ? (
          <line
            x1={x(figs[0]!.day) - 18}
            x2={x(figs[0]!.day) + 18}
            y1={y(net(figs[0]!))}
            y2={y(net(figs[0]!))}
            stroke="var(--orv-chart-cards)"
            strokeWidth="2"
          />
        ) : null}
        {shown ? (
          <circle
            cx={x(shown.day)}
            cy={y(net(shown))}
            r={5}
            fill="var(--orv-chart-cards)"
            stroke="var(--color-orv-surface)"
            strokeWidth="2"
          />
        ) : null}
      </svg>
    </>
  );
}

function niceStep(raw: number) {
  if (raw <= 0) return 1_00_000_00;
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
