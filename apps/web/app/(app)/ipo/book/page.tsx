'use client';

import {
  BOOK_FIELD_WORD,
  BOOK_FIELDS,
  BOOK_OUTCOMES,
  type BookField,
  type BookImportPreview,
  type BookOutcome,
  type BookQuery,
  type BookRow,
  type BookView,
  formatMoney,
} from '@orvyn/contracts';
import { ArrowLeft, Download, Upload } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Glass, Sheet, SkeletonCards, useToast } from '@/components/ui/bits';
import { MySaleSheet } from '@/components/my-sale';
import { Button } from '@/components/ui/button';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { bookQuery, downloadBook, importLine, OUTCOME_WORD, sendSheet } from '@/lib/ipo-book';

const m = (n: number | null) => (n === null ? '—' : formatMoney(n));
const day = (d: string | null) =>
  d
    ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: '2-digit',
      })
    : '—';
const ACTION_WORD = { add: 'Add', same: 'Already here', skip: 'Skip' } as const;

/** The Book (spec 0035 §10): every IPO, person, allotment, sale and profit; Excel in and out. */
export default function IpoBookPage() {
  const toast = useToast();
  const [q, setQ] = useState<BookQuery>({});
  const [b, setB] = useState<BookView | null>(null);
  const [preview, setPreview] = useState<BookImportPreview | null>(null);
  const [lastImport, setLastImport] = useState<{ id: string; added: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sale, setSale] = useState<BookRow | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const load = useCallback(() => api<BookView>(`/ipo/book${bookQuery(q)}`).then(setB), [q]);
  useEffect(() => void load().catch(() => undefined), [load]);

  const fail = (e: unknown, fallback: string) =>
    toast({ title: e instanceof ApiError ? e.message : fallback, tone: 'danger' });

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      setPreview(await sendSheet(f));
    } catch (e) {
      fail(e, 'The sheet couldn’t be read.');
    } finally {
      setBusy(false);
      if (file.current) file.current.value = '';
    }
  };
  const remap = async (column: string, field: BookField | null) => {
    if (!preview) return;
    try {
      setPreview(
        await api<BookImportPreview>(`/ipo/book/imports/${preview.id}/mapping`, {
          method: 'PUT',
          body: { mapping: { ...preview.mapping, [column]: field } },
        }),
      );
    } catch (e) {
      fail(e, 'That didn’t work.');
    }
  };
  const confirm = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const r = await api<{ added: number }>(`/ipo/book/imports/${preview.id}/confirm`, { method: 'POST' });
      setLastImport({ id: preview.id, added: r.added });
      setPreview(null);
      toast({ title: `${r.added} rows added to the Book`, tone: 'success' });
      await load();
    } catch (e) {
      fail(e, 'That didn’t work.');
    } finally {
      setBusy(false);
    }
  };
  const drop = async (id: string, after: () => void) => {
    try {
      await api(`/ipo/book/imports/${id}`, { method: 'DELETE' });
      after();
      await load();
    } catch (e) {
      fail(e, 'That didn’t work.');
    }
  };

  const t = b?.totals;
  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/ipo?tab=pool"
        className="inline-flex items-center gap-1 px-1 text-[13px] text-orv-text2 hover:text-orv-text"
      >
        <ArrowLeft size={14} /> My Pool
      </Link>
      <header className="flex flex-wrap items-end justify-between gap-3 px-1">
        <div>
          <span className="text-small text-orv-text2">Every IPO, person, allotment, sale and profit</span>
          <h1 className="text-title font-semibold">The Book</h1>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={file}
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            className="hidden"
            aria-label="Excel file to import"
            onChange={(e) => void pick(e.target.files?.[0])}
          />
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => file.current?.click()}>
            <Upload size={14} /> Import Excel
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void downloadBook(q).catch((e: unknown) => fail(e, 'The export didn’t work.'))}
          >
            <Download size={14} /> Export
          </Button>
        </div>
      </header>

      {lastImport ? (
        <Glass level="pane" className="flex flex-wrap items-center gap-3 p-4 text-[13.5px]">
          <span className="flex-1">
            {lastImport.added} rows came in from your sheet. Balances with people didn’t change.
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void drop(lastImport.id, () => setLastImport(null))}
          >
            Take it back
          </Button>
        </Glass>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 px-1" role="group" aria-label="Filters">
        <select
          aria-label="Year"
          value={q.year ?? ''}
          onChange={(e) => setQ({ ...q, year: e.target.value ? Number(e.target.value) : undefined })}
          className="h-9 rounded-orv-md field-ring px-2 text-[14px]"
        >
          <option value="">All years</option>
          {b?.years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <select
          aria-label="Person"
          value={q.person ?? ''}
          onChange={(e) => setQ({ ...q, person: e.target.value || undefined })}
          className="h-9 rounded-orv-md field-ring px-2 text-[14px]"
        >
          <option value="">Everyone</option>
          {b?.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Outcome"
          value={q.outcome ?? ''}
          onChange={(e) => setQ({ ...q, outcome: (e.target.value || undefined) as BookOutcome | undefined })}
          className="h-9 rounded-orv-md field-ring px-2 text-[14px]"
        >
          <option value="">Any outcome</option>
          {BOOK_OUTCOMES.map((o) => (
            <option key={o} value={o}>
              {OUTCOME_WORD[o]}
            </option>
          ))}
        </select>
      </div>

      {!b || !t ? (
        <SkeletonCards count={2} label="Loading the Book" />
      ) : (
        <>
          <Glass
            level="pane"
            as="section"
            aria-label="Totals"
            className="grid grid-cols-2 gap-3 p-5 sm:grid-cols-6"
          >
            {(
              [
                ['Applied', formatMoney(t.appliedMinor), `${t.rows} applications`],
                ['Allotted', `${t.allottedPct}%`, `${t.allotted} got shares`],
                ['Gross gain', formatMoney(t.gainMinor), ''],
                ['Costs', formatMoney(t.costsMinor), 'fees, card cash'],
                ['Their shares', formatMoney(t.sharesMinor), ''],
                ['My net', formatMoney(t.netMinor), ''],
              ] as const
            ).map(([k, v, s]) => (
              <div key={k}>
                <p className="text-[12px] text-orv-text2">{k}</p>
                <p className="text-[18px] font-semibold tabular-nums">{v}</p>
                <p className="text-[11.5px] text-orv-text2">{s}</p>
              </div>
            ))}
          </Glass>
          <Glass level="pane" as="section" aria-label="Book" className="overflow-x-auto p-2">
            {b.rows.length ? (
              <table className="w-full min-w-[760px] text-[13px]">
                <thead>
                  <tr className="text-left text-[12px] text-orv-text2">
                    {[
                      'IPO',
                      'Person',
                      'Applied',
                      'Allotted',
                      'Sold at',
                      'Gain',
                      'Their share',
                      'My net',
                      '',
                    ].map((h) => (
                      <th key={h} className="px-2 py-2 font-normal">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((r) => (
                    <tr key={r.applicationId} className="border-t border-orv-line">
                      <td className="px-2 py-2">
                        <Link
                          href={r.roundId ? `/ipo/pool/rounds/${r.roundId}` : `/ipo/${r.issueId}`}
                          className="font-medium hover:underline"
                        >
                          {r.ipo}
                        </Link>
                        <span className="block text-[11.5px] text-orv-text2">{day(r.date)}</span>
                      </td>
                      <td className="px-2 py-2">{r.mine ? <strong>Me</strong> : r.person}</td>
                      <td className="px-2 py-2 tabular-nums">
                        {m(r.appliedMinor)}
                        <span className="block text-[11.5px] text-orv-text2">
                          {r.lots} lot{r.lots === 1 ? '' : 's'}
                        </span>
                      </td>
                      <td className="px-2 py-2 tabular-nums">{r.allottedLots ?? '—'}</td>
                      <td className="px-2 py-2 tabular-nums">
                        {r.soldPrice === null ? '—' : `₹${r.soldPrice}`}
                      </td>
                      <td
                        className={cn(
                          'px-2 py-2 tabular-nums',
                          (r.gainMinor ?? 0) > 0 && 'text-orv-success',
                          (r.gainMinor ?? 0) < 0 && 'text-orv-danger',
                        )}
                      >
                        {m(r.gainMinor)}
                      </td>
                      <td className="px-2 py-2 tabular-nums">{m(r.shareMinor)}</td>
                      <td className="px-2 py-2 tabular-nums font-medium">{m(r.netMinor)}</td>
                      <td className="px-2 py-2">
                        <Badge tone={r.outcome === 'settled' ? 'success' : undefined}>
                          {OUTCOME_WORD[r.outcome]}
                        </Badge>
                        {r.mine ? (
                          <button
                            type="button"
                            className="ml-2 text-[12px] text-orv-accent hover:underline"
                            onClick={() => setSale(r)}
                          >
                            {r.soldPrice === null ? 'Record sale' : 'Change'}
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="p-4 text-[13.5px] text-orv-text2">
                Nothing here yet. Rounds you run show up once people apply, or bring your old sheet in with
                Import Excel.
              </p>
            )}
          </Glass>
        </>
      )}

      {sale ? (
        <MySaleSheet
          issueId={sale.issueId}
          issueName={sale.ipo}
          lotSize={sale.lotSize}
          start={{ allottedLots: sale.allottedLots, soldPrice: sale.soldPrice }}
          onClose={() => setSale(null)}
          onSaved={() => void load()}
        />
      ) : null}
      {preview ? (
        <Sheet
          open
          wide
          title="Bring your sheet in"
          subtitle={`${preview.fileName} · ${importLine(preview)} Nothing is saved until you confirm.`}
          onClose={() => void drop(preview.id, () => setPreview(null))}
          footer={
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => void drop(preview.id, () => setPreview(null))}>
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={busy}
                disabled={!preview.counts.add}
                onClick={() => void confirm()}
              >
                Add {preview.counts.add} rows
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-4">
            <section aria-label="Columns" className="flex flex-col gap-2">
              <p className="text-[13px] text-orv-text2">
                {preview.mappedBy === 'ai'
                  ? 'The AI matched the columns from their names only. Check them:'
                  : 'Columns matched by their names. Change any that are wrong:'}
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {preview.columns.map((c) => (
                  <label key={c} className="flex items-center gap-2 text-[13px]">
                    <span className="min-w-0 flex-1 truncate">{c}</span>
                    <select
                      aria-label={`Column ${c}`}
                      value={preview.mapping[c] ?? ''}
                      onChange={(e) => void remap(c, (e.target.value || null) as BookField | null)}
                      className="h-8 rounded-orv-md field-ring px-2 text-[13px]"
                    >
                      <option value="">Not used</option>
                      {BOOK_FIELDS.map((f) => (
                        <option key={f} value={f}>
                          {BOOK_FIELD_WORD[f]}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </section>
            <table className="w-full text-[13px]" aria-label="Rows">
              <thead>
                <tr className="text-left text-[12px] text-orv-text2">
                  <th className="px-2 font-normal">#</th>
                  <th className="px-2 font-normal">IPO</th>
                  <th className="px-2 font-normal">Person</th>
                  <th className="px-2 font-normal">Gain</th>
                  <th className="px-2 font-normal" />
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr
                    key={r.n}
                    className={cn('border-t border-orv-line', r.action !== 'add' && 'text-orv-text2')}
                  >
                    <td className="px-2 py-1.5">{r.n}</td>
                    <td className="px-2 py-1.5">
                      {r.ipo || '—'}
                      {r.ipo && r.issue === 'new' ? (
                        <span className="text-[11.5px] text-orv-text2"> · new</span>
                      ) : null}
                    </td>
                    <td className="px-2 py-1.5">
                      {r.person || '—'}
                      {r.person && r.partner === 'new' ? (
                        <span className="text-[11.5px] text-orv-text2"> · new</span>
                      ) : null}
                    </td>
                    <td className="px-2 py-1.5 tabular-nums">{m(r.gainMinor)}</td>
                    <td className="px-2 py-1.5">
                      <Badge tone={r.action === 'add' ? 'success' : undefined}>{ACTION_WORD[r.action]}</Badge>
                      {r.why ? <span className="block text-[11.5px] text-orv-text2">{r.why}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}
