'use client';

import type { IpoDesk, IpoDeskIssue, IpoNeed } from '@orvyn/contracts';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Clock,
  ExternalLink,
  IdCard,
  MessageCircle,
  ScanText,
  Search,
  UserMinus,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import {
  Act,
  ActLink,
  Card,
  Chip,
  Cols,
  CompanyTile,
  IconTile,
  IpoFailed,
  IpoLoading,
  IpoPage,
  IpoTabs,
  Line,
  Nothing,
  RoundBar,
  Stack,
  Stats,
  Tile,
} from '@/components/ipo/kit';
import { QueueSheet } from '@/components/ipo/round-sheets';
import { WhoSheet } from '@/components/ipo/sheets';
import { StartRoundSheet } from '@/components/pool';
import { api } from '@/lib/api';
import { openChat, useDo, useIpo } from '@/lib/ipo-data';
import { crore, dayMonth, inr, moment, pct, pct1, rupees, times } from '@/lib/ipo-look';

type Open =
  | { is: 'ask'; roundId: string }
  | { is: 'plan'; issue: IpoDeskIssue }
  | { is: 'who'; need: Extract<IpoNeed, { kind: 'sms' }> }
  | null;

/** The desk (spec 0035 §12): what's open, what comes after bidding, what needs me, and the month's money. */
function Desk() {
  const q = useSearchParams();
  const router = useRouter();
  // links from before the People page
  useEffect(() => {
    if (q.get('tab') === 'people' || q.get('tab') === 'pool') router.replace('/ipo/people');
  }, [q, router]);
  const { data: d, failed, load } = useIpo<IpoDesk>('/ipo/desk');
  const { busy, run } = useDo();
  const [open, setOpen] = useState<Open>(null);
  const change = (key: string, work: () => Promise<unknown>, done?: string) =>
    run(
      key,
      async () => {
        await work();
        await load();
      },
      done,
    );

  const [main, ...rest] = d?.issues ?? [];
  return (
    <IpoPage>
      <IpoTabs tab="Desk" onChanged={() => void load()} />
      {failed ? <IpoFailed onRetry={() => void load()} /> : null}
      {!d && !failed ? <IpoLoading /> : null}
      {d ? (
        <>
          <Stats
            items={[
              {
                k: 'With people',
                v: inr(d.stats.withPeopleMinor),
                sub:
                  d.stats.withPeople === 1
                    ? '1 person holds your money'
                    : `${d.stats.withPeople} people hold your money`,
              },
              { k: 'Blocked for IPOs', v: inr(d.stats.blockedMinor), sub: d.stats.blockedSub },
              {
                k: 'Card cash for IPOs',
                v: inr(d.stats.cardCashMinor),
                sub: d.stats.cardCashMinor ? `cost ${inr(d.stats.cardCostMinor)} so far` : 'none this month',
              },
              {
                k: 'Net this month',
                v: inr(d.stats.netMonthMinor, d.stats.netMonthMinor > 0),
                tone: d.stats.netMonthMinor > 0 ? 'good' : d.stats.netMonthMinor < 0 ? 'warn' : undefined,
                sub: 'after costs and shares',
              },
            ]}
          />
          <Cols of="minmax(0,1.7fr) minmax(0,1fr)">
            <Stack>
              {main ? (
                <MainIssue
                  i={main}
                  onAsk={(roundId) => setOpen({ is: 'ask', roundId })}
                  onPlan={() => setOpen({ is: 'plan', issue: main })}
                />
              ) : (
                <Card label="Open and upcoming">
                  <p className="font-medium">Nothing open right now</p>
                  <p className="text-[13px] text-orv-text2">
                    {d.feed.ready
                      ? 'The next IPO shows here as soon as its dates are out.'
                      : 'No market feed is connected yet. Add an IPO by hand from settings.'}
                  </p>
                </Card>
              )}
              {rest.length ? (
                <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
                  {rest.map((i) => (
                    <SmallIssue
                      key={i.id}
                      i={i}
                      busy={busy === `skip:${i.id}`}
                      onPlan={() => setOpen({ is: 'plan', issue: i })}
                      onAsk={(roundId) => setOpen({ is: 'ask', roundId })}
                      onSkip={() =>
                        void change(
                          `skip:${i.id}`,
                          () =>
                            api(`/ipo/issues/${i.id}/decision`, {
                              method: 'PUT',
                              body: { decision: 'skipped' },
                            }),
                          `Skipped ${i.name}`,
                        )
                      }
                    />
                  ))}
                </div>
              ) : null}
              <Card title="After bidding" sub="Allotment and listing">
                {d.after.length ? (
                  d.after.map((a) => (
                    <Line
                      key={a.issueId}
                      lead={<CompanyTile name={a.name} logo={a.logo} />}
                      title={a.name}
                      sub={a.sub}
                      pad={10}
                      href={`/ipo/${a.issueId}`}
                    >
                      {a.chip ? (
                        <span className={a.action ? 'hidden sm:block' : ''}>
                          <Chip tone={a.action === 'sell' ? 'accent' : a.chip.tone}>{a.chip.text}</Chip>
                        </span>
                      ) : null}
                      {a.action ? (
                        <ActLink
                          size={32}
                          href={
                            a.action === 'allotment' ? `/ipo/${a.issueId}/allotment` : `/ipo/${a.issueId}`
                          }
                        >
                          {a.action === 'allotment' ? 'See all' : 'Record sales'}
                        </ActLink>
                      ) : null}
                    </Line>
                  ))
                ) : (
                  <Nothing>IPOs you applied to wait here from closing until they’re sold.</Nothing>
                )}
              </Card>
            </Stack>
            <Stack>
              <NeedsYou
                needs={d.needs}
                busy={busy}
                onChange={change}
                onWho={(need) => setOpen({ is: 'who', need })}
              />
              <ThisMonth m={d.month} />
            </Stack>
          </Cols>
          {d.feed.credit ? (
            <p className="mt-4 text-[12px] text-orv-text3">
              Data:{' '}
              <a className="underline" href={d.feed.credit} target="_blank" rel="noreferrer">
                {d.feed.name} <ExternalLink size={10} className="inline" aria-hidden />
              </a>{' '}
              · GMP is unofficial · not investment advice
            </p>
          ) : null}
        </>
      ) : null}

      {open?.is === 'ask' ? (
        <QueueSheet
          roundId={open.roundId}
          kind="tell"
          ids={[]}
          onKind={() => undefined}
          onClose={() => {
            setOpen(null);
            void load();
          }}
        />
      ) : null}
      {open?.is === 'plan' ? (
        <StartRoundSheet
          issueId={open.issue.id}
          issueName={open.issue.name}
          onClose={() => setOpen(null)}
          onStarted={() => router.push(`/ipo/${open.issue.id}`)}
        />
      ) : null}
      {open?.is === 'who' ? (
        <WhoSheet
          title={open.need.title}
          not={open.need.personId}
          onClose={() => setOpen(null)}
          onPick={(personId) => {
            const { txId } = open.need;
            setOpen(null);
            void change(
              `sms:${txId}`,
              () => api('/money/people/answer', { method: 'POST', body: { txId, personId, always: false } }),
              'Filed',
            );
          }}
        />
      ) : null}
    </IpoPage>
  );
}

