import { describe, expect, it } from 'vitest';
import {
  ago,
  dateLine,
  dayNote,
  daysInMonth,
  hourWord,
  monthCurves,
  monthsBefore,
  nearDay,
  safeToday,
  topCategories,
  weekNote,
} from '../src/modules/brief/dash';

describe('the dashboard’s sums and words (spec 0038)', () => {
  it('days', () => {
    expect(dateLine('2026-12-25')).toBe('Fri, 25 Dec');
    expect(
      ['2026-12-25', '2026-12-26', '2026-12-24', '2026-12-29', '2027-01-02'].map((d) =>
        nearDay(d, '2026-12-25'),
      ),
    ).toEqual(['Today', 'Tomorrow', 'Yesterday', 'Tue', '2 Jan']);
    expect(daysInMonth('2028-02-10')).toBe(29);
    expect(monthsBefore('2026-02-14')).toEqual(['2026-01', '2025-12', '2025-11']);
    expect([0, 9, 12, 16].map(hourWord)).toEqual(['midnight', '9 am', 'noon', '4 pm']);
    const now = Date.parse('2026-12-25T10:00:00Z');
    expect(ago('2026-12-25T08:00:00Z', now)).toBe('2 h');
    expect(ago('2026-12-25T09:59:50Z', now)).toBe('1 m');
    expect(ago('2026-12-20T10:00:00Z', now)).toBe('5 d');
  });

  it('the usual month is the average of the months before that had spending', () => {
    const perDay = new Map([
      ['2026-11-01', 1000],
      ['2026-11-30', 500],
      ['2026-10-02', 3000],
      // September had nothing: it is not a month of zero
      ['2026-12-01', 400],
      ['2026-12-03', 100],
    ]);
    const m = monthCurves(perDay, '2026-12-03');
    expect(m.curve).toEqual([400, 400, 500]);
    expect(m.usual).toHaveLength(31);
    expect(m.usual.slice(0, 2)).toEqual([500, 2000]);
    // November has no 31st: it keeps its last figure
    expect(m.usual[30]).toBe((1500 + 3000) / 2);
    expect(m.underMinor).toBe(1500);
    expect(monthCurves(new Map(), '2026-12-03')).toMatchObject({
      curve: [0, 0, 0],
      usual: [],
      underMinor: null,
    });
  });

  it('safe to spend: what is left over the days left, never below nothing', () => {
    const base = {
      budgetMinor: 3_100_000,
      usual: [],
      spentMonthMinor: 1_300_000,
      spentTodayMinor: 100_000,
      today: '2026-12-13',
    };
    // 31,000 − 12,000 before today, over 19 days
    expect(safeToday(base)).toEqual({ allowMinor: 100_000, tomorrowMinor: 100_000 });
    expect(safeToday({ ...base, spentMonthMinor: 9_000_000 }).allowMinor).toBe(0);
    expect(safeToday({ ...base, budgetMinor: null })).toEqual({ allowMinor: null, tomorrowMinor: null });
    expect(safeToday({ ...base, budgetMinor: null, usual: [0, 3_100_000] }).allowMinor).toBe(100_000);
    // the last day: tomorrow is a new month
    expect(safeToday({ ...base, today: '2026-12-31' }).tomorrowMinor).toBe(100_000);
  });

  it('categories: four and the rest', () => {
    expect(
      topCategories([
        { name: 'Rent', minor: 50 },
        { name: 'Food', minor: 40 },
        { name: null, minor: 5 },
        { name: 'Bills', minor: 30 },
        { name: 'Travel', minor: 20 },
        { name: 'Fun', minor: 10 },
      ]),
    ).toEqual([
      { name: 'Rent', minor: 50 },
      { name: 'Food', minor: 40 },
      { name: 'Bills', minor: 30 },
      { name: 'Travel', minor: 20 },
      { name: 'Other', minor: 15 },
    ]);
    expect(topCategories([])).toEqual([]);
  });

  it('notes on a week and a day', () => {
    const d = (date: string, load: number) => ({ date, load });
    expect(weekNote([d('2026-12-22', 90), d('2026-12-25', 30)], '2026-12-25')).toBe('Tue busiest');
    expect(weekNote([d('2026-12-22', 10), d('2026-12-25', 30)], '2026-12-25')).toBe('Today busiest');
    expect(weekNote([d('2026-12-22', 0)], '2026-12-25')).toBe('Quiet week');
    expect([dayNote(0, 0), dayNote(1, 3), dayNote(5, 0)]).toEqual(['light day', '4 planned', 'full day']);
  });
});
