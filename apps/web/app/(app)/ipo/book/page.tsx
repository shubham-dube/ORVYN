'use client';

import type { BookQuery, BookRow, BookTotals, BookView } from '@orvyn/contracts';
import { FileDown, FileUp } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  Act,
  Card,
  Chip,
  Cols,
  CompanyTile,
  IpoFailed,
  IpoLoading,
  IpoPage,
  IpoTabs,
  Line,
  Nothing,
  PersonTile,
  Stack,
  Stats,
  td,
  th,
} from '@/components/ipo/kit';
import { MySaleSheet } from '@/components/my-sale';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { bookQuery, downloadBook, OUTCOME_WORD, sendSheet } from '@/lib/ipo-book';
import { useDo, useIpo } from '@/lib/ipo-data';
import { dayMonth, firstName, inr, today } from '@/lib/ipo-look';
import { useSession } from '@/lib/session';

const STEP = 60;

/** The Book (spec 0035 §10, §12): every IPO, person, sale and profit, and where the profit went. */
function Book() {
  const router = useRouter();
  const params = useSearchParams();
  const me = useSession().me?.name || 'Me';
  const [q, setQ] = useState<BookQuery>({ year: Number(today().slice(0, 4)), outcome: 'got' });
  const { data, failed, load } = useIpo<BookView>(`/ipo/book${bookQuery(q)}`);
  // the last answer stays up while a filter loads
  const kept = useRef<BookView | null>(null);
  if (data) kept.current = data;
  const b = data ?? kept.current;
  const totals = useIpo<BookView>(`/ipo/book${bookQuery({ year: q.year, person: q.person })}`);
  const keptTotals = useRef<BookView | null>(null);
  if (totals.data) keptTotals.current = totals.data;
  const all = totals.data ?? keptTotals.current;
  const { busy, run } = useDo();
  const [find, setFind] = useState('');
  const [many, setMany] = useState(STEP);
  const [sale, setSale] = useState<BookRow | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const undo = params.get('undo');
  const rows = useMemo(() => {
    const t = find.trim().toLowerCase();
    return (b?.rows ?? []).filter(
      (r) =>
        !t || `${r.ipo} ${r.mine ? 'me' : r.person} ${r.forName ?? ''} ${r.note}`.toLowerCase().includes(t),
    );
  }, [b, find]);
  useEffect(() => setMany(STEP), [q, find]);
  const again = () => {
    void load();
    void totals.load();
  };
  const t = all?.totals;
  const period = q.year ? String(q.year) : 'all years';
  const pickOne =
    'h-[34px] rounded-[10px] border border-orv-line-strong bg-orv-surface px-2.5 text-[13px] font-medium text-orv-text outline-none hover:bg-orv-raised focus-visible:outline-2 focus-visible:outline-orv-accent';
  return (
    <IpoPage>
      <IpoTabs tab="Book" onChanged={again} />
      {failed && !b ? <IpoFailed onRetry={again} /> : null}
      {(!b || !t) && !failed ? <IpoLoading of="minmax(0,1.9fr) minmax(0,1fr)" /> : null}
      {undo ? (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center gap-3 rounded-[14px] bg-orv-success-soft px-4 py-2.5"
        >
          <span className="flex-1 font-medium text-orv-success">
            {params.get('added') ?? 'Your'} rows came in. Balances with people didn’t change.
          </span>
          <Act
            size={32}
            busy={busy === 'undo'}
            onClick={() =>
              void run(
                'undo',
                async () => {
                  await api(`/ipo/book/imports/${undo}`, { method: 'DELETE' });
                  router.replace('/ipo/book');
                  again();
                },
                'The import is undone',
              )
            }
          >
            Undo
          </Act>
        </div>
      ) : null}
      {b && t ? (
        <>
          <Stats
            items={[
              {
                k: `Net to you, ${period}`,
                v: inr(t.netMinor, t.netMinor > 0),
                tone: t.netMinor > 0 ? 'good' : t.netMinor < 0 ? 'warn' : undefined,
                sub: 'after every cost and share',
              },
              { k: 'Applied', v: t.rows, sub: `in ${t.ipos} IPO${t.ipos === 1 ? '' : 's'}` },
              { k: 'Allotted', v: t.allotted, sub: `${Math.round(t.allottedPct)}%` },
              { k: 'Gross gains', v: inr(t.grossMinor), sub: 'before costs' },
              {
                k: 'Costs',
                v: inr(-(t.costsMinor + t.saleCostsMinor)),
                tone: t.costsMinor + t.saleCostsMinor ? 'warn' : undefined,
                sub: 'card cash, sale charges',
              },
              {
                k: 'Shares',
                v: inr(-t.sharesMinor),
                tone: t.sharesMinor ? 'warn' : undefined,
                sub: 'to partners',
              },
            ]}
          >
            <span className="flex flex-wrap gap-2">
              <input
                ref={file}
                type="file"
                accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                className="hidden"
                aria-label="Excel file to import"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f)
                    void run('import', async () => {
                      const p = await sendSheet(f);
                      router.push(`/ipo/book/import?id=${p.id}`);
                    });
                }}
              />
              <Act busy={busy === 'import'} onClick={() => file.current?.click()}>
                <FileUp size={16} aria-hidden /> Import my sheet
              </Act>
              <Act busy={busy === 'export'} onClick={() => void run('export', () => downloadBook(q))}>
                <FileDown size={16} aria-hidden /> Export
              </Act>
            </span>
          </Stats>
          <Cols of="minmax(0,1.9fr) minmax(0,1fr)">
            <Card label="Book">
              <div className="mb-2 flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
                <select
                  aria-label="Year"
                  value={q.year ?? ''}
                  onChange={(e) => setQ({ ...q, year: e.target.value ? Number(e.target.value) : undefined })}
                  className={pickOne}
                >
                  {[...new Set([...(q.year ? [q.year] : []), ...b.years])]
                    .sort((x, y) => y - x)
                    .map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  <option value="">All years</option>
                </select>
                <select
                  aria-label="Person"
                  value={q.person ?? ''}
                  onChange={(e) =>
                    setQ({ ...q, person: (e.target.value || undefined) as BookQuery['person'] })
                  }
                  className={cn(pickOne, 'max-w-[160px]')}
                >
                  <option value="">Everyone</option>
                  {b.people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Outcome"
                  value={q.outcome ?? ''}
                  onChange={(e) =>
                    setQ({ ...q, outcome: (e.target.value || undefined) as BookQuery['outcome'] })
                  }
                  className={pickOne}
                >
                  <option value="got">Allotted</option>
                  <option value="">Any result</option>
                  {(['waiting', 'not_allotted', 'sold', 'settled'] as const).map((o) => (
                    <option key={o} value={o}>
                      {OUTCOME_WORD[o]}
                    </option>
                  ))}
                </select>
                <span className="flex-1" />
                <input
                  type="search"
                  aria-label="Search the Book"
                  placeholder="Search"
                  value={find}
                  onChange={(e) => setFind(e.target.value)}
                  className="field-ring h-[34px] w-[200px] rounded-[10px] px-3 text-[13px] outline-none placeholder:text-orv-text2"
                />
              </div>
              {rows.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[660px]">
                    <thead>
                      <tr>
                        {(
                          ['IPO', 'Listed', 'Person', 'Sold at', 'Gain', 'Share', 'Mine', 'Money'] as const
                        ).map((h, i) => (
                          <th key={h} scope="col" className={cn(th, i >= 3 && i <= 6 && '!text-right')}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(0, many).map((r) => (
                        <Row key={r.applicationId} r={r} year={q.year} onSale={() => setSale(r)} />
                      ))}
                    </tbody>
                  </table>
                  {rows.length > many ? (
                    <Act look="ghost" size={32} className="mt-2" onClick={() => setMany(many + STEP)}>
                      {rows.length - many} more
                    </Act>
                  ) : null}
                </div>
              ) : (
                <Nothing>
                  {b.years.length
                    ? 'Nothing matches. Try another year or “Any result”.'
                    : 'Nothing here yet. IPOs show once you apply, or bring your old sheet in with Import my sheet.'}
                </Nothing>
              )}
            </Card>
            <Stack>
              <Where t={t} />
              <Card
                title="By person"
                sub={`Your net, ${q.year ? (String(q.year) === today().slice(0, 4) ? 'this year' : q.year) : 'all years'}`}
              >
                {all.byPerson.map((p) => (
                  <Line
                    key={p.id}
                    lead={
                      <PersonTile
                        name={p.id === 'me' ? me : p.name}
                        me={p.id === 'me'}
                        quiet={p.quiet}
                        size={30}
                      />
                    }
                    title={p.id === 'me' ? 'Me' : p.name}
                    sub={`allotted ${p.allotted} of ${p.rows}`}
                    value={inr(p.netMinor, p.netMinor > 0)}
                    tone={p.netMinor > 0 ? 'good' : p.netMinor < 0 ? 'warn' : 'dim'}
                    onClick={() => setQ({ ...q, person: p.id as BookQuery['person'] })}
                  />
                ))}
                {!all.byPerson.length ? <Nothing>Nobody yet.</Nothing> : null}
              </Card>
            </Stack>
          </Cols>
        </>
      ) : null}
      {sale ? (
        <MySaleSheet
          issueId={sale.issueId}
          issueName={sale.ipo}
          lotSize={sale.lotSize}
          start={{ allottedLots: sale.allottedLots, soldPrice: sale.soldPrice }}
          onClose={() => setSale(null)}
          onSaved={again}
        />
      ) : null}
    </IpoPage>
  );
}

