import type { IpoMonth } from '@orvyn/contracts';
import { describe, expect, it } from 'vitest';
import { cashLine, outBars, shiftMonth } from '../lib/ipo-month';

const m = (x: Partial<IpoMonth>): IpoMonth => ({
  month: '2026-12',
  issues: [],
  days: [],
  peakMinor: 0,
  peakDay: null,
  haveMinor: 0,
  cardCashMinor: 0,
  cardCashBy: null,
  cardCostMinor: 0,
  feePct: 2,
  profitMinor: 0,
  ...x,
});
const money = (n: number) => `₹${n / 100}`;
const issue = {
  id: 'i',
  name: 'Nexa',
  openDate: '2026-12-10',
  refundDate: null,
  listingDate: null,
  verdict: 'all' as const,
  accounts: 2,
  needMinor: 3_000_000,
  profitMinor: 100_000,
  from: 'worth' as const,
};

describe('the month plan (spec 0035 §8)', () => {
  it('moves across years', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });

  it('keeps only the days money changes, scaled to the peak', () => {
    const bars = outBars(
      m({
        peakMinor: 400,
        peakDay: '2026-12-11',
        days: [
          { day: '2026-12-10', outMinor: 200 },
          { day: '2026-12-11', outMinor: 400 },
          { day: '2026-12-12', outMinor: 400 },
          { day: '2026-12-15', outMinor: 0 },
        ],
      }),
    );
    expect(bars.map((b) => [b.day, b.share, b.peak])).toEqual([
      ['2026-12-10', 0.5, false],
      ['2026-12-11', 1, true],
      ['2026-12-15', 0, false],
    ]);
  });

  it('says whether card cash is needed and what it costs', () => {
    expect(cashLine(m({}), money)).toMatch(/Nothing to apply/);
    expect(cashLine(m({ issues: [issue], peakMinor: 3_000_000, haveMinor: 5_000_000 }), money)).toMatch(
      /enough/,
    );
    expect(
      cashLine(
        m({ issues: [issue], cardCashMinor: 1_000_000, cardCashBy: '2026-12-10', cardCostMinor: 20_000 }),
        money,
      ),
    ).toBe('₹10000 short at the peak on 2026-12-10: card cash at about 2% costs ₹200.');
  });
});
