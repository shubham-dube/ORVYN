'use client';

import { type IpoCited, type IpoResearch, type IpoRoundCard, type IpoRoundRow } from '@orvyn/contracts';
import {
  ExternalLink,
  FileText,
  MessageCircle,
  Minus,
  PencilLine,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { type ReactNode, use, useState } from 'react';
import { chance, FiguresSheet, type IssueDetail, StarButton } from '@/components/ipo';
import {
  Act,
  ActLink,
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
  RoundBar,
  Stack,
  SubHead,
  Tile,
  Verdict,
} from '@/components/ipo/kit';
import { QueueSheet } from '@/components/ipo/round-sheets';
import { AddToRoundSheet, MeSheet, RoundPersonSheet, SendSheet } from '@/components/ipo/sheets';
import { StartRoundSheet } from '@/components/pool';
import { useSession } from '@/lib/session';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDo, useIpo } from '@/lib/ipo-data';
import {
  clock,
  crore,
  dayMonth,
  daysTo,
  firstName,
  inr,
  lakh,
  longDay,
  pct,
  pct1,
  rupees,
  times,
  today,
} from '@/lib/ipo-look';

type Open =
  | { is: 'ask' | 'plan' | 'add' | 'me' | 'figures' }
  | { is: 'person'; row: IpoRoundRow & { partnerId: string } }
  | { is: 'send'; row: IpoRoundRow & { partnerId: string } }
  | null;

/** One IPO (spec 0035 §12): the gain, live demand, is it worth it, the research, my round and the dates. */
export default function IpoDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: d, failed, load } = useIpo<IssueDetail>(`/ipo/issues/${id}`);
  const round = useIpo<{ round: IpoRoundCard | null }>(`/ipo/issues/${id}/round`);
  const { busy, run } = useDo();
  const [open, setOpen] = useState<Open>(null);
  const all = () => {
    void load();
    void round.load();
  };
  const close = () => setOpen(null);
  const r = round.data?.round ?? null;
  const bidding = d?.status === 'open' || d?.status === 'upcoming';
  const over = d?.status === 'closed' || d?.status === 'listed';

  return (
    <IpoPage>
      <SubHead
        title={d?.name ?? 'IPO'}
        sub={
          d
            ? [
                d.type === 'sme' ? 'SME' : 'Mainboard',
                d.issueSizeCr ? crore(d.issueSizeCr) : null,
                d.priceMax ? `₹${d.priceMax} a share` : 'price soon',
                d.status === 'open' && d.closeDate
                  ? `closes ${longDay(d.closeDate)}, 5 pm`
                  : d.status === 'upcoming' && d.openDate
                    ? `opens ${longDay(d.openDate)}`
                    : d.listingDate
                      ? `${d.status === 'listed' ? 'listed' : 'lists'} ${longDay(d.listingDate)}`
                      : null,
              ]
                .filter(Boolean)
                .join(' · ')
            : ' '
        }
      >
        {r?.bar.left && bidding ? (
          <Act onClick={() => setOpen({ is: 'ask' })}>
            <MessageCircle size={16} aria-hidden />
            Ask the {r.bar.left} left
          </Act>
        ) : null}
        {over && r ? <ActLink href={`/ipo/${id}/allotment`}>Allotment</ActLink> : null}
        {bidding ? (
          <Act
            look="pri"
            busy={busy === 'plan'}
            onClick={() =>
              r
                ? void run(
                    'plan',
                    async () => {
                      await api('/ipo/pool/plan', { method: 'POST', body: { issueId: id } });
                      await round.load();
                    },
                    'The round is filled from how each person works',
                  )
                : setOpen({ is: 'plan' })
            }
          >
            <Sparkles size={16} aria-hidden />
            Plan it
          </Act>
        ) : null}
      </SubHead>
      {failed ? <IpoFailed onRetry={all} /> : null}
      {!d && !failed ? <IpoLoading stats={false} of="minmax(0,1.45fr) minmax(0,1fr)" /> : null}
      {d ? (
        <Cols of="minmax(0,1.45fr) minmax(0,1fr)">
          <Stack>
            <Gain d={d} />
            <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
              <Demand d={d} />
              <Worth d={d} />
            </div>
            <Research d={d} onDone={() => void load()} />
          </Stack>
          <Stack>
            <Round
              r={r}
              loading={!round.data && !round.failed}
              bidding={!!bidding}
              onRow={(row) =>
                setOpen(
                  row.partnerId
                    ? { is: 'person', row: row as IpoRoundRow & { partnerId: string } }
                    : { is: 'me' },
                )
              }
              onSend={(row) => setOpen({ is: 'send', row })}
              onAdd={() => setOpen({ is: 'add' })}
              onPlan={() => setOpen({ is: 'plan' })}
              onMe={() => setOpen({ is: 'me' })}
              mine={d.decision !== null}
            />
            <Dates d={d} />
            <More d={d} onFigures={() => setOpen({ is: 'figures' })} onChange={() => void load()} />
          </Stack>
        </Cols>
      ) : null}

      {open?.is === 'ask' && r ? (
        <QueueSheet
          roundId={r.bar.id}
          kind="tell"
          ids={[]}
          onKind={() => undefined}
          onClose={() => {
            close();
            all();
          }}
        />
      ) : null}
      {open?.is === 'plan' && d ? (
        <StartRoundSheet
          issueId={id}
          issueName={d.name}
          onClose={close}
          onStarted={() => {
            close();
            all();
          }}
        />
      ) : null}
      {open?.is === 'add' && r ? (
        <AddToRoundSheet
          people={r.notIn}
          onClose={close}
          onPick={(partnerId, status) =>
            void run(partnerId, async () => {
              await api(`/ipo/pool/rounds/${r.bar.id}/partners`, {
                method: 'PUT',
                body: { partnerIds: [partnerId], status },
              });
              await round.load();
            })
          }
        />
      ) : null}
      {open?.is === 'me' && d ? <MeSheet d={d} onClose={close} onChanged={all} /> : null}
      {open?.is === 'person' && r ? (
        <RoundPersonSheet roundId={r.bar.id} row={open.row} onClose={close} onChanged={all} />
      ) : null}
      {open?.is === 'send' && r && d ? (
        <SendSheet
          partnerId={open.row.partnerId}
          name={open.row.name}
          upi={open.row.upi}
          amountMinor={open.row.sendMinor}
          round={{ id: r.bar.id, name: d.name }}
          onClose={close}
          onDone={all}
        />
      ) : null}
      {d ? <FiguresSheet open={open?.is === 'figures'} issue={d} onClose={close} onSaved={all} /> : null}
    </IpoPage>
  );
}

