'use client';

import { formatMoney, type IpoMonth } from '@orvyn/contracts';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { WORTH_WORD } from '@/components/ipo-decide';
import { Badge, Glass, SkeletonCards } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { cashLine, monthName, outBars, shiftMonth, thisMonth } from '@/lib/ipo-month';

const day = (d: string | null) =>
  d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '—';

/** Plan the month (spec 0035 §8): what to apply for, money out by day, the peak and card cash. */
export default function IpoMonthPage() {
  const [month, setMonth] = useState(thisMonth);
  const [m, setM] = useState<IpoMonth | null>(null);
  useEffect(() => {
    setM(null);
    api<IpoMonth>(`/ipo/month?month=${month}`)
      .then(setM)
      .catch(() => undefined);
  }, [month]);
  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/ipo"
        className="inline-flex items-center gap-1 px-1 text-[13px] text-orv-text2 hover:text-orv-text"
      >
        <ArrowLeft size={14} /> IPO desk
      </Link>
      <header className="flex flex-wrap items-end justify-between gap-3 px-1">
        <div>
          <span className="text-small text-orv-text2">Plan the month</span>
          <h1 className="text-title font-semibold">{monthName(month)}</h1>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            aria-label="Last month"
            onClick={() => setMonth(shiftMonth(month, -1))}
          >
            <ChevronLeft size={16} />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Next month"
            onClick={() => setMonth(shiftMonth(month, 1))}
          >
            <ChevronRight size={16} />
          </Button>
        </div>
      </header>
      {!m ? (
        <SkeletonCards count={3} label="Loading the month" />
      ) : (
        <>
          <Glass
            level="pane"
            as="section"
            aria-label="Money"
            className="grid grid-cols-2 gap-3 p-5 sm:grid-cols-4"
          >
            {(
              [
                ['Peak out', formatMoney(m.peakMinor), m.peakDay ? `on ${day(m.peakDay)}` : ''],
                ['At hand', formatMoney(m.haveMinor), 'yours and partners’'],
                [
                  'Card cash',
                  formatMoney(m.cardCashMinor),
                  m.cardCashMinor ? `costs ${formatMoney(m.cardCostMinor)}` : 'not needed',
                ],
                ['Expected profit', formatMoney(m.profitMinor), 'after costs'],
              ] as const
            ).map(([k, v, s]) => (
              <div key={k}>
                <p className="text-[12px] text-orv-text2">{k}</p>
                <p className="text-[20px] font-semibold tabular-nums">{v}</p>
                <p className="text-[12px] text-orv-text2">{s}</p>
              </div>
            ))}
            <p className="col-span-full text-[13px]">{cashLine(m, formatMoney)}</p>
          </Glass>

          <Glass level="pane" as="section" aria-label="IPOs this month" className="flex flex-col gap-2 p-5">
            <h2 className="text-[14px] font-semibold">IPOs</h2>
            {m.issues.length ? (
              <ul className="flex flex-col">
                {m.issues.map((i) => (
                  <li
                    key={i.id}
                    className="flex flex-wrap items-center gap-2 border-t border-orv-line py-2 first:border-0"
                  >
                    <Link
                      href={`/ipo/${i.id}`}
                      className="min-w-0 flex-1 text-[14px] font-medium hover:underline"
                    >
                      {i.name}
                    </Link>
                    <Badge tone={i.verdict === 'skip' ? 'warning' : 'success'}>{WORTH_WORD[i.verdict]}</Badge>
                    <span className="w-full text-[12.5px] text-orv-text2">
                      Opens {day(i.openDate)} · refund {day(i.refundDate)} · lists {day(i.listingDate)} ·{' '}
                      {i.accounts} {i.accounts === 1 ? 'account' : 'accounts'} · {formatMoney(i.needMinor)}{' '}
                      out · {formatMoney(i.profitMinor)} expected
                      {i.from === 'round' ? ' · from your round' : ''}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-orv-text2">No open or upcoming IPOs in this month.</p>
            )}
          </Glass>

          {m.days.length ? (
            <Glass
              level="pane"
              as="section"
              aria-label="Money out by day"
              className="flex flex-col gap-2 p-5"
            >
              <h2 className="text-[14px] font-semibold">Money out by day</h2>
              <ul className="flex flex-col gap-1.5">
                {outBars(m).map((b) => (
                  <li key={b.day} className="flex items-center gap-3 text-[12.5px]">
                    <span className="w-14 text-orv-text2">{day(b.day)}</span>
                    <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-orv-line">
                      <span
                        className={cn('block h-full rounded-full', b.peak ? 'bg-orv-accent' : 'bg-orv-text2')}
                        style={{ width: `${Math.max(b.share * 100, b.outMinor ? 2 : 0)}%` }}
                      />
                    </span>
                    <span className="w-24 text-right tabular-nums">{formatMoney(b.outMinor)}</span>
                  </li>
                ))}
              </ul>
            </Glass>
          ) : null}
        </>
      )}
    </div>
  );
}
