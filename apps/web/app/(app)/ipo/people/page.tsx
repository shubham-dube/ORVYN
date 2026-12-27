'use client';

import type { IpoPersonPage, IpoPersonRow, IpoSettle } from '@orvyn/contracts';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Contact,
  IdCard,
  LockKeyhole,
  MessageCircle,
  Percent,
  Plus,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useRef, useState } from 'react';
import {
  Act,
  Card,
  Cols,
  IconTile,
  IpoFailed,
  IpoLoading,
  IpoPage,
  IpoTabs,
  Line,
  Nothing,
  PersonTile,
  Pick,
  Stack,
  td,
  th,
  Tile,
} from '@/components/ipo/kit';
import { RecordMoney } from '@/components/ipo/record';
import { SendSheet } from '@/components/ipo/sheets';
import { type Partner, PartnerSheet, parseVcf } from '@/components/pool';
import { Sheet, Switch, useToast } from '@/components/ui/bits';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { openChat, useDo, useIpo, waUrl } from '@/lib/ipo-data';
import { dayMonth, firstName, inr } from '@/lib/ipo-look';

const GROUPS = [
  ['ready', 'Ready'],
  ['ask', 'Ask first'],
  ['backer', 'Backers'],
  ['checked', 'Checked only'],
  ['quiet', 'Quiet'],
  ['archived', 'Archived'],
] as const;
type Group = (typeof GROUPS)[number][0];
const groupOf = (p: IpoPersonRow): Group =>
  p.way === 'archived' || p.way === 'quiet'
    ? p.way
    : p.role === 'backer' || p.role === 'checked'
      ? p.role
      : p.way;
type Show = 'all' | 'ready' | 'ask' | 'quiet' | 'archived';

