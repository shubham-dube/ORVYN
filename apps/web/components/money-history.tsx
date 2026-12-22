'use client';

/**
 * History (spec 0034 §8): In hand day by day, as kept each night at 23:55. Any day opens to where the money was, why
 * In hand changed since the day before (always to the last paisa), and what was unusual. A day corrected after an
 * import or an edit says so. The old spreadsheet can be brought in once, here.
 */
import { formatMoney, type MoneyDay } from '@orvyn/contracts';
import {
  type ColumnMatch,
  type DayFigures,
  planSheet,
  readCsv,
  readSheet,
  type ReadSheet,
  type SheetTarget,
  unusual,
  whyChanged,
} from '@orvyn/money';
import { AlertTriangle, FileSpreadsheet } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Segmented, Sheet, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { useSync } from '@/lib/sync';
import { zone } from './money-bits';

const signed = (m: number) => `${m < 0 ? '−' : ''}${formatMoney(Math.abs(m))}`;
const change = (m: number) => (m === 0 ? formatMoney(0) : `${m > 0 ? '+' : '−'}${formatMoney(Math.abs(m))}`);
const dayName = (d: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-IN', { ...opts, timeZone: 'UTC' });
const figuresOf = (d: MoneyDay) => d.corrected as unknown as DayFigures;
const SOURCE: Record<string, string> = {
  statement: 'Statement',
  person: 'You said',
  sheet: 'Your spreadsheet',
  sms: 'Bank SMS',
  mail: 'Bank email',
};

type Range = '30' | '90' | '365' | 'all';

/** The day a moment falls on, the person's time. */
function useDayOf() {
  return useMemo(() => {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: zone() });
    return (iso: string) => f.format(new Date(iso));
  }, []);
}

export function HistoryView() {
  const { days } = useMoney();
  const [range, setRange] = useState<Range>('90');
  const [open, setOpen] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const shown = useMemo(() => (range === 'all' ? days : days.slice(-Number(range))), [days, range]);
  return (
    <div className="flex flex-col gap-4">
      <section aria-label="In hand over time" className="card flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-title3">In hand, day by day</h2>
            <p className="text-caption text-orv-text2">
              Kept each night at 23:55, and when you check balances.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Segmented<Range>
              label="How far back"
              value={range}
              onChange={setRange}
              options={[
                { value: '30', label: '30 days' },
                { value: '90', label: '90 days' },
                { value: '365', label: 'A year' },
                { value: 'all', label: 'All' },
              ]}
            />
            <Button size="sm" variant="secondary" onClick={() => setSheet(true)}>
              <FileSpreadsheet size={14} aria-hidden /> My old spreadsheet
            </Button>
          </div>
        </div>
        {shown.length ? (
          <InHandLine days={shown} onOpen={setOpen} />
        ) : (
          <p className="text-callout text-orv-text2">
            Nothing kept yet. Tonight at 23:55 the first day is written; your old spreadsheet can fill the
            days before.
          </p>
        )}
      </section>
      {shown.length ? <DayList days={shown} all={days} onOpen={setOpen} /> : null}
      <DaySheet day={open} onClose={() => setOpen(null)} />
      <SpreadsheetSheet open={sheet} onClose={() => setSheet(false)} />
    </div>
  );
}

// ------------------------------------------------------------------ the line

const W = 720;
const H = 200;
const PAD = { l: 8, r: 8, t: 22, b: 24 };

