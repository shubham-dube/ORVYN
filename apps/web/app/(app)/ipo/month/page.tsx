'use client';

import type { IpoMonth } from '@orvyn/contracts';
import { useState } from 'react';
import {
  Act,
  ActLink,
  Card,
  CardHead,
  Chip,
  Cols,
  CompanyTile,
  Hero,
  IpoFailed,
  IpoLoading,
  IpoPage,
  Line,
  Nothing,
  Square,
  Stack,
  SubHead,
  td,
  th,
  Verdict,
} from '@/components/ipo/kit';
import Link from 'next/link';
import { cn } from '@/lib/cn';
import { useIpo } from '@/lib/ipo-data';
import { dayMonth, dayRange, inr, longDay, pct } from '@/lib/ipo-look';

const DAY = 86_400_000;
const hatch = (a: string, b: string, w = 5, t = 8) =>
  `repeating-linear-gradient(135deg, var(${a}) 0 ${w}px, var(${b}) ${w}px ${t}px)`;

/** Plan the next 30 days (spec 0035 §8, §12): every IPO on one line, the money each day, and the card cash. */
export default function IpoMonthPage() {
  const [ready, setReady] = useState(false);
  const { data: m, failed, load } = useIpo<IpoMonth>(`/ipo/month${ready ? '?who=ready' : ''}`);
  return (
    <IpoPage>
      <SubHead
        title="Plan the next 30 days"
        sub={
          m
            ? `${m.issues.length} IPO${m.issues.length === 1 ? '' : 's'} · ${m.accounts} account${m.accounts === 1 ? '' : 's'} · estimates from today’s GMP and demand`
            : ' '
        }
      >
        <Act look={ready ? 'soft' : 'ghost'} aria-pressed={ready} onClick={() => setReady(!ready)}>
          Ready partners only
        </Act>
      </SubHead>
      {failed ? <IpoFailed onRetry={() => void load()} /> : null}
      {!m && !failed ? <IpoLoading stats={false} of="minmax(0,1.6fr) minmax(0,1fr)" /> : null}
      {m ? (
        <Cols of="minmax(0,1.6fr) minmax(0,1fr)">
          <Stack>
            <Card
              title="Next 30 days"
              aside={
                <span className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-[13px] text-orv-text2">
                  <span className="inline-flex items-center gap-1.5">
                    <Square size={10} colour="var(--orv-accent-fill)" /> Bidding
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Square size={10} colour={hatch('--orv-chart-lock-a', '--orv-chart-lock-b', 3, 5)} />{' '}
                    Money locked until refunds
                  </span>
                </span>
              }
            >
              {m.issues.length ? (
                <>
                  <Timeline m={m} />
                  <div className="mt-6">
                    <CardHead
                      title="Money needed each day"
                      sub="Refunds come back before the next IPO, so the same money is used again. Two IPOs at once need it twice."
                    />
                    <Bars m={m} />
                  </div>
                </>
              ) : (
                <Nothing>No IPOs with dates in the next 30 days yet.</Nothing>
              )}
            </Card>
            {m.issues.length ? <Each m={m} /> : null}
          </Stack>
          <CardCash m={m} />
        </Cols>
      ) : null}
    </IpoPage>
  );
}

function Timeline({ m }: { m: IpoMonth }) {
  const from = Date.parse(m.from);
  const days = Math.max(1, Math.round((Date.parse(m.to) - from) / DAY) + 1);
  const x = (d: string, end = false) =>
    Math.max(0, Math.min(100, (((Date.parse(d) - from) / DAY + (end ? 1 : 0)) / days) * 100));
  return (
    <div>
      {m.issues.map((i) => {
        const open = x(i.openDate);
        const close = x(i.closeDate ?? i.openDate, true);
        const back = i.refundDate ? x(i.refundDate, true) : close;
        const skip = i.verdict === 'skip' && !i.applied;
        return (
          <div
            key={i.id}
            className="flex min-h-10 items-center gap-2 sm:gap-2.5"
            title={`${i.name}: bidding ${dayMonth(i.openDate)}–${i.closeDate ? dayMonth(i.closeDate) : '?'}${i.refundDate ? `, refunds ${dayMonth(i.refundDate)}` : ''}`}
          >
            <Link
              href={`/ipo/${i.id}`}
              className="flex w-[112px] flex-none items-center gap-2 text-[13px] font-medium hover:underline sm:w-[180px]"
            >
              <CompanyTile name={i.name} logo={i.logo} size={26} />
              <span className="truncate">{i.name}</span>
            </Link>
            <span className="relative h-[22px] flex-1 overflow-hidden rounded-[6px] bg-orv-raised">
              <span
                className="absolute inset-y-0 flex overflow-hidden rounded-[6px]"
                style={{ left: `${open}%`, width: `${Math.max(2, back - open)}%` }}
              >
                <span
                  style={{
                    flex: Math.max(0.5, close - open),
                    background: skip ? 'var(--orv-chart-skip-a)' : 'var(--orv-accent-fill)',
                  }}
                />
                {back > close ? (
                  <span
                    style={{
                      flex: back - close,
                      background: skip
                        ? hatch('--orv-chart-skip-a', '--orv-chart-skip-b')
                        : hatch('--orv-chart-lock-a', '--orv-chart-lock-b'),
                    }}
                  />
                ) : null}
              </span>
            </span>
          </div>
        );
      })}
      <div aria-hidden className="ml-[120px] mt-1 flex text-[11.5px] text-orv-text2 sm:ml-[190px]">
        {Array.from({ length: Math.ceil(days / 3) }, (_, n) => (
          <span key={n} className="tabular flex-none" style={{ width: `${(3 / days) * 100}%` }}>
            {new Date(from + n * 3 * DAY).getUTCDate()}
          </span>
        ))}
      </div>
    </div>
  );
}