/** People (spec 0035 §9, §12): who applies with me, how they work, what they hold, their IPOs. */
function People() {
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const { data, failed, load } = useIpo<IpoPersonRow[]>('/ipo/people');
  const { run } = useDo();
  const [show, setShow] = useState<Show>('all');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<Partner | 'new' | null>(null);
  const [stamp, setStamp] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  const picked = params.get('id');
  const live = useMemo(() => (data ?? []).filter((p) => p.way !== 'archived'), [data]);
  const shown = (show === 'archived' ? (data ?? []).filter((p) => p.way === 'archived') : live).filter(
    (p) =>
      (show === 'all' || show === 'archived' || groupOf(p) === show) &&
      `${p.name} ${p.phone} ${p.upi}`.toLowerCase().includes(q.trim().toLowerCase()),
  );
  const groups = GROUPS.map(([k, word]) => ({ k, word, rows: shown.filter((p) => groupOf(p) === k) })).filter(
    (g) => g.rows.length,
  );
  const id = picked ?? groups[0]?.rows[0]?.id ?? live[0]?.id ?? null;
  const count = (g: Group) => (data ?? []).filter((p) => groupOf(p) === g).length;
  const editOne = (partnerId: string) =>
    void run('edit', async () => {
      const all = await api<Partner[]>('/ipo/pool/partners');
      setEdit(all.find((p) => p.id === partnerId) ?? null);
    });
  const changed = () => {
    void load();
    setStamp((n) => n + 1);
  };
  const importVcf = async (f: File) => {
    const people = parseVcf(await f.text());
    if (!people.length) {
      toast({ title: 'No contacts found in that file', tone: 'danger' });
      return;
    }
    await run('import', async () => {
      const r = await api<{ added: number; skipped: number }>('/ipo/pool/partners/import', {
        method: 'POST',
        body: { people },
      });
      toast({
        title: `Added ${r.added} ${r.added === 1 ? 'person' : 'people'}`,
        body: r.skipped ? `${r.skipped} already there.` : 'They start at Ask first.',
        tone: 'success',
      });
      changed();
    });
  };
  return (
    <IpoPage>
      <IpoTabs tab="People" onChanged={changed} />
      {failed ? <IpoFailed onRetry={() => void load()} /> : null}
      {!data && !failed ? <IpoLoading stats={false} of="360px minmax(0,1fr)" /> : null}
      {data ? (
        <Cols of="360px minmax(0,1fr)">
          <section
            aria-label="Everyone"
            className={cn(
              'mv-panel min-w-0 rounded-[20px] border border-orv-line bg-orv-surface p-3.5',
              picked && 'hidden lg:block',
            )}
          >
            <div className="px-2 pt-1">
              <input
                type="search"
                aria-label="Search people"
                placeholder="Search people"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className="field-ring h-[38px] w-full rounded-[10px] px-3 text-[15px] outline-none placeholder:text-orv-text2"
              />
              <div role="group" aria-label="Show" className="mb-2 mt-2.5 flex flex-wrap gap-1.5">
                {(
                  [
                    ['all', 'All', live.length],
                    ['ready', 'Ready', count('ready')],
                    ['ask', 'Ask first', count('ask')],
                    ['quiet', 'Quiet', count('quiet')],
                    ['archived', 'Archived', count('archived')],
                  ] as const
                ).map(([k, word, n]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={show === k}
                    onClick={() => setShow(k)}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors',
                      show === k
                        ? 'border-transparent bg-orv-inverse text-orv-on-inverse'
                        : 'border-orv-line-strong bg-orv-surface hover:bg-orv-raised',
                    )}
                  >
                    {word}
                    <span className={cn('tabular', show === k ? 'opacity-75' : 'text-orv-text2')}>{n}</span>
                  </button>
                ))}
              </div>
            </div>
            {groups.map((g) => (
              <div key={g.k} role="group" aria-label={g.word}>
                <div className="flex justify-between px-3 pb-1 pt-2.5 text-[12px] font-medium text-orv-text2">
                  <span>{g.word}</span>
                  {g.k === 'quiet' ? <span>kept at the bottom</span> : null}
                </div>
                {g.rows.map((p) => {
                  const on = p.id === id;
                  const checked = g.k === 'checked';
                  return (
                    <Link
                      key={p.id}
                      href={`/ipo/people?id=${p.id}`}
                      scroll={false}
                      aria-current={on ? 'true' : undefined}
                      className={cn(
                        'orv-row-press flex items-center gap-3 !rounded-[14px] px-3 py-[9px] transition-colors',
                        on ? 'lg:bg-orv-accent-soft' : 'hover:bg-orv-raised',
                        (g.k === 'quiet' || g.k === 'archived') && 'opacity-[.62]',
                      )}
                    >
                      <PersonTile name={p.name} unknown={checked} quiet={g.k === 'quiet'} />
                      <span className="min-w-0 flex-1">
                        <span className={cn('block truncate', on ? 'font-semibold' : 'font-medium')}>
                          {p.name}
                        </span>
                        <span className="block truncate text-[12.5px] text-orv-text2">{p.sub}</span>
                      </span>
                      {checked ? null : (
                        <span
                          className={cn(
                            'tabular whitespace-nowrap font-semibold',
                            p.balanceMinor < 0 && 'text-orv-warning',
                            !p.balanceMinor && 'text-orv-text2',
                          )}
                        >
                          {inr(p.balanceMinor)}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            ))}
            {!groups.length ? (
              <p className="px-3 py-4 text-[13px] text-orv-text2">
                {data.length
                  ? 'Nobody here.'
                  : 'Add the people whose accounts apply with you, or import your contacts.'}
              </p>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-2 border-t border-orv-line px-2 pb-1 pt-3">
              <input
                ref={file}
                type="file"
                accept=".vcf,text/vcard,text/x-vcard"
                className="hidden"
                aria-label="Import contacts from a .vcf file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void importVcf(f);
                }}
              />
              <Act size={34} onClick={() => file.current?.click()}>
                <Contact size={16} aria-hidden /> Import contacts
              </Act>
              <Act size={34} onClick={() => setEdit('new')}>
                <Plus size={16} aria-hidden /> Add person
              </Act>
            </div>
          </section>
          <div className={cn('min-w-0', !picked && 'hidden lg:block')}>
            {picked ? (
              <button
                type="button"
                className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-orv-text2 lg:hidden"
                onClick={() => router.push('/ipo/people', { scroll: false })}
              >
                <ArrowLeft size={15} aria-hidden /> Everyone
              </button>
            ) : null}
            {id ? (
              <Person
                key={id}
                id={id}
                stamp={stamp}
                onEdit={() => editOne(id)}
                onChanged={() => void load()}
              />
            ) : (
              <Card label="Nobody yet">
                <Nothing>Pick someone to see their money and IPOs.</Nothing>
              </Card>
            )}
          </div>
        </Cols>
      ) : null}
      {edit ? (
        <PartnerSheet
          partner={edit === 'new' ? null : edit}
          onClose={() => setEdit(null)}
          onSaved={changed}
        />
      ) : null}
    </IpoPage>
  );
}

function Person({
  id,
  stamp,
  onEdit,
  onChanged,
}: {
  id: string;
  stamp: number;
  onEdit(): void;
  onChanged(): void;
}) {
  const { data: p, failed, load } = useIpo<IpoPersonPage>(`/ipo/people/${id}?v=${stamp}`);
  const { run } = useDo();
  const [open, setOpen] = useState<'send' | 'back' | 'all' | null>(null);
  const [record, setRecord] = useState<IpoSettle['record'] | null>(null);
  if (failed) return <IpoFailed onRetry={() => void load()} />;
  if (!p)
    return (
      <div role="status" aria-label="Loading" className="flex flex-col gap-4">
        <div className="skeleton h-[196px] !rounded-[20px]" />
        <div className="skeleton h-[122px] !rounded-[20px]" />
        <div className="skeleton h-[260px] !rounded-[20px]" />
      </div>
    );
  const r = p.row;
  const who = firstName(r.name);
  const s = p.stats;
  const checked = r.role === 'checked';
  const all = () => {
    void load();
    onChanged();
  };
  const share =
    p.share.kind === 'none'
      ? 'Nothing: the profit is yours'
      : p.share.kind === 'percent'
        ? `Keeps ${p.share.value}% of the profit`
        : `Keeps ₹${p.share.value.toLocaleString('en-IN')} an allotment`;
  return (
    <Stack>
      <Card label={r.name}>
        <div className="flex flex-wrap items-start gap-4">
          <PersonTile name={r.name} size={52} unknown={checked} quiet={r.way === 'quiet'} />
          <div className="min-w-0 flex-[1_1_260px]">
            <h2 className="text-[22px] font-semibold leading-[1.3] tracking-[-0.02em]">{r.name}</h2>
            <p className="text-orv-text2 [overflow-wrap:anywhere]">
              {[p.relation, r.phone, r.upi].filter(Boolean).join(' · ') || 'No phone or UPI ID yet'}
            </p>
            <div className="mt-2.5">
              <Pick
                label={`How ${who} works`}
                value={r.way}
                onChange={(way) =>
                  void run('way', async () => {
                    const one = (await api<Partner[]>('/ipo/pool/partners')).find((x) => x.id === id)!;
                    await api(`/ipo/pool/partners/${id}`, {
                      method: 'PUT',
                      body: { ...one, way, active: way !== 'archived' },
                    });
                    all();
                  })
                }
                options={[
                  ['ready', 'Ready'],
                  ['ask', 'Ask first'],
                  ['quiet', 'Quiet'],
                  ['archived', 'Archive'],
                ]}
              />
            </div>
          </div>
          {checked ? null : (
            <div className="text-left sm:text-right">
              <span className="block text-[13px] text-orv-text2">
                {r.balanceMinor < 0 ? 'You hold of theirs' : 'Holds of yours'}
              </span>
              <span
                className={cn(
                  'tabular block text-[30px] font-semibold leading-[1.2] tracking-[-0.03em]',
                  r.balanceMinor < 0 && 'text-orv-warning',
                )}
              >
                {inr(Math.abs(r.balanceMinor))}
              </span>
              {p.holdsAs ? <span className="block text-[12.5px] text-orv-text2">{p.holdsAs}</span> : null}
            </div>
          )}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {checked ? null : (
            <>
              <Act look="pri" onClick={() => setOpen('send')}>
                <ArrowUpRight size={16} aria-hidden /> Send {inr(p.sendMinor)}
              </Act>
              <Act
                onClick={() =>
                  void run('rec', async () => {
                    setRecord((await api<IpoSettle>('/ipo/settle')).record);
                    setOpen('back');
                  })
                }
              >
                <ArrowDownLeft size={16} aria-hidden /> Received
              </Act>
            </>
          )}
          <Act
            disabled={!r.phone}
            title={r.phone ? undefined : 'Add their phone first'}
            onClick={() =>
              openChat(async () => {
                if (p.sendRound) {
                  const [x] = await api<{ url: string }[]>(`/ipo/pool/rounds/${p.sendRound.id}/messages`, {
                    method: 'POST',
                    body: { partnerIds: [id], kind: 'ask' },
                  }).catch(() => []);
                  if (x) return x.url;
                }
                return waUrl(r.phone, `Hi ${who}, `);
              })
            }
          >
            <MessageCircle size={16} aria-hidden /> Message
          </Act>
          {r.balanceMinor > 0 && r.phone ? (
            <Act
              look="ghost"
              onClick={() =>
                openChat(async () =>
                  waUrl(
                    r.phone,
                    `Hi ${who}, could you send back the ${inr(r.balanceMinor)} when you get a minute? Thank you!`,
                  ),
                )
              }
            >
              Ask for it back
            </Act>
          ) : null}
        </div>
      </Card>
      {checked ? null : (
        <Card label="Record">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Tile
              k="Answered"
              v={s.asked ? `${s.answered} of ${s.asked}` : '—'}
              sub={s.asked ? 'asks this year' : 'not asked yet'}
            />
            <Tile k="Applied" v={s.applied} sub={s.missed ? `missed ${s.missed}` : 'never missed'} />
            <Tile
              k="Allotted"
              v={s.allotted}
              sub={s.applied ? `${Math.round((s.allotted / s.applied) * 100)}%` : ' '}
            />
            <Tile
              k="Your net from them"
              v={inr(s.netMinor, s.netMinor > 0)}
              tone={s.netMinor > 0 ? 'good' : s.netMinor < 0 ? 'warn' : undefined}
              sub="after their share"
            />
          </div>
        </Card>
      )}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        {checked ? null : (
          <Card
            title={`Money with ${who}`}
            aside={
              p.money.length > 4 ? (
                <button
                  type="button"
                  className="text-[13px] font-medium text-orv-accent-ink hover:underline"
                  onClick={() => setOpen('all')}
                >
                  All of it
                </button>
              ) : null
            }
          >
            <Moves rows={p.money.slice(0, 4)} />
            {p.money.length ? (
              <p className="mt-2.5 text-[12.5px] text-orv-text2">
                + they hold more of yours · − it came back to you
              </p>
            ) : null}
          </Card>
        )}
        <Card title="For allotment checks">
          <Line
            lead={
              <IconTile>
                <IdCard size={17} />
              </IconTile>
            }
            title="PAN"
            sub={
              p.panVaultOnly
                ? 'In your Vault only'
                : p.pan
                  ? `${p.pan} · checks run by themselves`
                  : 'Not added yet'
            }
          >
            {p.panVaultOnly ? null : (
              <Act size={30} onClick={onEdit}>
                {p.pan ? 'Change' : 'Add'}
              </Act>
            )}
          </Line>
          <Line
            lead={
              <IconTile>
                <LockKeyhole size={17} />
              </IconTile>
            }
            title="Keep PAN in the Vault only"
            sub="Then you check their allotments yourself"
          >
            <Switch
              label="Keep PAN in the Vault only"
              checked={p.panVaultOnly}
              onChange={(vaultOnly) =>
                void run('vault', async () => {
                  await api(`/ipo/pool/partners/${id}/pan`, { method: 'PUT', body: { vaultOnly } });
                  await load();
                })
              }
            />
          </Line>
          <Line
            lead={
              <IconTile>
                <Percent size={17} />
              </IconTile>
            }
            title="Their share"
            sub={share}
          >
            <Act size={30} onClick={onEdit}>
              Change
            </Act>
          </Line>
        </Card>
      </div>
      <Card title="Their IPOs">
        {p.ipos.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px]">
              <thead>
                <tr>
                  <th scope="col" className={th}>
                    IPO
                  </th>
                  <th scope="col" className={th}>
                    Result
                  </th>
                  <th scope="col" className={cn(th, '!text-right')}>
                    Gain
                  </th>
                  <th scope="col" className={cn(th, '!text-right')}>
                    Their share
                  </th>
                  <th scope="col" className={cn(th, '!text-right')}>
                    State
                  </th>
                </tr>
              </thead>
              <tbody>
                {p.ipos.map((i) => (
                  <tr key={i.applicationId}>
                    <th scope="row" className={cn(td, 'font-medium')}>
                      <Link href={`/ipo/${i.issueId}`} className="hover:underline">
                        {i.ipo}
                      </Link>
                    </th>
                    <td className={cn(td, 'text-orv-text2')}>{i.result}</td>
                    <td className={cn(td, 'tabular !text-right')}>
                      {i.gainMinor === null ? '—' : inr(i.gainMinor)}
                    </td>
                    <td className={cn(td, 'tabular !text-right text-orv-text2')}>
                      {i.shareMinor ? inr(-i.shareMinor) : '—'}
                    </td>
                    <td className={cn(td, '!text-right text-[13px] text-orv-text2')}>{i.state || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Nothing>None yet.</Nothing>
        )}
      </Card>
      {open === 'send' ? (
        <SendSheet
          partnerId={id}
          name={r.name}
          upi={r.upi}
          amountMinor={p.sendMinor}
          round={p.sendRound}
          onClose={() => setOpen(null)}
          onDone={all}
        />
      ) : null}
      {open === 'back' && record ? (
        <Sheet open onClose={() => setOpen(null)} title={`Money with ${who}`}>
          <RecordOne
            record={record}
            id={id}
            balanceMinor={r.balanceMinor}
            onDone={() => {
              setOpen(null);
              all();
            }}
          />
        </Sheet>
      ) : null}
      {open === 'all' ? (
        <Sheet open onClose={() => setOpen(null)} title={`Money with ${who}`}>
          <Moves rows={p.money} />
        </Sheet>
      ) : null}
    </Stack>
  );
}

function RecordOne({
  record,
  id,
  balanceMinor,
  onDone,
}: {
  record: IpoSettle['record'];
  id: string;
  balanceMinor: number;
  onDone(): void;
}) {
  const start = useMemo(
    () => ({
      partnerId: id,
      way: 'back' as const,
      ...(balanceMinor > 0 ? { amountMinor: balanceMinor } : {}),
    }),
    [id, balanceMinor],
  );
  return <RecordMoney record={record} start={start} onDone={onDone} />;
}

function Moves({ rows }: { rows: IpoPersonPage['money'] }) {
  if (!rows.length) return <Nothing>No money between you yet.</Nothing>;
  return (
    <>
      {rows.map((m) => (
        <Line
          key={m.id}
          pad={8}
          lead={
            <span className="tabular w-[50px] flex-none text-[13px] text-orv-text2">{dayMonth(m.on)}</span>
          }
          title={m.title}
          sub={m.sub}
          value={inr(m.amountMinor, m.amountMinor > 0)}
          tone={m.amountMinor < 0 ? 'good' : undefined}
        />
      ))}
    </>
  );
}

export default function PeoplePage() {
  return (
    <Suspense>
      <People />
    </Suspense>
  );
}