function Row({ r, year, onSale }: { r: BookRow; year?: number; onSale(): void }) {
  const num = cn(td, 'tabular !text-right whitespace-nowrap');
  const on = r.listingDate ?? r.date;
  const mine = r.forName ? null : r.netMinor;
  return (
    <tr>
      <th scope="row" className={cn(td, 'whitespace-nowrap font-medium')}>
        <Link href={`/ipo/${r.issueId}`} className="flex items-center gap-2 hover:underline">
          <CompanyTile name={r.ipo} logo={r.logo} size={24} />
          {r.ipo}
        </Link>
      </th>
      <td className={cn(td, 'tabular whitespace-nowrap text-[13px] text-orv-text2')}>
        {on ? `${dayMonth(on)}${year ? '' : ` ${on.slice(0, 4)}`}` : '—'}
      </td>
      <td className={cn(td, 'whitespace-nowrap')}>
        {r.mine ? (
          <button
            type="button"
            className="hover:underline"
            title="Record what you got and sold at"
            onClick={onSale}
          >
            Me
          </button>
        ) : (
          <Link href={`/ipo/people?id=${r.partnerId}`} className="hover:underline">
            {r.forName ? `${firstName(r.person)}, for ${firstName(r.forName)}` : r.person}
          </Link>
        )}
      </td>
      <td className={num}>
        {r.soldPrice !== null ? (
          `₹${r.soldPrice.toLocaleString('en-IN')}`
        ) : r.mine && r.outcome !== 'not_allotted' && r.outcome !== 'waiting' ? (
          <Act size={28} onClick={onSale}>
            Record sale
          </Act>
        ) : (
          '—'
        )}
      </td>
      <td className={cn(num, (r.gainMinor ?? 0) < 0 && 'text-orv-warning')}>
        {r.gainMinor === null ? '—' : inr(r.gainMinor)}
      </td>
      <td className={cn(num, 'text-orv-text2')}>{r.shareMinor ? inr(-r.shareMinor) : '—'}</td>
      <td
        className={cn(
          num,
          'font-semibold',
          mine !== null && mine > 0 && 'text-orv-success',
          mine !== null && mine < 0 && 'text-orv-warning',
        )}
      >
        {r.forName ? `${firstName(r.forName)}’s` : mine === null ? '—' : inr(mine, mine > 0)}
      </td>
      <td className={cn(td, 'whitespace-nowrap')}>
        {r.money ? <Chip tone={r.money.tone}>{r.money.text}</Chip> : '—'}
      </td>
    </tr>
  );
}