// ------------------------------------------------------------------ the estimated gain

function Gain({ d }: { d: IssueDetail }) {
  const e = d.estimate;
  const lot = d.minInvestment ?? (d.priceMax && d.lotSize ? d.priceMax * d.lotSize : null);
  const src = d.gmpSources?.sources ?? [];
  const listed = d.status === 'listed' && d.listingGainPct !== null;
  const g = listed ? d.listingGainPct! : (e?.gainPct ?? null);
  const max = e ? Math.max(10, Math.ceil((Math.max(e.high, e.gainPct) * 1.4) / 10) * 10) : 10;
  const min = e ? Math.min(0, Math.floor(e.low / 10) * 10) : 0;
  const x = (p: number) => `${Math.max(0, Math.min(100, ((p - min) / (max - min)) * 100))}%`;
  return (
    <Card label="Estimated listing gain">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="flex-[1_1_220px]">
          <h2 className="mb-1 text-[14px] font-medium text-orv-text2">
            {listed ? 'Listing gain' : 'Estimated listing gain'}
          </h2>
          <Hero tone={g === null ? 'dim' : g >= 0 ? 'good' : 'warn'}>{g === null ? 'Not yet' : pct(g)}</Hero>
          <span className="mt-1 block text-[13px] text-orv-text2">
            {g === null
              ? 'Comes with the first GMP'
              : [
                  lot ? `${rupees((lot * g) / 100)} on a lot` : null,
                  listed
                    ? d.listingPrice
                      ? `listed at ₹${d.listingPrice.toLocaleString('en-IN')}`
                      : null
                    : e
                      ? `likely ${pct(e.low, false)} to ${pct(e.high, false)}`
                      : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
          </span>
        </div>
        <div className="flex min-w-0 flex-[0_1_340px] gap-2">
          <Tile
            k="GMP"
            v={d.gmp === null ? 'not yet' : `₹${d.gmp}`}
            sub={
              src.length > 1
                ? `${src
                    .slice(0, 3)
                    .map((s) => `₹${s.gmp}`)
                    .join(' · ')}, ${src.length} sources`
                : d.gmpPct !== null
                  ? `${pct1(d.gmpPct)} of the price`
                  : 'unofficial'
            }
          />
          <Tile
            k={e?.accuracy ? `Last ${e.accuracy.n} estimates` : 'Estimates so far'}
            v={e?.accuracy ? `±${e.accuracy.within}%` : 'learning'}
            sub={e?.accuracy ? 'of the real listing' : 'needs listed IPOs'}
          />
        </div>
      </div>
      {e && !listed ? (
        <>
          <div
            role="img"
            aria-label={`Estimated listing gain ${pct(e.gainPct)}, likely between ${pct(e.low, false)} and ${pct(e.high, false)}`}
            className="relative mt-1.5 h-7"
          >
            <span className="absolute inset-x-0 top-3 h-1 rounded-[4px] bg-orv-sunken dark:bg-orv-line" />
            <span
              className="absolute top-2.5 h-2 rounded-[8px] bg-[var(--orv-chart-range)]"
              style={{ left: x(e.low), right: `calc(100% - ${x(e.high)})` }}
            />
            <span
              className="absolute top-[5px] -ml-[9px] size-[18px] rounded-full border-[3px] border-orv-surface bg-orv-success"
              style={{ left: x(e.gainPct) }}
            />
          </div>
          <div className="tabular flex justify-between text-[12px] text-orv-text3">
            <span>{pct(min, false)}</span>
            <span>{pct(e.low, false)}</span>
            <span>{pct(e.high, false)}</span>
            <span>{pct(max, false)}</span>
          </div>
          <p className="mt-2.5 text-[12.5px] text-orv-text2">
            {e.basis === 'fitted'
              ? `From GMP now, QIB and retail demand, and the market’s last 5 days, fitted to ${e.n} past IPOs.`
              : 'From GMP now; ORVYN fits its own model once it has seen 12 listings.'}{' '}
            {d.gmpSources?.disagree ? 'The GMP sources disagree today. ' : ''}GMP is unofficial.
          </p>
        </>
      ) : null}
    </Card>
  );
}

// ------------------------------------------------------------------ demand

function Demand({ d }: { d: IssueDetail }) {
  const s = d.subscription;
  const rows = (
    s
      ? [
          ['QIB', s.qib],
          ...(s.snii !== null || s.bnii !== null
            ? [
                ['NII, big', s.bnii],
                ['NII, small', s.snii],
              ]
            : [['NII', s.nii]]),
          ['Retail', s.retail],
          ['Employee', s.employee],
          ['Shareholder', s.shareholder],
        ]
      : []
  ).filter((x): x is [string, number] => typeof x[1] === 'number');
  const max = Math.max(1, ...rows.map(([, v]) => v));
  const apps = s?.applications?.total ?? s?.applications?.retail;
  const day = bidDay(d);
  return (
    <Card
      title="Live demand"
      aside={
        s?.updatedAt ? (
          <Chip>
            {d.status === 'open' && day ? `Day ${day}, ${clock(s.updatedAt)}` : dayMonth(s.updatedAt)}
          </Chip>
        ) : null
      }
    >
      {rows.length ? (
        <>
          <div className="flex flex-col gap-[9px]">
            {rows.map(([k, v]) => (
              <div
                key={k}
                className="grid grid-cols-[86px_minmax(0,1fr)_52px] items-center gap-2.5 text-[13px]"
              >
                <span className="text-orv-text2">{k}</span>
                <span className="h-2.5 overflow-hidden rounded-[10px] bg-orv-sunken dark:bg-orv-line">
                  <span
                    className="block h-full rounded-[10px]"
                    style={{
                      width: `${Math.max(3, (v / max) * 100)}%`,
                      background: k === 'Retail' ? 'var(--orv-accent-fill)' : 'var(--orv-chart-asked)',
                    }}
                  />
                </span>
                <span className="tabular whitespace-nowrap text-right font-semibold">{times(v)}</span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[12.5px] text-orv-text2">
            {[
              s!.total !== null ? `Total ${times(s!.total)}` : null,
              apps ? `${lakh(apps)} ${s!.applications?.total ? '' : 'retail '}applications` : null,
              d.manual.includes('subscription') ? 'typed in by you' : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </>
      ) : (
        <Nothing>
          {d.status === 'upcoming' ? 'Shows once bidding starts.' : 'No subscription figures yet.'}
        </Nothing>
      )}
    </Card>
  );
}

/** Bidding days so far; weekends don't count. */
function bidDay(d: IssueDetail): number | null {
  if (!d.openDate || d.openDate > today()) return null;
  let n = 0;
  for (let t = Date.parse(d.openDate); t <= Date.parse(today()) && n < 9; t += 86_400_000)
    if (![0, 6].includes(new Date(t).getUTCDay())) n++;
  return Math.max(1, n);
}

// ------------------------------------------------------------------ worth it

function Worth({ d }: { d: IssueDetail }) {
  const w = d.worth;
  const [picked, setPicked] = useState<number | null>(null);
  if (!w?.steps.length)
    return (
      <Card title="Worth it?">
        <Nothing>Once there’s a GMP: what each number of accounts would leave you after every cost.</Nothing>
      </Card>
    );
  const last = w.steps.length;
  const n = Math.min(
    last,
    Math.max(1, picked ?? (w.verdict === 'ready' ? w.ready.accounts : w.all.accounts)),
  );
  const s = w.steps[n - 1]!;
  const good = s.net > 0;
  return (
    <Card
      title="Worth it?"
      sub={`At the estimated gain${w.retail ? `, if retail ends near ${times(Math.round(w.retail * 10) / 10)}` : ''}`}
    >
      <div className="mb-3 flex items-center gap-2.5">
        <span className="flex-1">Accounts applying</span>
        <Act aria-label="One fewer" className="w-9 !px-0" disabled={n <= 1} onClick={() => setPicked(n - 1)}>
          <Minus size={16} aria-hidden />
        </Act>
        <span aria-live="polite" className="tabular min-w-7 text-center text-[20px] font-semibold">
          {n}
        </span>
        <Act
          aria-label="One more"
          className="w-9 !px-0"
          disabled={n >= last}
          onClick={() => setPicked(n + 1)}
        >
          <Plus size={16} aria-hidden />
        </Act>
      </div>
      <Line
        first
        pad={7}
        title="Expected allotments"
        sub={`at least one: ${chance(s.atLeastOne)}`}
        value={s.allotments.toFixed(1)}
      />
      <Line first pad={7} title={`Gain at ${pct(w.gainPct)}`} value={rupees(s.gain)} />
      <Line
        first
        pad={7}
        title="Card cash cost"
        sub={s.cardCost ? 'for money people don’t hold' : 'people hold enough'}
        value={s.cardCost ? rupees(-s.cardCost) : '₹0'}
        tone={s.cardCost ? 'warn' : 'dim'}
      />
      <Line
        first
        pad={7}
        title="Partners’ shares"
        sub="by their rules"
        value={s.shares ? rupees(-s.shares) : '₹0'}
        tone={s.shares ? 'warn' : 'dim'}
      />
      <Verdict
        className="mt-1.5"
        tone={good ? 'good' : 'warn'}
        title={
          !good
            ? 'Skip'
            : n === w.all.accounts
              ? 'Apply with all'
              : n === w.ready.accounts
                ? 'Ready partners only'
                : `Apply with ${n}`
        }
        sub="Expected profit for you"
        value={rupees(s.net, good)}
      />
    </Card>
  );
}

// ------------------------------------------------------------------ research

function Cite({ c, r }: { c: { src: number }; r: IpoResearch }) {
  const s = r.sources.find((x) => x.n === c.src);
  if (!s) return null;
  return (
    <a
      href={s.url}
      target="_blank"
      rel="noreferrer"
      title={s.label}
      className="inline-flex h-[22px] max-w-[220px] items-center gap-1 whitespace-nowrap rounded-full border border-orv-line px-2 align-[1px] text-[11.5px] text-orv-text2 hover:border-orv-line-strong hover:text-orv-text"
    >
      <FileText size={11} aria-hidden className="flex-none" />
      <span className="truncate">{s.label}</span>
    </a>
  );
}

const cr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
function growth(f: IpoResearch['financials']): { text: string; src: number } | null {
  const xs = [...f].sort((a, b) => a.year.localeCompare(b.year));
  const [a, z] = [xs[0], xs.at(-1)];
  if (!a || !z) return null;
  if (a === z)
    return {
      text: `${a.year}: revenue ${a.revenueCr === null ? '—' : `${cr(a.revenueCr)} cr`}.`,
      src: a.src,
    };
  const parts: string[] = [];
  if (a.revenueCr && z.revenueCr) {
    const yearly = ((z.revenueCr / a.revenueCr) ** (1 / (xs.length - 1)) - 1) * 100;
    parts.push(
      `Revenue ${cr(a.revenueCr)} → ${cr(z.revenueCr)} cr in ${xs.length} years (${pct(yearly, false)} a year)`,
    );
  }
  if (a.profitCr !== null && z.profitCr !== null) {
    const p = (n: number) => `${n < 0 ? '−' : ''}${cr(Math.abs(n))}`;
    parts.push(`${parts.length ? 'profit' : 'Profit'} ${p(a.profitCr)} → ${p(z.profitCr)} cr`);
  }
  return parts.length ? { text: `${parts.join('; ')}.`, src: z.src } : null;
}

function Research({ d, onDone }: { d: IssueDetail; onDone(): void }) {
  const { busy, run } = useDo();
  const r = d.research ?? null;
  if (!r)
    return (
      <Card title="Research" sub="Read it, then decide. Not advice.">
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-[200px] flex-1 text-[13.5px] text-orv-text2">
            {d.abridgedUrl
              ? 'ORVYN reads the prospectus and the news, and gives every line its source.'
              : 'Comes once the offer document is filed with SEBI.'}
          </p>
          {d.abridgedUrl ? (
            <Act
              look="soft"
              busy={busy === 'read'}
              onClick={() =>
                void run('read', async () => {
                  await api(`/ipo/issues/${d.id}/research`, { method: 'POST' });
                  onDone();
                })
              }
            >
              {busy === 'read' ? 'Reading' : 'Read it for me'}
            </Act>
          ) : null}
        </div>
      </Card>
    );
  const news = r.sources.length - 1;
  const g = growth(r.financials);
  const cited = new Set([r.about, g, r.valuation, r.offer, r.anchors].map((c) => c?.src));
  const more = r.sources.filter((s, i) => i > 0 && !cited.has(s.n) && !/RHP|prospectus/i.test(s.label));
  const rows: [string, IpoCited | null][] = [
    ['What it does', r.about],
    ['Growth', g],
    ['Price', r.valuation],
    ['The money', r.offer],
    ['Anchors', r.anchors],
  ];
  return (
    <Card
      title="Research"
      aside={
        <Chip tone="accent">
          AI, read the RHP{news > 0 ? ` and ${news} article${news === 1 ? '' : 's'}` : ''}
        </Chip>
      }
      sub="Read it, then decide. Not advice."
    >
      <div className="flex flex-col gap-2.5">
        {rows.map(([k, c]) =>
          c ? (
            <div
              key={k}
              className="grid grid-cols-[84px_minmax(0,1fr)] gap-3 text-[13.5px] leading-[1.45] sm:grid-cols-[104px_minmax(0,1fr)]"
            >
              <span className="text-orv-text2">{k}</span>
              <span>
                {c.text} <Cite c={c} r={r} />
              </span>
            </div>
          ) : null,
        )}
      </div>
      {r.risks.length ? (
        <div className="mt-3.5 rounded-[14px] bg-orv-warning-soft px-3.5 py-3">
          <span className="mb-1 block text-[13px] font-semibold text-orv-warning">Risks it names first</span>
          <ol className="list-decimal pl-[18px] text-[13px] leading-[1.5]">
            {r.risks.map((c) => (
              <li key={c.text}>{c.text}</li>
            ))}
          </ol>
        </div>
      ) : null}
      <p className="mt-3 text-[12.5px] text-orv-text2">
        {more.length ? (
          <>
            News:{' '}
            {more.slice(0, 2).map((s) => (
              <Cite key={s.n} c={{ src: s.n }} r={r} />
            ))}{' '}
            ·{' '}
          </>
        ) : null}
        Read on {dayMonth(r.at)}
        {d.abridgedUrl ? (
          <>
            {' · '}
            <a href={d.abridgedUrl} target="_blank" rel="noreferrer" className="hover:underline">
              Abridged prospectus
            </a>
          </>
        ) : null}
        {d.rhpUrl ? (
          <>
            {' · '}
            <a href={d.rhpUrl} target="_blank" rel="noreferrer" className="hover:underline">
              Full RHP
            </a>
          </>
        ) : null}
      </p>
    </Card>
  );
}

// ------------------------------------------------------------------ my round

function Round({
  r,
  loading,
  bidding,
  onRow,
  onSend,
  onAdd,
  onPlan,
  onMe,
  mine,
}: {
  r: IpoRoundCard | null;
  loading: boolean;
  bidding: boolean;
  onRow(row: IpoRoundRow): void;
  onSend(row: IpoRoundRow & { partnerId: string }): void;
  onAdd(): void;
  onPlan(): void;
  onMe(): void;
  mine: boolean;
}) {
  const me = useSession().me?.name ?? '';
  if (loading) return <div className="skeleton h-[260px] !rounded-[20px]" />;
  if (!r)
    return (
      <Card title="My round">
        <p className="text-[13.5px] text-orv-text2">
          {bidding ? 'Plan it fills the round from how each person works.' : 'You had no round for this one.'}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {bidding ? (
            <Act look="soft" onClick={onPlan}>
              Plan it
            </Act>
          ) : null}
          <Act onClick={onMe}>{mine ? 'My application' : 'Only me'}</Act>
        </div>
      </Card>
    );
  const names = r.notIn.map((x) => `${firstName(x.name)} (${x.why})`);
  return (
    <Card
      title="My round"
      aside={
        <span className="text-[13px] text-orv-text2">
          {r.bar.people} {r.bar.people === 1 ? 'person' : 'people'}
        </span>
      }
    >
      <RoundBar bar={r.bar} />
      <div className="mt-2">
        {r.rows.map((x) => {
          const self = x.partnerId === null;
          const name = self ? (me ? `Me (${firstName(me)})` : 'Me') : x.name;
          return (
            <div
              key={x.partnerId ?? 'me'}
              className="flex min-w-0 items-center gap-3 border-t border-orv-line py-2.5 first:border-t-0"
            >
              <button
                type="button"
                onClick={() => onRow(x)}
                className="orv-row-press flex min-w-0 flex-1 items-center gap-3 text-left"
              >
                <PersonTile name={self ? me || 'Me' : x.name} me={self} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 font-medium">
                    <span className="truncate">{name}</span>
                    {x.forName ? (
                      <Chip tone="accent" small>
                        for {firstName(x.forName)}
                      </Chip>
                    ) : null}
                  </span>
                  <span className="block text-[12.5px] leading-[1.35] text-orv-text2">{x.sub}</span>
                </span>
              </button>
              {x.sendMinor > 0 && x.partnerId ? (
                <Act look="pri" size={32} onClick={() => onSend(x as IpoRoundRow & { partnerId: string })}>
                  Send {inr(x.sendMinor)}
                </Act>
              ) : (
                <Chip tone={x.chip.tone}>{x.chip.text}</Chip>
              )}
            </div>
          );
        })}
      </div>
      {r.notIn.length ? (
        <div className="mt-2.5 flex items-center gap-2.5 border-t border-orv-line pt-3 text-[13px] text-orv-text2">
          <span className="flex-1">
            Not in this round: {names.slice(0, 3).join(', ')}
            {names.length > 3 ? ` and ${names.length - 3} more` : ''}
          </span>
          <Act size={32} onClick={onAdd}>
            <Plus size={14} aria-hidden /> Add
          </Act>
        </div>
      ) : null}
    </Card>
  );
}

// ------------------------------------------------------------------ dates and the rest

function Dates({ d }: { d: IssueDetail }) {
  const steps = (
    [
      ['Opens', d.openDate],
      ['Closes', d.closeDate],
      ['Allotment', d.allotmentDate],
      ['Refunds', d.refundDate],
      ['Shares in demat', d.details?.creditToDematDate ?? null],
      [d.status === 'listed' ? 'Listed' : 'Lists', d.listingDate],
    ] as [string, string | null][]
  ).filter((x): x is [string, string] => !!x[1]);
  if (!steps.length) return null;
  const next = steps.findIndex(([k, v]) => daysTo(v) >= (k === 'Opens' ? 1 : 0));
  return (
    <Card title="Dates">
      <ol className="grid grid-cols-3 gap-1 text-[12px]">
        {steps.map(([k, v], n) => (
          <li key={k}>
            <span
              className={cn(
                'mb-1.5 block h-1.5 rounded-[6px]',
                next === -1 || n < next
                  ? 'bg-orv-success'
                  : n === next
                    ? 'bg-orv-warning'
                    : 'bg-orv-sunken dark:bg-orv-line',
              )}
            />
            <span className="block text-orv-text2">{k}</span>
            <span className="block font-semibold">
              {dayMonth(v)}
              {k === 'Closes' ? ', 5 pm' : ''}
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

const Fact = ({ k, v }: { k: string; v: ReactNode }) => (
  <div className="flex gap-3 border-t border-orv-line py-2 text-[13px] first:border-t-0">
    <dt className="w-[110px] flex-none text-orv-text2">{k}</dt>
    <dd className="min-w-0 flex-1">{v}</dd>
  </div>
);

/** Folded: my odds, the offer's facts, its papers, and correcting the figures. */
function More({ d, onFigures, onChange }: { d: IssueDetail; onFigures(): void; onChange(): void }) {
  const x = d.details;
  const { busy, run } = useDo();
  return (
    <details className="group rounded-[20px] border border-orv-line bg-orv-surface p-5">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-[13.5px] font-medium text-orv-text2 hover:text-orv-text">
        <Plus size={15} aria-hidden className="transition-transform group-open:rotate-45" />
        Odds, papers and figures
      </summary>
      <dl className="mt-3">
        {d.odds.map((o) => (
          <Fact
            key={o.category}
            k={o.category === 'retail' ? 'Retail odds' : 'Small HNI odds'}
            v={`${chance(o.chance)} an application · ${rupees(o.minAmount)}`}
          />
        ))}
        {d.faceValue ? <Fact k="Face value" v={`₹${d.faceValue}`} /> : null}
        {d.saleType ? <Fact k="The offer" v={d.saleType} /> : null}
        {d.listingOn ? <Fact k="Lists on" v={d.listingOn} /> : null}
        {d.cmp ? <Fact k="Price now" v={rupees(d.cmp)} /> : null}
        {x?.leadManagers?.length ? <Fact k="Lead managers" v={x.leadManagers.join(', ')} /> : null}
        {x?.registrar ? (
          <Fact
            k="Registrar"
            v={
              x.registrar.statusPage ? (
                <a href={x.registrar.statusPage} target="_blank" rel="noreferrer" className="hover:underline">
                  {x.registrar.name} <ExternalLink size={11} className="inline" aria-hidden />
                </a>
              ) : (
                x.registrar.name
              )
            }
          />
        ) : null}
        {x?.documents?.map((doc) => (
          <Fact
            key={doc.url}
            k="Paper"
            v={
              <a href={doc.url} target="_blank" rel="noreferrer" className="hover:underline">
                {doc.label} <ExternalLink size={11} className="inline" aria-hidden />
              </a>
            }
          />
        ))}
        {d.sourceUrl ? (
          <Fact
            k="Data from"
            v={
              <a href={d.sourceUrl} target="_blank" rel="noreferrer" className="hover:underline">
                {d.source} <ExternalLink size={11} className="inline" aria-hidden />
              </a>
            }
          />
        ) : null}
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Act size={32} onClick={onFigures}>
          <PencilLine size={14} aria-hidden /> Type figures
        </Act>
        {d.manual.length ? (
          <Act
            size={32}
            look="ghost"
            busy={busy === 'clear'}
            onClick={() =>
              void run('clear', async () => {
                await api(`/ipo/issues/${d.id}/figures`, { method: 'DELETE' });
                onChange();
              })
            }
          >
            <Trash2 size={14} aria-hidden /> Back to the feed
          </Act>
        ) : null}
        <StarButton issue={d} onChange={onChange} />
      </div>
    </details>
  );
}