const TALL = 140;
function Bars({ m }: { m: IpoMonth }) {
  const top = Math.max(m.peakMinor, m.peopleHoldMinor, 1);
  const h = (v: number) => (v / top) * TALL;
  const peak = m.days.findIndex((d) => d.outMinor === m.peakMinor);
  const near = Math.abs(h(m.peakMinor) - h(m.peopleHoldMinor)) < 20;
  return (
    <div
      role="img"
      aria-label={`Money needed each day. The most is ${inr(m.peakMinor)}${m.peakDay ? ` on ${dayMonth(m.peakDay)}` : ''}; people hold ${inr(m.peopleHoldMinor)}.`}
      className="relative h-[170px]"
    >
      <div className="absolute inset-0 flex items-end gap-0.5">
        {m.days.map((d) => (
          <span
            key={d.day}
            title={`${longDay(d.day)}: ${inr(d.outMinor)}`}
            className="flex-1 rounded-t-[4px]"
            style={{
              height: d.outMinor ? Math.max(4, h(d.outMinor)) : 2,
              background: !d.outMinor
                ? 'var(--orv-sunken)'
                : d.outMinor > m.peopleHoldMinor
                  ? 'var(--orv-chart-over)'
                  : 'var(--orv-chart-asked)',
            }}
          />
        ))}
      </div>
      {m.peopleHoldMinor > 0 ? (
        <span
          className="absolute inset-x-0 border-t-2 border-dashed border-orv-success"
          style={{ bottom: h(m.peopleHoldMinor) }}
        >
          <span
            className={cn(
              'tabular absolute right-1 whitespace-nowrap rounded bg-orv-surface/85 px-1 text-[12px] font-medium text-orv-success',
              near && m.peakMinor > m.peopleHoldMinor ? 'top-1' : '-top-[22px]',
            )}
          >
            People hold {inr(m.peopleHoldMinor)}
          </span>
        </span>
      ) : null}
      {m.peakMinor > 0 && peak >= 0 ? (
        <span
          className="tabular absolute whitespace-nowrap text-[12px] font-semibold text-orv-warning"
          style={{
            bottom: h(m.peakMinor) + 5,
            ...(peak > m.days.length * 0.7
              ? { right: 0 }
              : { left: `${(peak / Math.max(1, m.days.length)) * 100}%` }),
          }}
        >
          Peak {inr(m.peakMinor)}
        </span>
      ) : null}
    </div>
  );
}

