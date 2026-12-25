'use client';

import {
  BOOK_FIELD_WORD,
  BOOK_FIELDS,
  type BookField,
  type BookImportPreview,
  type BookImportRow,
} from '@orvyn/contracts';
import { ArrowRight } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import {
  Act,
  Card,
  Chip,
  Cols,
  Hero,
  IpoFailed,
  IpoLoading,
  IpoPage,
  Line,
  Nothing,
  PersonTile,
  SubHead,
  td,
  th,
} from '@/components/ipo/kit';
import { Sheet } from '@/components/ui/bits';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDo, useIpo } from '@/lib/ipo-data';

const COLS = 'minmax(0,.95fr) minmax(0,1.75fr) minmax(0,.8fr)';
const STEP = 12;
const monthYear = (d: string) =>
  new Date(`${d.slice(0, 10)}T12:00:00`)
    .toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
    .replace('Sept', 'Sep');
const SHORT = (f: BookField) => (f === 'allotted' ? 'Allotted' : BOOK_FIELD_WORD[f].replace(' (₹)', ''));
const plural = (n: number, w: string, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;

/** Import my sheet (spec 0035 §10, §12): columns, what each row means, then one button. Nothing saves before it. */
function Import() {
  const id = useSearchParams().get('id');
  const router = useRouter();
  const { data: p, setData, failed, load } = useIpo<BookImportPreview>(id ? `/ipo/book/imports/${id}` : null);
  const { busy, run } = useDo();
  const [who, setWho] = useState<string | null>(null);
  const [many, setMany] = useState(STEP);
  const put = (key: string, path: string, body: unknown) =>
    run(key, async () =>
      setData(await api<BookImportPreview>(`/ipo/book/imports/${id}/${path}`, { method: 'PUT', body })),
    );
  if (!id || failed)
    return (
      <IpoPage>
        <SubHead title="Import my sheet" back="/ipo/book" />
        {id ? (
          <IpoFailed onRetry={() => void load()} />
        ) : (
          <Nothing>Choose a file from the Book first.</Nothing>
        )}
      </IpoPage>
    );
  const c = p?.counts;
  // the rows that need me come first, then the order in the sheet
  const rows = p ? [...p.rows].sort((a, b) => rank(a) - rank(b) || a.n - b.n) : [];
  return (
    <IpoPage>
      <SubHead
        title="Import my sheet"
        back="/ipo/book"
        sub={p ? `${p.fileName} · ${plural(p.sheets, 'sheet')} · ${plural(p.rows.length, 'row')}` : ' '}
      />
      {!p || !c ? (
        <IpoLoading stats={false} of={COLS} />
      ) : (
        <Cols of={COLS}>
          <Card
            title="Your columns"
            sub={
              p.mappedBy === 'ai'
                ? 'Read by AI from the first 20 rows. Change any.'
                : 'Matched by their names. Change any.'
            }
          >
            {p.columns.map((col) => {
              const fit = p.fits[col];
              return (
                <div key={col} className="ipo-row flex items-center gap-2 py-[9px]">
                  <span className="min-w-0 flex-1 text-[13.5px] font-medium leading-[1.35] [overflow-wrap:anywhere]">
                    {col}
                  </span>
                  <ArrowRight size={14} aria-hidden className="flex-none text-orv-text2" />
                  <select
                    aria-label={`Column ${col}`}
                    value={p.mapping[col] ?? ''}
                    disabled={busy === 'map'}
                    onChange={(e) =>
                      void put('map', 'mapping', {
                        mapping: { ...p.mapping, [col]: (e.target.value || null) as BookField | null },
                      })
                    }
                    className="h-8 w-[101px] flex-none rounded-[10px] border border-orv-line-strong bg-orv-surface overflow-hidden text-ellipsis whitespace-nowrap px-2 text-[13px] font-medium"
                  >
                    <option value="">Not used</option>
                    {BOOK_FIELDS.map((f) => (
                      <option key={f} value={f}>
                        {SHORT(f)}
                      </option>
                    ))}
                  </select>
                  <span
                    title="How many values read as this"
                    className={cn(
                      'tabular w-9 flex-none text-right text-[12px]',
                      fit !== undefined && fit < 90 ? 'text-orv-warning' : 'text-orv-text2',
                    )}
                  >
                    {p.mapping[col] && fit !== undefined ? `${Math.round(fit)}%` : ''}
                  </span>
                </div>
              );
            })}
          </Card>
          <Card
            title={plural(p.rows.length, 'row')}
            aside={
              <span className="flex flex-wrap justify-end gap-2">
                <Chip tone="good">{c.add} ready</Chip>
                {c.ask ? <Chip tone="warn">{c.ask} need you</Chip> : null}
                {c.same ? <Chip>{c.same} already here</Chip> : null}
                {c.skip ? <Chip tone="bad">{c.skip} skipped</Chip> : null}
              </span>
            }
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px]" aria-label="Rows">
                <thead>
                  <tr>
                    <th scope="col" className={th}>
                      Your sheet
                    </th>
                    <th scope="col" className={cn(th, 'w-[30%]')}>
                      ORVYN found
                    </th>
                    <th scope="col" className={th}>
                      Person
                    </th>
                    <th scope="col" className={th}>
                      Allotted
                    </th>
                    <th scope="col" className={cn(th, '!text-right')}>
                      Sold at
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, many).map((r) => (
                    <Row
                      key={r.n}
                      r={r}
                      busy={busy === r.person}
                      onAdd={() => void put(r.person, 'person', { name: r.person, as: 'add' })}
                      onPick={() => setWho(r.person)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > many ? (
              <Act look="ghost" size={32} className="mt-2" onClick={() => setMany(many + STEP * 10)}>
                {rows.length - many} more
              </Act>
            ) : null}
            {c.differs ? (
              <p className="mt-3 text-[12.5px] text-orv-text2">
                {c.differs === 1 ? '1 row’s' : `${c.differs} rows’`} P/L differs from what ORVYN works out
                from the sale price; the sheet’s note is kept.
              </p>
            ) : null}
          </Card>
          <Card label="Ready to bring in">
            <h2 className="mb-1 text-[14px] font-medium text-orv-text2">Ready to bring in</h2>
            <Hero>{plural(c.add, 'row')}</Hero>
            <p className="mb-3.5 mt-1.5 text-[13.5px] text-orv-text2">
              {plural(c.ipos, 'IPO')}
              {p.since ? ` from ${monthYear(p.since)}` : ''}, {plural(c.people, 'person', 'people')}. Nothing
              is saved until you press the button.
            </p>
            <Act
              look="pri"
              size={48}
              className="w-full"
              disabled={!c.add || p.state !== 'preview'}
              busy={busy === 'confirm'}
              onClick={() =>
                void run('confirm', async () => {
                  const r = await api<{ added: number }>(`/ipo/book/imports/${id}/confirm`, {
                    method: 'POST',
                  });
                  router.replace(`/ipo/book?undo=${id}&added=${r.added}`);
                })
              }
            >
              Bring in {plural(c.add, 'row')}
            </Act>
            <p className="mt-2.5 text-[12.5px] text-orv-text2">
              {c.ask ? `The ${c.ask} that need${c.ask === 1 ? 's' : ''} you wait here. ` : ''}You can undo the
              whole import for 30 days.
            </p>
            <Act
              look="ghost"
              size={32}
              className="mt-2 -ml-[13px]"
              onClick={() =>
                void run('drop', async () => {
                  await api(`/ipo/book/imports/${id}`, { method: 'DELETE' });
                  router.replace('/ipo/book');
                })
              }
            >
              Don’t import
            </Act>
          </Card>
        </Cols>
      )}
      {who && p ? (
        <Sheet open onClose={() => setWho(null)} title={`Who is “${who}”?`}>
          <div>
            {p.partners.map((x) => (
              <Line
                key={x.id}
                lead={<PersonTile name={x.name} />}
                title={x.name}
                onClick={() => {
                  void put(who, 'person', { name: who, as: x.id });
                  setWho(null);
                }}
              />
            ))}
            {!p.partners.length ? <Nothing>Nobody in People yet. Add them instead.</Nothing> : null}
          </div>
        </Sheet>
      ) : null}
    </IpoPage>
  );
}

const rank = (r: BookImportRow) => (r.action === 'ask' ? 0 : r.action === 'skip' ? 1 : 2);

function Row({ r, busy, onAdd, onPick }: { r: BookImportRow; busy: boolean; onAdd(): void; onPick(): void }) {
  const skip = r.action === 'skip';
  const ask = r.action === 'ask';
  return (
    <tr className={skip ? 'bg-orv-danger-soft' : ask ? 'bg-orv-warning-soft' : ''}>
      <th scope="row" className={cn(td, 'font-normal text-orv-text2')}>
        {r.ipo || '—'}
      </th>
      <td className={cn(td, 'font-medium')}>
        {skip && r.why ? (
          r.why
        ) : (
          <>
            {r.ipoFound ?? r.ipo}
            {r.ipoOn ? `, ${monthYear(r.ipoOn)}` : ''}
            {r.action === 'same' ? (
              <span className="block text-[12px] font-normal text-orv-text3">already in the Book</span>
            ) : r.issue === 'new' ? (
              <span className="block text-[12px] font-normal text-orv-text3">only you will see it</span>
            ) : null}
          </>
        )}
      </td>
      <td className={td}>
        {r.needs === 'person' ? (
          <>
            “{r.person}”: new person?
            <span className="mt-1 flex gap-1.5">
              <Act look="soft" size={28} busy={busy} onClick={onAdd}>
                Add
              </Act>
              <Act size={28} onClick={onPick}>
                Pick
              </Act>
            </span>
          </>
        ) : r.mine ? (
          'Me'
        ) : (
          <>
            {r.personFound ?? (r.person || '—')}
            {r.personFound && r.personFound.toLowerCase() !== r.person.toLowerCase() ? (
              <span className="block text-[12px] text-orv-text3">“{r.person}”</span>
            ) : null}
          </>
        )}
      </td>
      <td className={td}>{r.allottedLots === null ? '—' : r.allottedLots > 0 ? 'Y' : 'N'}</td>
      <td className={cn(td, 'tabular !text-right')}>
        {r.soldPrice === null ? '—' : `₹${r.soldPrice.toLocaleString('en-IN')}`}
      </td>
    </tr>
  );
}

export default function ImportPage() {
  return (
    <Suspense>
      <Import />
    </Suspense>
  );
}