/** One series: In hand at each day's end. Hover or arrow keys show a day; Enter opens it. */
function InHandLine({ days, onOpen }: { days: MoneyDay[]; onOpen(d: string): void }) {
  const [at, setAt] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const vals = days.map((d) => figuresOf(d).inHandMinor);
  const lo = Math.min(0, ...vals);
  const hi = Math.max(1, ...vals);
  const x = (i: number) => PAD.l + (days.length === 1 ? 0.5 : i / (days.length - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo || 1)) * (H - PAD.t - PAD.b);
  const path = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const pick = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const fx = ((clientX - r.left) / r.width) * W;
    const i = Math.round(((fx - PAD.l) / (W - PAD.l - PAD.r)) * (days.length - 1));
    setAt(Math.max(0, Math.min(days.length - 1, i)));
  };
  const cur = at === null ? null : days[at]!;
  const last = days.length - 1;
  return (
    <div className="relative">
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="h-52 w-full touch-none outline-none focus-visible:ring-2 focus-visible:ring-orv-accent-fill"
        role="img"
        tabIndex={0}
        aria-label={`In hand from ${dayName(days[0]!.day)} (${signed(vals[0]!)}) to ${dayName(days[last]!.day)} (${signed(vals[last]!)}). Arrow keys move between days.`}
        onPointerMove={(e) => pick(e.clientX)}
        onPointerLeave={() => setAt(null)}
        onClick={() => cur && onOpen(cur.day)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') setAt((a) => Math.max(0, (a ?? last) - 1));
          else if (e.key === 'ArrowRight') setAt((a) => Math.min(last, (a ?? last - 1) + 1));
          else if (e.key === 'Enter' && cur) onOpen(cur.day);
          else return;
          e.preventDefault();
        }}
      >
        {lo < 0 ? (
          <line
            x1={PAD.l}
            x2={W - PAD.r}
            y1={y(0)}
            y2={y(0)}
            className="text-orv-line"
            stroke="currentColor"
            strokeDasharray="3 3"
          />
        ) : null}
        <line
          x1={PAD.l}
          x2={W - PAD.r}
          y1={H - PAD.b}
          y2={H - PAD.b}
          className="text-orv-line"
          stroke="currentColor"
        />
        <path
          d={path}
          fill="none"
          className="text-orv-accent-ink"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinejoin="round"
        />
        {days.map((d, i) =>
          d.correctedAt ? (
            <circle
              key={d.day}
              cx={x(i)}
              cy={y(vals[i]!)}
              r={3}
              className="fill-orv-surface text-orv-warning"
              stroke="currentColor"
              strokeWidth={1.5}
            />
          ) : null,
        )}
        {cur ? (
          <>
            <line
              x1={x(at!)}
              x2={x(at!)}
              y1={PAD.t}
              y2={H - PAD.b}
              className="text-orv-text3"
              stroke="currentColor"
            />
            <circle
              cx={x(at!)}
              cy={y(vals[at!]!)}
              r={5}
              className="fill-orv-accent-ink stroke-orv-surface"
              strokeWidth={2}
            />
          </>
        ) : null}
        <text x={W - PAD.r} y={PAD.t - 8} textAnchor="end" className="fill-orv-text3 text-[11px]">
          {signed(hi)}
        </text>
        {lo < 0 ? (
          <text x={W - PAD.r} y={y(0) - 4} textAnchor="end" className="fill-orv-text3 text-[11px]">
            {formatMoney(0)}
          </text>
        ) : null}
        <text x={PAD.l} y={H - 6} className="fill-orv-text3 text-[11px]">
          {dayName(days[0]!.day)}
        </text>
        <text x={W - PAD.r} y={H - 6} textAnchor="end" className="fill-orv-text3 text-[11px]">
          {dayName(days[last]!.day)}
        </text>
      </svg>
      {cur ? (
        <div
          role="status"
          className="glass-float pointer-events-none absolute top-0 flex -translate-x-1/2 flex-col gap-0.5 px-3 py-2"
          style={{ left: `${Math.min(88, Math.max(12, (x(at!) / W) * 100))}%` }}
        >
          <span className="text-caption text-orv-text2">
            {dayName(cur.day, { weekday: 'short', day: 'numeric', month: 'short' })}
          </span>
          <span className="tabular text-callout font-semibold">{signed(vals[at!]!)}</span>
          {cur.correctedAt ? (
            <span className="text-caption text-orv-warning">
              corrected on {dayName(cur.correctedAt.slice(0, 10))}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ the days

function DayList({ days, all, onOpen }: { days: MoneyDay[]; all: MoneyDay[]; onOpen(d: string): void }) {
  const rows = [...days].reverse();
  const prevOf = (d: MoneyDay) => all[all.findIndex((x) => x.day === d.day) - 1];
  return (
    <section aria-label="Days" className="card flex flex-col p-2">
      <table className="w-full text-callout">
        <thead className="sr-only">
          <tr>
            <th>Day</th>
            <th>In hand</th>
            <th>Change</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => {
            const f = figuresOf(d);
            const p = prevOf(d);
            const moved = p ? f.inHandMinor - figuresOf(p).inHandMinor : null;
            const odd = Math.abs(f.notExplainedMinor ?? 0) > 50_000;
            return (
              <tr
                key={d.day}
                tabIndex={0}
                aria-label={`${dayName(d.day, { weekday: 'long', day: 'numeric', month: 'long' })}: In hand ${signed(f.inHandMinor)}`}
                onClick={() => onOpen(d.day)}
                onKeyDown={(e) => e.key === 'Enter' && onOpen(d.day)}
                className="cursor-pointer rounded-orv-md outline-none hover:bg-orv-fill focus:bg-orv-selected"
              >
                <td className="px-3 py-2.5">
                  <span className="font-medium">
                    {dayName(d.day, { weekday: 'short', day: 'numeric', month: 'short' })}
                  </span>
                  {d.correctedAt ? (
                    <span className="ml-2 text-caption text-orv-warning">
                      corrected on {dayName(d.correctedAt.slice(0, 10))}
                    </span>
                  ) : d.via === 'sheet' ? (
                    <span className="ml-2 text-caption text-orv-text3">from your spreadsheet</span>
                  ) : null}
                  {odd ? (
                    <AlertTriangle
                      size={12}
                      className="ml-2 inline text-orv-warning"
                      aria-label="Something unusual"
                    />
                  ) : null}
                </td>
                <td className="tabular px-3 py-2.5 text-right">{signed(f.inHandMinor)}</td>
                <td
                  className={cn(
                    'tabular w-32 px-3 py-2.5 text-right text-caption',
                    moved !== null && moved < 0 ? 'text-orv-danger' : 'text-orv-text2',
                  )}
                >
                  {moved ? change(moved) : ''}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/** One day: where the money was, why it changed since the day before, and what was unusual. */
function DaySheet({ day, onClose }: { day: string | null; onClose(): void }) {
  const { days, transactions } = useMoney();
  const dayOf = useDayOf();
  const [known, setKnown] = useState(false);
  const i = days.findIndex((d) => d.day === day);
  const d = i >= 0 ? days[i]! : null;
  const prev = i > 0 ? days[i - 1]! : null;
  const f = d ? ((known ? d.known : d.corrected) as unknown as DayFigures) : null;
  const why = d && prev && f ? whyChanged(figuresOf(prev), f, [f]) : null;
  const odd = useMemo(
    () =>
      f
        ? unusual(
            f,
            transactions.map((t) => ({
              id: t.id,
              amountMinor: t.amountMinor,
              direction: t.direction,
              occurredAt: t.occurredAt,
              accountId: t.accountId ?? null,
              toAccountId: t.toAccountId ?? null,
              merchant: t.merchant,
              iouId: t.iouId ?? null,
            })),
            dayOf,
          )
        : [],
    [f, transactions, dayOf],
  );
  return (
    <Sheet
      open={!!d}
      onClose={() => {
        setKnown(false);
        onClose();
      }}
      title={d ? dayName(d.day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : ''}
      subtitle={
        d?.correctedAt
          ? `Corrected on ${dayName(d.correctedAt.slice(0, 10))}, after a later import or edit.`
          : d?.via === 'sheet'
            ? 'From your old spreadsheet.'
            : 'As it stood at the end of the day.'
      }
    >
      {d && f ? (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <span className="text-label uppercase text-orv-text2">In hand</span>
              <p className={cn('tabular text-display', f.inHandMinor < 0 && 'text-orv-danger')}>
                {signed(f.inHandMinor)}
              </p>
            </div>
            {d.correctedAt ? (
              <Segmented<'c' | 'k'>
                label="Which version"
                value={known ? 'k' : 'c'}
                onChange={(v) => setKnown(v === 'k')}
                options={[
                  { value: 'c', label: 'Corrected' },
                  { value: 'k', label: 'As known that night' },
                ]}
              />
            ) : null}
          </div>
          {why ? (
            <section aria-label="Why it changed" className="flex flex-col gap-1.5">
              <h3 className="text-label uppercase text-orv-text2">
                Since the day before: {change(why.changeMinor)}
              </h3>
              <Line label="Came in" minor={why.cameInMinor} />
              <Line label="Spent" minor={-why.spentMinor} />
              <Line label="Cost of debt" minor={-why.costMinor} />
              <Line label="Lent" minor={-why.lentMinor} />
              <Line label="Stable debt" minor={why.stableChangeMinor} />
              <Line label="Not explained" minor={why.notExplainedMinor} />
            </section>
          ) : null}
          {odd.length ? (
            <section
              aria-label="Unusual"
              className="flex flex-col gap-1.5 rounded-orv-md bg-orv-warning-soft p-3"
            >
              {odd.map((u) => (
                <p key={u.kind + (u.txId ?? '')} className="flex items-start gap-2 text-callout">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0 text-orv-warning" aria-hidden />{' '}
                  {u.text}
                </p>
              ))}
            </section>
          ) : null}
          <section aria-label="Where it was" className="flex flex-col gap-1.5">
            <h3 className="text-label uppercase text-orv-text2">Where it was</h3>
            {f.accounts.map((a) => (
              <div key={a.id} className="flex items-baseline justify-between gap-3">
                <div className="flex min-w-0 flex-col">
                  <span className="truncate">{a.name}</span>
                  <span className="text-caption text-orv-text3">
                    {a.source
                      ? `${SOURCE[a.source] ?? 'Known'}${a.at && dayOf(a.at) !== d.day ? `, ${dayName(dayOf(a.at))}` : ''}`
                      : 'Not known'}
                  </span>
                </div>
                <span className="tabular">
                  {a.nowMinor === null ? '—' : a.side === 'mine' ? signed(a.nowMinor) : signed(-a.nowMinor)}
                </span>
              </div>
            ))}
            {f.stable.map((s) => (
              <div key={s.key} className="flex items-baseline justify-between gap-3">
                <span>
                  {s.name} <span className="text-caption text-orv-text3">stable debt</span>
                </span>
                <span className="tabular">{signed(s.amountMinor)}</span>
              </div>
            ))}
          </section>
        </div>
      ) : null}
    </Sheet>
  );
}

function Line({ label, minor }: { label: string; minor: number }) {
  if (!minor) return null;
  return (
    <div className="flex items-baseline justify-between gap-3 text-callout">
      <span className="text-orv-text2">{label}</span>
      <span className={cn('tabular', minor < 0 && 'text-orv-danger')}>{change(minor)}</span>
    </div>
  );
}

// ------------------------------------------------------------------ the old spreadsheet

const LEAVE = '__leave';
const NEW = '__new';

/** My old spreadsheet, brought in once: choose a CSV, match its columns, look, bring in. */
function SpreadsheetSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const { accounts, stable } = useMoney();
  const { client } = useSync();
  const toast = useToast();
  const [sheet, setSheet] = useState<ReadSheet | null>(null);
  const [name, setName] = useState('');
  const [matches, setMatches] = useState<Record<number, ColumnMatch>>({});
  const [busy, setBusy] = useState(false);
  const targets = useMemo<SheetTarget[]>(() => {
    const parts = new Map<string, string>();
    for (const s of stable) parts.set(s.key, s.name);
    return [
      ...accounts
        .filter((a) => !a.archived)
        .map((a) => ({
          kind: 'account' as const,
          id: a.id,
          name: a.name,
          owed: a.kind === 'card' || a.kind === 'loan',
        })),
      ...[...parts].map(([key, n]) => ({ kind: 'stable' as const, id: key, name: n })),
    ];
  }, [accounts, stable]);
  const pick = async (file: File) => {
    const s = readSheet(readCsv(await file.text()), targets);
    setName(file.name);
    setSheet(s);
    setMatches({});
  };
  const plan = useMemo(
    () => (sheet ? planSheet(sheet, matches, () => crypto.randomUUID()) : null),
    [sheet, matches],
  );
  const valueOf = (m: ColumnMatch) =>
    m.to === 'account' ? m.id : m.to === 'stable' ? m.key : m.to === 'new-stable' ? NEW : LEAVE;
  const close = () => {
    setSheet(null);
    setMatches({});
    onClose();
  };
  const bringIn = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      const r = await api<{ points: number; stable: number; days: number }>('/money/sheet', {
        method: 'POST',
        body: plan,
      });
      void client.sync().catch(() => undefined);
      const from = [...plan.points, ...plan.stable].map((x) => x.day).sort()[0];
      toast({
        title: `${r.points} figures brought in`,
        body: from
          ? `History now starts on ${dayName(from, { day: 'numeric', month: 'long', year: 'numeric' })}.`
          : undefined,
      });
      close();
    } catch (e) {
      toast({ title: 'Not brought in', body: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  const first = sheet?.rows[0]?.day;
  const lastDay = sheet?.rows.at(-1)?.day;
  return (
    <Sheet
      open={open}
      onClose={close}
      wide
      title="My old spreadsheet"
      subtitle="Bring in the balances you kept by hand, once. Save it as CSV first. Your file stays on this device; only the figures go."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!plan || (!plan.points.length && !plan.stable.length) || busy}
            onClick={() => void bringIn()}
          >
            {plan && (plan.points.length || plan.stable.length)
              ? `Bring in ${plan.points.length + plan.stable.length} figures`
              : 'Bring in'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <label className="flex flex-col gap-1.5">
          <span className="text-label uppercase text-orv-text2">The file</span>
          <input
            type="file"
            accept=".csv,.tsv,.txt,text/csv"
            aria-label="Spreadsheet file"
            onChange={(e) => e.target.files?.[0] && void pick(e.target.files[0])}
            className="text-callout"
          />
        </label>
        {sheet ? (
          sheet.dateColumn === null || !sheet.rows.length ? (
            <p className="text-callout text-orv-danger">
              No dates found in {name}. A column of dates (like 05/12/2026) is needed.
            </p>
          ) : (
            <>
              <p className="text-callout text-orv-text2">
                {sheet.rows.length} rows from{' '}
                {dayName(first!, { day: 'numeric', month: 'short', year: 'numeric' })} to{' '}
                {dayName(lastDay!, { day: 'numeric', month: 'short', year: 'numeric' })}
                {sheet.skipped ? `, ${sheet.skipped} without a date left out` : ''}.
              </p>
              <section aria-label="Columns" className="flex flex-col gap-2">
                {sheet.columns.map((c) => {
                  const m = matches[c.index] ?? c.match;
                  return (
                    <div key={c.index} className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 flex-col">
                        <span className="font-medium">{c.header || `Column ${c.index + 1}`}</span>
                        <span className="text-caption text-orv-text3">
                          {c.filled} figures
                          {m.to === 'skip' && m.why !== 'not matched yet' ? ` · ${m.why}` : ''}
                        </span>
                      </div>
                      <select
                        aria-label={`${c.header || `Column ${c.index + 1}`} is`}
                        value={valueOf(m)}
                        onChange={(e) => {
                          const v = e.target.value;
                          const t = targets.find((x) => x.id === v);
                          setMatches((ms) => ({
                            ...ms,
                            [c.index]:
                              v === LEAVE
                                ? { to: 'skip', why: 'left out' }
                                : v === NEW
                                  ? { to: 'new-stable', name: c.header || 'Stable debt' }
                                  : t?.kind === 'stable'
                                    ? { to: 'stable', key: t.id, name: t.name }
                                    : { to: 'account', id: v, owed: !!t?.owed },
                          }));
                        }}
                        className="h-9 w-64 rounded-orv-md border border-orv-line bg-orv-surface px-2 text-callout"
                      >
                        <option value={LEAVE}>Leave out</option>
                        <optgroup label="Accounts and cards">
                          {targets
                            .filter((t) => t.kind === 'account')
                            .map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                        </optgroup>
                        <optgroup label="Stable debt">
                          {targets
                            .filter((t) => t.kind === 'stable')
                            .map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                          <option value={NEW}>A new stable part: {c.header || 'Stable debt'}</option>
                        </optgroup>
                      </select>
                    </div>
                  );
                })}
              </section>
              {plan ? <Preview sheet={sheet} plan={plan} targets={targets} /> : null}
            </>
          )
        ) : null}
      </div>
    </Sheet>
  );
}

/** The last few days as they would come in. */
function Preview({
  sheet,
  plan,
  targets,
}: {
  sheet: ReadSheet;
  plan: ReturnType<typeof planSheet>;
  targets: SheetTarget[];
}) {
  const days = [...new Set(sheet.rows.map((r) => r.day))].slice(-4);
  const cols = [...new Set([...plan.points.map((p) => p.accountId), ...plan.stable.map((s) => s.key)])];
  const nameOf = (id: string) =>
    targets.find((t) => t.id === id)?.name ?? plan.stable.find((s) => s.key === id)?.name ?? '';
  const cell = (id: string, day: string) =>
    plan.points.find((p) => p.accountId === id && p.day === day)?.amountMinor ??
    plan.stable.find((s) => s.key === id && s.day === day)?.amountMinor;
  if (!cols.length) return null;
  return (
    <section aria-label="Preview" className="flex flex-col gap-2">
      <h3 className="text-label uppercase text-orv-text2">How the last days come in</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-caption">
          <thead>
            <tr className="text-orv-text2">
              <th className="px-2 py-1 text-left font-medium">Day</th>
              {cols.map((c) => (
                <th key={c} className="px-2 py-1 text-right font-medium">
                  {nameOf(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d} className="border-t border-orv-line">
                <td className="px-2 py-1">
                  {dayName(d, { day: 'numeric', month: 'short', year: 'numeric' })}
                </td>
                {cols.map((c) => {
                  const v = cell(c, d);
                  return (
                    <td key={c} className="tabular px-2 py-1 text-right">
                      {v === undefined ? '' : signed(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
