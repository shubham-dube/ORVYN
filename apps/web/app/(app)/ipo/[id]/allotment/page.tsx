'use client';

import type { IpoAllot, IpoCaptcha } from '@orvyn/contracts';
import { Check, ExternalLink, MessageCircle, RefreshCw, ScanText, Package, Repeat } from 'lucide-react';
import { use, useCallback, useEffect, useState } from 'react';
import {
  Act,
  act,
  Card,
  Chip,
  Cols,
  IconTile,
  IpoFailed,
  IpoLoading,
  IpoPage,
  Line,
  Nothing,
  PersonTile,
  Stack,
  Stats,
  SubHead,
  td,
  th,
} from '@/components/ipo/kit';
import { QueueSheet } from '@/components/ipo/round-sheets';
import { RoundPersonSheet } from '@/components/ipo/sheets';
import { useSession } from '@/lib/session';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { openChat, useDo, useIpo, waUrl } from '@/lib/ipo-data';
import { clock, daysTo, firstName, inr, longDay, near, pct } from '@/lib/ipo-look';

type Row = IpoAllot['rows'][number];

/** Allotment day (spec 0035 §5, §12): everyone's result, the captchas only I can read, and what the money does. */
export default function AllotmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: a, setData, failed, load } = useIpo<IpoAllot>(`/ipo/issues/${id}/allotment`);
  const { busy, run } = useDo();
  const me = useSession().me?.name ?? '';
  const [person, setPerson] = useState<{ partnerId: string; name: string } | null>(null);
  const [queue, setQueue] = useState<{ kind: 'allotment' | 'settle'; ids: string[] } | null>(null);
  const [at, setAt] = useState<string | null>(null);
  const need = a ? (a.needs.find((n) => (n.applicationId ?? 'me') === at) ?? a.needs[0] ?? null) : null;
  const n = a?.checkedAt ?? [];
  const checked = n.length
    ? `checked ${n
        .slice(-2)
        .map((x) => clock(x))
        .join(' and ')}`
    : null;
  const listed = a?.listingPrice != null;
  return (
    <IpoPage>
      <SubHead
        title={a ? `${a.name} · allotment` : 'Allotment'}
        back={`/ipo/${id}`}
        sub={
          a
            ? [
                a.registrarName ?? 'Registrar not known yet',
                a.allotmentDate
                  ? daysTo(a.allotmentDate) > 0
                    ? `out ${near(a.allotmentDate)}`
                    : daysTo(a.allotmentDate) === 0
                      ? `out today${a.startsAt ? `, ${clock(a.startsAt)}` : ''}`
                      : `was ${near(a.allotmentDate)}`
                  : 'date not out yet',
              ].join(' · ')
            : ' '
        }
      >
        {a?.statusPage ? (
          <a href={a.statusPage} target="_blank" rel="noreferrer" className={act('ghost')}>
            Their page <ExternalLink size={14} aria-hidden />
          </a>
        ) : null}
        {a ? (
          <Act
            busy={busy === 'check'}
            disabled={!a.canCheck}
            onClick={() =>
              void run('check', async () => {
                await api(`/ipo/issues/${id}/allotment`, { method: 'POST' });
                await load();
              })
            }
          >
            {busy === 'check' ? null : <RefreshCw size={16} aria-hidden />}
            Check again
          </Act>
        ) : null}
      </SubHead>
      {failed ? <IpoFailed onRetry={() => void load()} /> : null}
      {!a && !failed ? <IpoLoading of="minmax(0,1.6fr) minmax(0,1fr)" /> : null}
      {a ? (
        <>
          <Stats
            items={[
              {
                k: 'Allotted',
                v: `${a.allotted} of ${a.of}`,
                tone: a.allotted ? 'good' : undefined,
                sub: a.allottedNames.length
                  ? `${a.allottedNames.slice(0, 4).join(', ')}${a.allottedNames.length > 4 ? ` and ${a.allottedNames.length - 4} more` : ''}`
                  : 'nobody yet',
              },
              {
                k: 'Shares coming',
                v: `${a.lots} lot${a.lots === 1 ? '' : 's'}`,
                sub: `${inr(a.lotsMinor)} at the issue price`,
              },
              {
                k: 'Unblocked',
                v: inr(a.unblockedMinor),
                sub: a.keep
                  ? `${a.keep} ${a.keep === 1 ? 'person keeps' : 'people keep'} it for next time`
                  : 'nothing back yet',
              },
              {
                k: listed ? 'Listed' : 'Lists',
                v: a.listingDate ? longDay(a.listingDate) : 'soon',
                sub: listed
                  ? `at ₹${a.listingPrice}`
                  : a.gmp !== null
                    ? `GMP ₹${a.gmp}${a.gainPct !== null ? `, about ${pct(Math.round(a.gainPct))}` : ''}`
                    : 'no GMP yet',
              },
            ]}
          />
          <Cols of="minmax(0,1.6fr) minmax(0,1fr)">
            <Card
              title="Everyone"
              aside={
                <span className="text-[13px] text-orv-text2">
                  {checked ??
                    (a.startsAt && Date.parse(a.startsAt) > Date.now()
                      ? `first check ${near(a.startsAt)}, ${clock(a.startsAt)}`
                      : 'not checked yet')}
                </span>
              }
            >
              {a.rows.length ? (
                <div className="-mx-1 overflow-x-auto px-1">
                  <table className="w-full min-w-[600px]">
                    <thead>
                      <tr>
                        <th scope="col" className={cn(th, 'w-[30%]')}>
                          Person
                        </th>
                        <th scope="col" className={cn(th, 'w-[24%]')}>
                          Checked with
                        </th>
                        <th scope="col" className={cn(th, 'w-[20%]')}>
                          Result
                        </th>
                        <th scope="col" className={cn(th, 'w-[26%]')}>
                          Money
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.rows.map((r) => (
                        <AllotRow
                          key={r.applicationId ?? 'me'}
                          r={r}
                          me={me}
                          onPerson={() => r.partnerId && setPerson({ partnerId: r.partnerId, name: r.name })}
                          onAsk={() => {
                            const open = () =>
                              r.partnerId && setPerson({ partnerId: r.partnerId, name: r.name });
                            openChat(async () => {
                              const all = await api<{ id: string; phone: string }[]>('/ipo/pool/partners');
                              const phone = all.find((x) => x.id === r.partnerId)?.phone;
                              if (!phone) {
                                open();
                                throw new Error('no phone');
                              }
                              return waUrl(
                                phone,
                                `Hi ${firstName(r.name)}, could you send me your application number for ${a.name}? I’ll check your allotment with it.`,
                              );
                            });
                          }}
                          onNeed={() => {
                            setAt(r.applicationId ?? 'me');
                            document.getElementById('needs-you')?.scrollIntoView({ behavior: 'smooth' });
                          }}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Nothing>Nobody applied to this one.</Nothing>
              )}
            </Card>
            <Stack>
              {need ? (
                <div id="needs-you">
                  <NeedCard
                    key={`${need.applicationId ?? 'me'}:${need.kind}`}
                    issueId={id}
                    a={a}
                    need={need}
                    onDone={() => void load()}
                    onLooked={async (got) => {
                      const ok = await run('looked', async () => {
                        if (need.applicationId)
                          await api(`/ipo/pool/applications/${need.applicationId}`, {
                            method: 'PUT',
                            body: { allottedLots: got ? 1 : 0 },
                          });
                        else
                          await api(`/ipo/issues/${id}/decision`, {
                            method: 'PUT',
                            body: { decision: got ? 'allotted' : 'not_allotted' },
                          });
                        setData(await api<IpoAllot>(`/ipo/issues/${id}/allotment`));
                      });
                      if (ok) setAt(null);
                    }}
                  />
                </div>
              ) : null}
              <Card title="What happens to the money">
                {a.money.length ? (
                  a.money.map((m, i) => (
                    <Line
                      key={i}
                      lead={
                        <IconTile tone={m.kind === 'shares' ? 'good' : 'accent'}>
                          {m.kind === 'shares' ? <Package size={17} /> : <Repeat size={17} />}
                        </IconTile>
                      }
                      title={m.title}
                      sub={m.sub}
                      value={inr(m.amountMinor)}
                      note={m.note ?? undefined}
                    />
                  ))
                ) : (
                  <Nothing>Shows as results come in: who holds shares, and who keeps their money.</Nothing>
                )}
                {a.roundId && (a.tell.length || a.askBack.length) ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {a.tell.length ? (
                      <Act onClick={() => setQueue({ kind: 'allotment', ids: a.tell })}>
                        <MessageCircle size={16} aria-hidden /> Tell everyone
                      </Act>
                    ) : null}
                    {a.askBack.length ? (
                      <Act
                        look="ghost"
                        onClick={() => setQueue({ kind: 'settle', ids: a.askBack.map((x) => x.partnerId) })}
                      >
                        Ask for it back
                      </Act>
                    ) : null}
                  </div>
                ) : null}
              </Card>
            </Stack>
          </Cols>
        </>
      ) : null}
      {person && a?.roundId ? (
        <RoundPersonSheet
          roundId={a.roundId}
          row={person}
          onClose={() => setPerson(null)}
          onChanged={() => void load()}
        />
      ) : null}
      {queue && a?.roundId ? (
        <QueueSheet
          roundId={a.roundId}
          kind={queue.kind}
          ids={queue.ids}
          onKind={(kind) => setQueue({ ...queue, kind: kind as 'allotment' })}
          onClose={() => setQueue(null)}
        />
      ) : null}
    </IpoPage>
  );
}