function Each({ m }: { m: IpoMonth }) {
  return (
    <Card title="Each IPO">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px]">
          <thead>
            <tr>
              <th scope="col" className={th}>
                IPO
              </th>
              <th scope="col" className={cn(th, '!text-right')}>
                Accounts
              </th>
              <th scope="col" className={cn(th, '!text-right')}>
                Gain
              </th>
              <th scope="col" className={cn(th, '!text-right')}>
                Profit
              </th>
              <th scope="col" className={cn(th, 'w-[24%]')}>
                Verdict
              </th>
            </tr>
          </thead>
          <tbody>
            {m.issues.map((i) => (
              <tr key={i.id}>
                <th scope="row" className={cn(td, 'font-medium')}>
                  <Link href={`/ipo/${i.id}`} className="flex items-center gap-2 hover:underline">
                    <CompanyTile name={i.name} logo={i.logo} size={24} />
                    {i.name}
                  </Link>
                </th>
                <td className={cn(td, 'tabular !text-right')}>{i.accounts || '—'}</td>
                <td className={cn(td, 'tabular !text-right text-orv-text2')}>
                  {i.gainPct === null ? '—' : pct(i.gainPct)}
                </td>
                <td
                  className={cn(
                    td,
                    'tabular !text-right font-semibold',
                    i.profitMinor < 0 && 'text-orv-warning',
                  )}
                >
                  {i.profitMinor ? inr(i.profitMinor, i.profitMinor > 0) : '—'}
                </td>
                <td className={td}>
                  {i.applied ? (
                    <Chip tone="good">Applied</Chip>
                  ) : i.gainPct === null ? (
                    <Chip>No GMP yet</Chip>
                  ) : i.verdict === 'all' ? (
                    <Chip tone="good">Apply with all</Chip>
                  ) : i.verdict === 'ready' ? (
                    <Chip tone="accent">Ready only</Chip>
                  ) : (
                    <Chip>Skip</Chip>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

const and = (xs: string[]) =>
  xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

function CardCash({ m }: { m: IpoMonth }) {
  const need = m.cardCashMinor > 0;
  const net = m.profitMinor - m.cardCostMinor;
  const n = m.cardCostMinor ? Math.floor(m.profitMinor / m.cardCostMinor) : 0;
  return (
    <Card label="Card cash">
      <h2 className="mb-1 text-[14px] font-medium text-orv-text2">Take for IPOs</h2>
      <Hero>{need ? inr(m.cardCashMinor) : 'Nothing'}</Hero>
      <p className="mb-3 mt-1">
        {need ? (
          <>
            From <strong className="font-semibold">{m.cardName ?? 'a card'}</strong>
            {m.cardCashBy ? (
              <>
                {' '}
                on <strong className="font-semibold">{longDay(m.cardCashBy)}</strong>
              </>
            ) : null}
            {m.cardBackBy ? `, back by ${dayMonth(m.cardBackBy)}` : ''}
            {m.cardBackFrom.length
              ? ` when ${and(m.cardBackFrom)} ${m.cardBackFrom.length === 1 ? 'refunds' : 'refund'}`
              : ''}
            .
          </>
        ) : m.peakMinor ? (
          'What people hold and your own money cover the busiest day.'
        ) : (
          'No IPO worth money in the next 30 days yet.'
        )}
      </p>
      <Line
        pad={7}
        title="Peak needed"
        sub={
          m.peakDay
            ? m.peakTo && m.peakTo !== m.peakDay
              ? dayRange(m.peakDay, m.peakTo)
              : dayMonth(m.peakDay)
            : undefined
        }
        value={inr(m.peakMinor)}
      />
      <Line pad={7} title="People already hold" sub="after refunds" value={inr(-m.peopleHoldMinor)} />
      {m.ownMinor > 0 ? (
        <Line pad={7} title="Your own free money" sub="in your banks" value={inr(-m.ownMinor)} />
      ) : null}
      {need ? (
        <Line
          pad={7}
          title="Card cash cost"
          sub={`${m.feePct}% charge`}
          value={inr(-m.cardCostMinor)}
          tone="warn"
        />
      ) : null}
      <Line
        pad={7}
        title="Expected profit"
        sub={`${m.worthIt} IPO${m.worthIt === 1 ? '' : 's'}`}
        value={inr(m.profitMinor, m.profitMinor > 0)}
        tone={m.profitMinor > 0 ? 'good' : undefined}
      />
      {m.worthIt ? (
        <Verdict
          className="mt-3"
          tone={net > 0 ? 'good' : 'warn'}
          title={
            net <= 0
              ? 'Not worth its cost'
              : need
                ? n > 1
                  ? `Worth it: ${n} times its cost`
                  : 'Worth it'
                : 'Costs nothing extra'
          }
          value={inr(net, net > 0)}
        />
      ) : null}
      {need ? (
        <>
          <ActLink
            look="pri"
            size={44}
            className="mt-3.5 w-full"
            href={`/money/cash?for=ipo&amount=${Math.round(m.cardCashMinor / 100)}`}
          >
            Plan the card cash
          </ActLink>
          <p className="mt-2.5 text-[12.5px] text-orv-text2">
            Opens Cash from card in Money, marked For IPOs. Its cost goes to these rounds.
          </p>
        </>
      ) : null}
    </Card>
  );
}