const lotOf = (i: IpoDeskIssue) =>
  i.minInvestment ?? (i.priceMax && i.lotSize ? i.priceMax * i.lotSize : null);
const about = (i: IpoDeskIssue, main?: boolean) =>
  [
    main || i.type === 'sme' ? (i.type === 'sme' ? 'SME' : 'Mainboard') : null,
    !main && i.priceMax ? `₹${i.priceMax} a share` : null,
    i.issueSizeCr ? crore(i.issueSizeCr) : null,
  ]
    .filter(Boolean)
    .join(' · ');

function Title({ i, main }: { i: IpoDeskIssue; main?: boolean }) {
  const m = moment(i);
  return (
    <div className="mb-3.5 flex items-center gap-3">
      <CompanyTile name={i.name} logo={i.logo} size={40} />
      <span className="min-w-0 flex-1">
        <h2 className="text-[16px] font-semibold leading-[1.3] tracking-[-0.01em]">
          <Link href={`/ipo/${i.id}`} className="hover:underline">
            {i.name}
          </Link>
        </h2>
        <span className="block text-[13px] text-orv-text2">{about(i, main)}</span>
      </span>
      <Chip tone={m.tone}>{m.text}</Chip>
    </div>
  );
}

function Figures({ i, main }: { i: IpoDeskIssue; main?: boolean }) {
  const lot = lotOf(i);
  const e = i.estimate;
  const s = i.subscription;
  const n = i.gmpSources?.sources.length ?? 0;
  return (
    <div className="flex flex-wrap gap-2">
      {e ? (
        <Tile
          k="Estimated gain"
          v={pct(e.gainPct)}
          tone={e.gainPct >= 0 ? 'good' : 'warn'}
          sub={
            main && lot
              ? `${rupees((lot * e.gainPct) / 100)} a lot`
              : `range ${pct(e.low, false).replace('%', '')}–${pct(e.high, false)}`
          }
        />
      ) : null}
      <Tile
        k="GMP"
        v={i.gmp === null ? 'not yet' : `₹${i.gmp}`}
        sub={
          i.gmp === null
            ? undefined
            : `${i.gmpPct === null ? '' : pct1(i.gmpPct)}${main && n > 1 ? `, ${n} sources` : ''}`
        }
      />
      {main ? (
        <Tile
          k="Subscribed"
          v={s?.total != null ? times(s.total) : 'not yet'}
          sub={
            s?.retail != null
              ? `retail ${times(s.retail)}${i.day ? `, day ${i.day}` : ''}`
              : 'once bids come in'
          }
        />
      ) : null}
      <Tile k="1 lot" v={lot ? rupees(lot) : 'soon'} sub={i.lotSize ? `${i.lotSize} shares` : undefined} />
    </div>
  );
}