/** Gross gains, then what came off them, down to my net. */
function Where({ t }: { t: BookTotals }) {
  const top = Math.max(1, t.grossMinor);
  let left = t.grossMinor;
  const off = (k: string, v: number, c: string) => {
    left -= v;
    return { k, v: -v, at: Math.max(0, left), w: v, c };
  };
  const rows = [
    { k: 'Gross gains', v: t.grossMinor, at: 0, w: t.grossMinor, c: '--orv-chart-gain' },
    off('Card cash', t.costsMinor, '--orv-chart-cost'),
    off('Sale charges', t.saleCostsMinor, '--orv-chart-cost'),
    off('Partners’ shares', t.sharesMinor, '--orv-chart-over'),
    { k: 'Net to you', v: t.netMinor, at: 0, w: Math.max(0, t.netMinor), c: '--orv-accent-fill' },
  ];
  return (
    <Card title="Where the profit went">
      {t.grossMinor > 0 ? (
        <div className="flex flex-col gap-2.5">
          {rows.map((r, i) => (
            <div
              key={r.k}
              className={cn(
                'grid grid-cols-[104px_minmax(0,1fr)_78px] items-center gap-2.5 text-[13px]',
                i === rows.length - 1 && 'font-semibold',
              )}
            >
              <span className={i === rows.length - 1 ? '' : 'text-orv-text2'}>{r.k}</span>
              <span className="relative h-4 overflow-hidden rounded-[4px] bg-orv-sunken dark:bg-orv-line">
                {r.w > 0 ? (
                  <span
                    className="absolute inset-y-0 min-w-[3px] rounded-[4px]"
                    style={{
                      left: `${(r.at / top) * 100}%`,
                      width: `${Math.min(100, (r.w / top) * 100)}%`,
                      background: `var(${r.c})`,
                    }}
                  />
                ) : null}
              </span>
              <span className="tabular whitespace-nowrap text-right font-semibold">{inr(r.v)}</span>
            </div>
          ))}
        </div>
      ) : (
        <Nothing>Shows after the first sale.</Nothing>
      )}
    </Card>
  );
}

export default function BookPage() {
  return (
    <Suspense>
      <Book />
    </Suspense>
  );
}
