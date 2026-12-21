import { describe, expect, it } from 'vitest';
import { buildReview, type Closing, type Outcome, outcomeOf, partOf, shares, shiftDay } from '../src';

const today = '2026-12-21'; // Monday
let n = 0;
const c = (back: number, outcome: Outcome, o: Partial<Closing> = {}): Closing => ({
  taskId: `t${n++}`,
  title: 'x',
  projectId: null,
  outcome,
  reason: null,
  closedDay: shiftDay(today, -back),
  minute: 600,
  ...o,
});
const review = (closings: Closing[], moved: { taskId: string; title: string; moves: number }[] = []) =>
  buildReview({ today, closings, moved });

describe('how a task ended (spec 0033)', () => {
  it('any time on its day, or before, or with no day at all, is on time', () => {
    expect(outcomeOf({ skipped: false, closedDay: '2026-12-21', dueDay: '2026-12-21' })).toBe('on_time');
    expect(outcomeOf({ skipped: false, closedDay: '2026-12-20', dueDay: '2026-12-21' })).toBe('on_time');
    expect(outcomeOf({ skipped: false, closedDay: '2026-12-21', dueDay: null })).toBe('on_time');
  });
  it('the day after is late; skipped is skipped whatever the day', () => {
    expect(outcomeOf({ skipped: false, closedDay: '2026-12-22', dueDay: '2026-12-21' })).toBe('late');
    expect(outcomeOf({ skipped: true, closedDay: '2026-12-22', dueDay: '2026-12-21' })).toBe('skipped');
  });
  it('parts of the day meet at 11, 17 and 20', () => {
    expect([659, 660, 1019, 1020, 1199, 1200].map(partOf)).toEqual([
      'morning',
      'midday',
      'midday',
      'evening',
      'evening',
      'night',
    ]);
  });
});

describe('the Review', () => {
  it('says nothing about nothing', () => {
    const r = review([]);
    expect(r.ranges.map((x) => x.days)).toEqual([7, 28, 56]);
    expect(r.ranges[0]).toMatchObject({
      total: 0,
      pct: { on_time: 0, late: 0, skipped: 0 },
      oneIn: null,
      previousOnTime: null,
      longestRun: 0,
      skipsPerWeek: 0,
    });
    expect(r.insight).toBeNull();
    expect(r.weeks).toHaveLength(8);
    expect(r.weeks.at(-1)).toMatchObject({ to: today, pct: 0 });
  });

  it('percentages add up to 100', () => {
    expect(shares({ on_time: 1, late: 1, skipped: 1 })).toEqual({ on_time: 34, late: 33, skipped: 33 });
    const s = shares({ on_time: 5, late: 1, skipped: 1 });
    expect(s.on_time + s.late + s.skipped).toBe(100);
  });

  it('counts each range on its own and compares with the same time before', () => {
    const r = review([c(0, 'on_time'), c(6, 'skipped'), c(7, 'late'), c(8, 'on_time'), c(27, 'on_time')]);
    expect(r.ranges[0]).toMatchObject({
      total: 2,
      tally: { on_time: 1, late: 0, skipped: 1 },
      previousOnTime: 50,
    });
    expect(r.ranges[1]).toMatchObject({ total: 5, oneIn: 5, previousOnTime: null });
    expect(r.ranges[0]!.perDay).toHaveLength(7);
    expect(r.ranges[0]!.perDay[0]).toEqual({ day: '2026-12-15', tally: { on_time: 0, late: 0, skipped: 1 } });
  });

  it('how often: per week over the time there is, and the longest run of days without one', () => {
    const r = review([c(27, 'on_time'), c(20, 'skipped'), c(10, 'skipped'), c(0, 'on_time')]).ranges[1]!;
    expect(r.skipsPerWeek).toBe(0.5);
    expect(r.longestRun).toBe(10);
    // three days of history: twice is "twice a week", not half a time a week
    expect(review([c(2, 'skipped'), c(1, 'skipped')]).ranges[2]!.skipsPerWeek).toBe(2);
    // days before anything was closed are not a run
    expect(review([c(2, 'on_time'), c(1, 'skipped')]).ranges[1]!.longestRun).toBe(1);
  });

  it('reasons and projects, most first; no reason last on a tie', () => {
    const r = review([
      c(1, 'skipped', { reason: 'forgot', projectId: 'a' }),
      c(1, 'skipped', { reason: 'no_time', projectId: 'a' }),
      c(1, 'skipped', { reason: 'no_time' }),
      c(1, 'skipped'),
      c(1, 'on_time', { projectId: 'a', reason: 'forgot' }),
    ]).ranges[0]!;
    expect(r.reasons).toEqual([
      { reason: 'no_time', count: 2 },
      { reason: 'forgot', count: 1 },
      { reason: null, count: 1 },
    ]);
    expect(r.projects[0]).toEqual({ projectId: 'a', tally: { on_time: 1, late: 0, skipped: 2 } });
  });

  it('the grid puts a skip on its weekday and part; the insight needs enough on both sides', () => {
    const night = [0, 1, 2, 3, 4].map((d) => c(d, d < 2 ? 'skipped' : 'on_time', { minute: 1260 }));
    const day = [0, 1, 2, 3, 4].map((d) => c(d, 'on_time'));
    const r = review([...night, ...day]);
    expect(r.heat.find((h) => h.part === 'night')!.days).toEqual([1, 0, 0, 0, 0, 0, 1]);
    expect(r.insight).toEqual({ part: 'night', pct: 40, restPct: 0 });
    expect(review([...night, ...day.slice(1)]).insight).toBeNull();
  });

  it('what keeps moving: most moves first, five at most, never the unmoved', () => {
    const m = [0, 1, 2, 3, 4, 5, 6].map((k) => ({ taskId: `${k}`, title: `T${k}`, moves: k }));
    expect(review([], m).moved.map((x) => x.moves)).toEqual([6, 5, 4, 3, 2]);
  });
});