const Say = ({ i }: { i: IpoDeskIssue }) =>
  i.line ? (
    <p className="mt-3 line-clamp-3 text-[13.5px] text-orv-text2">
      <strong className="font-semibold text-orv-text">{i.line.strong}</strong> {i.line.text}
    </p>
  ) : null;

function MainIssue({ i, onAsk, onPlan }: { i: IpoDeskIssue; onAsk(roundId: string): void; onPlan(): void }) {
  const r = i.round;
  return (
    <Card label={i.name}>
      <Title i={i} main />
      <Figures i={i} main />
      <Say i={i} />
      {r ? (
        <div className="mt-3.5">
          <RoundBar bar={r} />
        </div>
      ) : null}
      <div className="mt-3.5 flex flex-wrap gap-2">
        {r ? (
          <>
            <ActLink look="pri" href={`/ipo/${i.id}`}>
              Open round
            </ActLink>
            {r.left ? (
              <Act onClick={() => onAsk(r.id)}>
                <MessageCircle size={16} aria-hidden />
                Ask the {r.left} left
              </Act>
            ) : null}
          </>
        ) : (
          <>
            <Act look="pri" onClick={onPlan}>
              Plan it
            </Act>
            <ActLink href={`/ipo/${i.id}`}>Read it</ActLink>
          </>
        )}
      </div>
    </Card>
  );
}

function SmallIssue({
  i,
  busy,
  onPlan,
  onAsk,
  onSkip,
}: {
  i: IpoDeskIssue;
  busy: boolean;
  onPlan(): void;
  onAsk(roundId: string): void;
  onSkip(): void;
}) {
  const r = i.round;
  const plan = i.worth && i.worth.verdict !== 'skip';
  return (
    <Card label={i.name}>
      <Title i={i} />
      <Figures i={i} />
      <Say i={i} />
      {r ? (
        <div className="mt-3.5">
          <RoundBar bar={r} />
        </div>
      ) : null}
      <div className="mt-3.5 flex flex-wrap gap-2">
        {r ? (
          <>
            <ActLink href={`/ipo/${i.id}`}>Open round</ActLink>
            {r.left ? (
              <Act look="ghost" onClick={() => onAsk(r.id)}>
                Ask the {r.left} left
              </Act>
            ) : null}
          </>
        ) : (
          <>
            {plan ? <Act onClick={onPlan}>Plan it</Act> : <ActLink href={`/ipo/${i.id}`}>Read it</ActLink>}
            {i.worth ? (
              <Act look="ghost" busy={busy} onClick={onSkip}>
                Skip
              </Act>
            ) : null}
          </>
        )}
      </div>
    </Card>
  );
}