function AllotRow({
  r,
  me,
  onPerson,
  onNeed,
  onAsk,
}: {
  r: Row;
  me: string;
  onPerson(): void;
  onNeed(): void;
  onAsk(): void;
}) {
  const self = r.partnerId === null;
  const name = self
    ? me
      ? `Me (${firstName(me)})`
      : 'Me'
    : `${r.name}${r.forName ? `, for ${firstName(r.forName)}` : ''}`;
  const who = (
    <span className="flex items-center gap-2.5">
      <PersonTile name={self ? me || 'Me' : r.name} me={self} size={30} />
      <span>{name}</span>
    </span>
  );
  return (
    <tr>
      <th scope="row" className={cn(td, 'font-medium')}>
        {self ? (
          who
        ) : (
          <button type="button" onClick={onPerson} className="text-left hover:underline">
            {who}
          </button>
        )}
      </th>
      <td className={cn(td, 'tabular text-[13px] text-orv-text2')}>{r.checkedWith ?? '—'}</td>
      <td className={td}>
        <Chip tone={r.result.tone}>
          {r.result.icon === 'check' ? (
            <Check size={13} aria-hidden />
          ) : r.result.icon === 'scan' ? (
            <ScanText size={13} aria-hidden />
          ) : null}
          {r.result.text}
        </Chip>
      </td>
      <td className={cn(td, 'text-[13px] text-orv-text2')}>
        {r.action === 'captcha' ? (
          <Act look="soft" size={30} onClick={onNeed}>
            Type it
          </Act>
        ) : r.action === 'look' ? (
          <Act look="soft" size={30} onClick={onNeed}>
            Look it up
          </Act>
        ) : r.action === 'ask' && !self ? (
          <Act size={30} onClick={onAsk}>
            <MessageCircle size={14} aria-hidden /> Ask them
          </Act>
        ) : r.action === 'pan' ? (
          'Add your PAN in settings'
        ) : (
          (r.money ?? '—')
        )}
      </td>
    </tr>
  );
}

