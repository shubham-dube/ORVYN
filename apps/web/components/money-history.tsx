'use client';

/**
 * History (spec 0034 §8): In hand day by day, as kept each night at 23:55. Any day opens to where the money was, why
 * In hand changed since the day before (always to the last paisa), and what was unusual. A day corrected after an
 * import or an edit says so. The old spreadsheet can be brought in once, here.
 */
import { formatMoney } from '@orvyn/contracts';
import {
  type ColumnMatch,
  planSheet,
  readCsv,
  readSheet,
  type ReadSheet,
  type SheetTarget,
} from '@orvyn/money';

import { useMemo, useState } from 'react';
import { Sheet, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

import { useMoney } from '@/lib/money';
import { useSync } from '@/lib/sync';

const signed = (m: number) => `${m < 0 ? '−' : ''}${formatMoney(Math.abs(m))}`;
const dayName = (d: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-IN', { ...opts, timeZone: 'UTC' });

// ------------------------------------------------------------------ the line

// ------------------------------------------------------------------ the days

// ------------------------------------------------------------------ the old spreadsheet

const LEAVE = '__leave';
const NEW = '__new';

/** My old spreadsheet, brought in once: choose a CSV, match its columns, look, bring in. */
export function SpreadsheetSheet({ open, onClose }: { open: boolean; onClose(): void }) {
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