function NeedsYou({
  needs,
  busy,
  onChange,
  onWho,
}: {
  needs: IpoNeed[];
  busy: string | null;
  onChange(key: string, work: () => Promise<unknown>, done?: string): Promise<boolean>;
  onWho(n: Extract<IpoNeed, { kind: 'sms' }>): void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? needs : needs.slice(0, 5);
  return (
    <Card title="Needs you" aside={needs.length ? <Chip>{needs.length}</Chip> : null}>
      {needs.length ? (
        <>
          {shown.map((n) => (
            <div key={n.id} className="ipo-row ipo-row-tight flex gap-3 py-3">
              <NeedIcon n={n} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium leading-[1.35]">{n.title}</span>
                <span className="block text-[13px] text-orv-text2">{n.body}</span>
                <span className="mt-2 flex flex-wrap gap-1.5">
                  <NeedButtons n={n} busy={busy} onChange={onChange} onWho={onWho} />
                </span>
              </span>
            </div>
          ))}
          {needs.length > shown.length ? (
            <Act look="ghost" size={32} onClick={() => setAll(true)}>
              {needs.length - shown.length} more
            </Act>
          ) : null}
        </>
      ) : (
        <Nothing>Nothing. Payments, answers and captchas that need you show here.</Nothing>
      )}
    </Card>
  );
}

function NeedIcon({ n }: { n: IpoNeed }) {
  const p = { size: 17 };
  switch (n.kind) {
    case 'sms':
      return (
        <IconTile tone={n.credit ? 'good' : 'accent'}>
          {n.credit ? <ArrowDownLeft {...p} /> : <ArrowUpRight {...p} />}
        </IconTile>
      );
    case 'own':
      return (
        <IconTile tone="accent">
          <MessageCircle {...p} />
        </IconTile>
      );
    case 'captcha':
      return (
        <IconTile tone="warn">
          <ScanText {...p} />
        </IconTile>
      );
    case 'look':
      return (
        <IconTile tone="warn">
          <Search {...p} />
        </IconTile>
      );
    case 'no_id':
      return (
        <IconTile>
          <IdCard {...p} />
        </IconTile>
      );
    case 'quiet':
      return (
        <IconTile>
          <UserMinus {...p} />
        </IconTile>
      );
    default:
      return (
        <IconTile>
          <Clock {...p} />
        </IconTile>
      );
  }
}

function NeedButtons({
  n,
  busy,
  onChange,
  onWho,
}: {
  n: IpoNeed;
  busy: string | null;
  onChange(key: string, work: () => Promise<unknown>, done?: string): Promise<boolean>;
  onWho(n: Extract<IpoNeed, { kind: 'sms' }>): void;
}) {
  const post = (path: string, body?: unknown) => () =>
    api(path, { method: 'POST', ...(body ? { body } : {}) });
  const loading = busy === n.id;
  switch (n.kind) {
    case 'sms':
      return (
        <>
          <Act
            look="soft"
            size={32}
            busy={loading}
            onClick={() =>
              void onChange(
                n.id,
                post('/money/people/answer', { txId: n.txId, personId: n.personId, always: false }),
                'Filed',
              )
            }
          >
            {n.yes}
          </Act>
          <Act size={32} onClick={() => onWho(n)}>
            Someone else
          </Act>
        </>
      );
    case 'own':
      return (
        <>
          <Act
            look="soft"
            size={32}
            busy={loading}
            onClick={() => void onChange(n.id, post(`/ipo/pool/applications/${n.applicationId}/own-ok`))}
          >
            OK
          </Act>
          {n.instead ? (
            <Act
              size={32}
              onClick={() =>
                void onChange(
                  n.id,
                  post(`/ipo/pool/applications/${n.applicationId}/instead`, {
                    partnerId: n.instead!.partnerId,
                  }),
                  `${n.instead!.name} is in the round`,
                )
              }
            >
              Ask {n.instead.name} instead
            </Act>
          ) : null}
        </>
      );
    case 'captcha':
      return (
        <ActLink look="soft" size={32} href={`/ipo/${n.issueId}/allotment`}>
          Type {n.count === 1 ? 'the captcha' : `${n.count} captchas`}
        </ActLink>
      );
    case 'look':
      return (
        <ActLink look="soft" size={32} href={`/ipo/${n.issueId}/allotment`}>
          Look {n.count === 1 ? 'it' : 'them'} up
        </ActLink>
      );
    case 'no_answer':
      return (
        <>
          <Act
            size={32}
            onClick={() =>
              openChat(async () => {
                const [x] = await api<{ url: string }[]>(`/ipo/pool/rounds/${n.roundId}/messages`, {
                  method: 'POST',
                  body: { partnerIds: [n.partnerId], kind: 'ask' },
                });
                return x!.url;
              })
            }
          >
            Ask again
          </Act>
          <Act
            look="ghost"
            size={32}
            onClick={() =>
              void onChange(
                n.id,
                post(`/ipo/pool/partners/${n.partnerId}/quiet`, { agree: true }),
                `${n.name} is Quiet now`,
              )
            }
          >
            Quiet them
          </Act>
        </>
      );
    case 'no_id':
      return (
        <ActLink size={32} href={`/ipo/people?id=${n.partnerId}`}>
          Add their PAN
        </ActLink>
      );
    case 'quiet':
      return (
        <>
          <Act
            size={32}
            busy={loading}
            onClick={() =>
              void onChange(
                n.id,
                post(`/ipo/pool/partners/${n.partnerId}/quiet`, { agree: true }),
                `${n.name} is Quiet now`,
              )
            }
          >
            Quiet them
          </Act>
          <Act
            look="ghost"
            size={32}
            onClick={() =>
              void onChange(n.id, post(`/ipo/pool/partners/${n.partnerId}/quiet`, { agree: false }))
            }
          >
            Not now
          </Act>
        </>
      );
  }
}

function ThisMonth({ m }: { m: IpoDesk['month'] }) {
  const span = m.overlap
    ? m.overlap.from.slice(0, 7) === m.overlap.to.slice(0, 7)
      ? `${Number(m.overlap.from.slice(8))}–${dayMonth(m.overlap.to)}`
      : `${dayMonth(m.overlap.from)} to ${dayMonth(m.overlap.to)}`
    : null;
  return (
    <Card
      title="This month"
      aside={
        <Link href="/ipo/month" className="text-[13px] font-medium text-orv-accent-ink hover:underline">
          Plan it
        </Link>
      }
    >
      <p className="mb-2.5 text-[13px] text-orv-text2">
        {m.worthIt
          ? `${m.worthIt} IPO${m.worthIt === 1 ? '' : 's'} worth applying to${m.overlap && m.overlap.count > 1 ? `, ${m.overlap.count} at the same time on ${span}` : ''}.`
          : 'Nothing worth applying to yet.'}
      </p>
      <Line
        pad={7}
        title="Peak money needed"
        sub={m.peakDay ? dayMonth(m.peakDay) : undefined}
        value={inr(m.peakMinor)}
      />
      <Line pad={8} title="People already hold" value={inr(m.peopleHoldMinor)} />
      <Line
        pad={7}
        title="Take from a card"
        sub={
          m.cardCashMinor
            ? `${m.cardName ?? 'A card'}${m.cardCashBy ? `, on ${dayMonth(m.cardCashBy)}` : ''}`
            : undefined
        }
        value={m.cardCashMinor ? inr(m.cardCashMinor) : 'not needed'}
        note={m.cardCashMinor ? `cost ${inr(m.cardCostMinor)}` : undefined}
        noteTone="warn"
      />
      <Line
        pad={8}
        title="Expected profit"
        sub={m.worthIt ? `${m.worthIt} IPO${m.worthIt === 1 ? '' : 's'}, after every cost` : undefined}
        value={inr(m.profitMinor, m.profitMinor > 0)}
        tone={m.profitMinor > 0 ? 'good' : undefined}
      />
    </Card>
  );
}

export default function IpoDeskPage() {
  return (
    <Suspense>
      <Desk />
    </Suspense>
  );
}
