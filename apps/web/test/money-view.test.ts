import { describe, expect, it } from 'vitest';
import {
  chipMatches,
  dayWords,
  dueWords,
  groupByDay,
  monthDelta,
  paceBar,
  readMoneyView,
  safeLine,
  seenLine,
  sightings,
  sourceMarks,
} from '../lib/money-view';

const fmt = (m: number) => `₹${Math.round(m / 100)}`;

describe('the remembered view', () => {
  it('reads a known view, opens an old one where its things went, and falls back to Spending', () => {
    expect(readMoneyView('accounts')).toBe('accounts');
    expect(readMoneyView('cards')).toBe('cards');
    expect(readMoneyView('overview')).toBe('now');
    expect(readMoneyView('activity')).toBe('spending');
    expect(readMoneyView('plans')).toBe('spending');
    expect(readMoneyView('board')).toBe('spending');
    expect(readMoneyView(null)).toBe('spending');
  });
});

describe('source marks', () => {
  it('falls back to the source when seenIn is empty', () => {
    expect(sightings({ source: 'sms', seenIn: [] })).toEqual(['sms']);
    expect(sourceMarks({ source: 'manual' })).toEqual(['Typed']);
  });
  it('orders and de-duplicates the sources', () => {
    expect(sourceMarks({ source: 'email', seenIn: ['email', 'sms', 'email'] })).toEqual(['SMS', 'Mail']);
    expect(sightings({ source: 'recurring', seenIn: ['recurring', 'email', 'notification'] })).toEqual([
      'notification',
      'email',
      'recurring',
    ]);
  });
  it('says a payment was counted once only when seen more than once', () => {
    expect(seenLine({ source: 'sms', seenIn: ['sms'] })).toBeNull();
    expect(seenLine({ source: 'sms', seenIn: ['sms', 'email'] })).toBe('Seen in SMS and mail, counted once');
    expect(seenLine({ source: 'email', seenIn: ['email', 'sms', 'notification'] })).toBe(
      'Seen in SMS, an app notification and mail, counted once',
    );
  });
});

describe('days', () => {
  it('names nearby days and dates the rest', () => {
    expect(dayWords('2026-12-18', '2026-12-18')).toBe('Today');
    expect(dayWords('2026-12-17', '2026-12-18')).toBe('Yesterday');
    expect(dayWords('2026-12-14', '2026-12-18')).toMatch(/Mon.*14 Dec/);
    expect(dayWords('2025-12-14', '2026-12-18')).toMatch(/2025/);
  });
  it('says when a bill is due', () => {
    expect(dueWords('2026-12-16', '2026-12-18')).toBe('Overdue');
    expect(dueWords('2026-12-18', '2026-12-18')).toBe('Today');
    expect(dueWords('2026-12-19', '2026-12-18')).toBe('Tomorrow');
    expect(dueWords('2026-12-21', '2026-12-18')).toBe('In 3 days');
    expect(dueWords('2026-12-30', '2026-12-18')).toMatch(/30 Dec/);
  });
  it('groups payments by local day with counted totals', () => {
    const g = groupByDay(
      [
        { id: 'a', occurredAt: '2026-12-18T05:00:00Z', amountMinor: 100, direction: 'debit' as const },
        { id: 'b', occurredAt: '2026-12-17T20:00:00Z', amountMinor: 200, direction: 'debit' as const }, // 18th in IST
        { id: 'c', occurredAt: '2026-12-17T10:00:00Z', amountMinor: 500, direction: 'credit' as const },
        {
          id: 'd',
          occurredAt: '2026-12-17T09:00:00Z',
          amountMinor: 50,
          direction: 'debit' as const,
          transfer: true,
        },
        {
          id: 'e',
          occurredAt: '2026-12-17T08:00:00Z',
          amountMinor: 70,
          direction: 'credit' as const,
          counted: false,
        },
      ],
      'Asia/Kolkata',
    );
    expect(g.map((x) => [x.day, x.outMinor, x.inMinor, x.items.length])).toEqual([
      ['2026-12-18', 300, 0, 2],
      ['2026-12-17', 0, 500, 3],
    ]);
  });
});

describe('the month summary', () => {
  const pace = {
    day: 18,
    daysInMonth: 31,
    spentMinor: 44_000_00,
    lastMonthSameDayMinor: 50_000_00,
    lastMonthMinor: 80_000_00,
    projectedMinor: 75_000_00,
    budgetMinor: 60_000_00,
    safePerDayMinor: 1_230_00,
  };
  it('compares with last month by the same day', () => {
    expect(monthDelta(pace)).toEqual({ pct: 12, dir: 'down' });
    expect(monthDelta({ spentMinor: 10, lastMonthSameDayMinor: 0 })).toBeNull();
    expect(monthDelta({ spentMinor: 150, lastMonthSameDayMinor: 100 })).toEqual({ pct: 50, dir: 'up' });
  });
  it('measures against the budget, else last month', () => {
    expect(paceBar(pace)).toMatchObject({ of: 'budget', fill: 44 / 60, over: false });
    expect(paceBar(pace)!.tick).toBeCloseTo(18 / 31);
    expect(paceBar({ ...pace, budgetMinor: null })).toMatchObject({ of: 'last', fill: 44 / 80 });
    expect(paceBar({ ...pace, budgetMinor: null, lastMonthMinor: 0 })).toBeNull();
    expect(paceBar({ ...pace, spentMinor: 70_000_00 })).toMatchObject({ fill: 1, over: true });
  });
  it('says what is safe, or where the month is heading', () => {
    expect(safeLine(pace, true, fmt)).toBe('₹1230 a day is safe · 13 days left');
    expect(safeLine({ ...pace, safePerDayMinor: 0 }, true, fmt)).toBe('The budget is used up · 13 days left');
    expect(safeLine({ ...pace, budgetMinor: null, safePerDayMinor: null }, true, fmt)).toBe(
      'On pace for ₹75000',
    );
    expect(safeLine(pace, false, fmt)).toBe('₹44000 of a ₹60000 budget');
  });
});

describe('Activity chips', () => {
  const t = {
    direction: 'debit' as const,
    reviewed: false,
    accountId: 'acc',
    source: 'sms',
    seenIn: ['sms', 'email'],
  };
  it('filters by direction, review, mail and account', () => {
    expect(chipMatches(t, 'all')).toBe(true);
    expect(chipMatches(t, 'out')).toBe(true);
    expect(chipMatches(t, 'in')).toBe(false);
    expect(chipMatches(t, 'check')).toBe(true);
    expect(chipMatches({ ...t, reviewed: true }, 'check')).toBe(false);
    expect(chipMatches(t, 'mail')).toBe(true);
    expect(chipMatches({ ...t, seenIn: [] }, 'mail')).toBe(false);
    expect(chipMatches(t, 'acct:acc')).toBe(true);
    expect(chipMatches(t, 'acct:other')).toBe(false);
  });
});