/** One result only I can get: read the registrar's captcha, or look it up on their page. */
function NeedCard({
  issueId,
  a,
  need,
  onDone,
  onLooked,
}: {
  issueId: string;
  a: IpoAllot;
  need: IpoAllot['needs'][number];
  onDone(): void;
  onLooked(got: boolean): void;
}) {
  const { busy, run } = useDo();
  const [pic, setPic] = useState<IpoCaptcha | null>(null);
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState(false);
  const who = need.partnerId ? firstName(need.name) : 'you';
  const i = a.needs.indexOf(need) + 1;
  const ask = useCallback(
    () =>
      run('pic', async () => {
        const r = await api<{ captcha: IpoCaptcha | null }>(`/ipo/issues/${issueId}/captcha`, {
          method: 'POST',
          body: { applicationId: need.applicationId },
        });
        setText('');
        setPic(r.captcha);
        // it answered without asking this time
        if (!r.captcha) onDone();
      }),
    // one picture per person, not per render
    [issueId, need.applicationId],
  );
  useEffect(() => {
    if (need.kind === 'captcha') void ask();
  }, [ask, need.kind]);
  const head = {
    title: `${a.needs.length} need${a.needs.length === 1 ? 's' : ''} you`,
    aside:
      a.needs.length > 1 ? (
        <span className="text-[13px] text-orv-text2">
          {i} of {a.needs.length}
        </span>
      ) : null,
  };
  if (need.kind === 'look')
    return (
      <Card {...head} sub={`${a.registrarShort} can’t be asked for ${who} from here. Look on their page.`}>
        <div className="flex flex-col gap-3">
          {a.statusPage ? (
            <a href={a.statusPage} target="_blank" rel="noreferrer" className={act('out', 40)}>
              Open {a.registrarShort}’s page <ExternalLink size={14} aria-hidden />
            </a>
          ) : null}
          <div className="flex gap-2">
            <Act look="pri" size={40} className="!flex-1" onClick={() => onLooked(true)}>
              Allotted
            </Act>
            <Act size={40} className="!flex-1" onClick={() => onLooked(false)}>
              Not allotted
            </Act>
          </div>
        </div>
      </Card>
    );
  return (
    <Card {...head} sub={`${a.registrarShort} asks a captcha for ${who}. Type what it says.`}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          void run('answer', async () => {
            const r = await api<{ captcha: IpoCaptcha | null; wrong: boolean }>(
              `/ipo/issues/${issueId}/captcha/answer`,
              { method: 'POST', body: { applicationId: need.applicationId, text: text.trim() } },
            );
            setWrong(r.wrong);
            setText('');
            setPic(r.captcha);
            if (!r.captcha) onDone();
          });
        }}
      >
        {pic ? (
          <img
            src={pic.image}
            alt={`Captcha from ${a.registrarShort}`}
            className="h-[84px] w-full rounded-[12px] border border-orv-line bg-white object-contain p-2"
          />
        ) : (
          <div className="skeleton h-[84px] !rounded-[12px]" />
        )}
        <label htmlFor="captcha" className="text-[13px] text-orv-text2">
          {wrong ? <span className="text-orv-danger">That wasn’t it. Try this one.</span> : 'What it says'}
        </label>
        <input
          id="captcha"
          aria-label={`Captcha for ${who}`}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Type the letters"
          className="field-ring tabular h-11 w-full rounded-[12px] px-3 text-[15px] font-semibold tracking-[.12em] outline-none placeholder:font-semibold placeholder:text-orv-text3"
        />
        <div className="flex gap-2">
          <Act
            type="submit"
            look="pri"
            size={40}
            className="!flex-1"
            busy={busy === 'answer'}
            disabled={!pic || !text.trim()}
          >
            Check {who}
          </Act>
          <Act size={40} busy={busy === 'pic'} onClick={() => void ask()}>
            <RefreshCw size={15} aria-hidden /> New picture
          </Act>
        </div>
      </form>
    </Card>
  );
}
