import { describe, expect, it } from 'vitest';
import { arcHours, type ArcItem, arcPath, arcPoint, bigWords, upNext } from '../lib/day-arc';
import { atTime, onDay, places, SOMEDAY, tonightSlot } from '../lib/task-moves';

const d = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m);
const NOW = d(21, 14, 24); // Monday
const none = SOMEDAY;

describe('moving a task (spec 0033)', () => {
  it('keeps its time of day on another day', () => {
    const t = { ...none, dueAt: d(20, 20, 30).toISOString() };
    expect(onDay(t, '2026-12-22', NOW)).toEqual({ ...none, dueAt: d(22, 20, 30).toISOString() });
    const block = { ...none, scheduledStart: d(20, 9).toISOString() };
    expect(onDay(block, '2026-12-22', NOW).scheduledStart).toBe(d(22, 9).toISOString());
  });
  it('to today: a time still ahead stays, one already gone becomes any time', () => {
    expect(onDay({ ...none, dueAt: d(20, 20).toISOString() }, '2026-12-21', NOW).dueAt).toBe(
      d(21, 20).toISOString(),
    );
    expect(onDay({ ...none, dueAt: d(20, 9).toISOString() }, '2026-12-21', NOW)).toEqual({
      ...none,
      dueDate: '2026-12-21',
    });
  });
  it('a task with only a day gets only a day', () => {
    expect(onDay({ ...none, dueDate: '2026-12-19' }, '2026-12-22', NOW)).toEqual({
      ...none,
      dueDate: '2026-12-22',
    });
    expect(atTime(d(21, 20).getTime())).toEqual({ ...none, dueAt: d(21, 20).toISOString() });
  });
  it('tonight is 8 PM, then the next free half hour, then an earlier one, then nothing', () => {
    const b = (a: Date, z: Date) => ({ start: a.getTime(), end: z.getTime() });
    expect(tonightSlot(NOW, [])).toBe(d(21, 20).getTime());
    expect(tonightSlot(NOW, [b(d(21, 19, 45), d(21, 20, 45))])).toBe(d(21, 21).getTime());
    expect(tonightSlot(NOW, [b(d(21, 20), d(21, 23, 30))])).toBe(d(21, 19, 30).getTime());
    expect(tonightSlot(d(21, 23), [])).toBeNull();
  });
  it('Saturday and next week are never today or tomorrow', () => {
    const at = (day: number) => Object.fromEntries(places(d(day, 12), false).map((p) => [p.key, p]));
    expect(at(21).weekend).toMatchObject({ label: 'Saturday', day: '2026-12-26' });
    expect(at(21).week!.day).toBe('2026-12-28');
    expect(at(25).weekend).toMatchObject({ label: 'Next Saturday', day: '2027-01-02' }); // Friday
    expect(at(26).weekend!.day).toBe('2027-01-02'); // Saturday
    expect(at(27).weekend!.day).toBe('2027-01-02'); // Sunday
    expect(at(27).week!.day).toBe('2027-01-04'); // Sunday: tomorrow is Monday already
  });
  it('a repeating task can’t go to someday', () => {
    expect(places(NOW, true).map((p) => p.key)).not.toContain('someday');
    expect(places(NOW, false)).toHaveLength(6);
  });
});

describe('the day arc', () => {
  const i = (key: string, a: Date, z: Date, closed = false): ArcItem => ({
    key,
    title: key,
    start: a.getTime(),
    end: z.getTime(),
    colour: 'x',
    closed,
  });
  it('covers 7 to 23, and more only when it must', () => {
    const day = d(21, 0).getTime();
    expect(arcHours([], day)).toEqual({ from: 7, to: 23 });
    expect(arcHours([i('a', d(21, 5, 30), d(21, 6)), i('b', d(21, 23), d(21, 23, 40))], day)).toEqual({
      from: 5,
      to: 24,
    });
  });
  it('runs from the left over the top to the right', () => {
    const a = { cx: 100, cy: 100, r: 80 };
    expect(arcPoint(a, 0).map(Math.round)).toEqual([20, 100]);
    expect(arcPoint(a, 0.5).map(Math.round)).toEqual([100, 20]);
    expect(arcPoint(a, 1).map(Math.round)).toEqual([180, 100]);
    expect(arcPath(a, 0, 1)).toBe('M20.0 100.0 A80 80 0 0 1 180.0 100.0');
    expect(arcPath(a, 0.5, 0.5, 7)).not.toContain('NaN');
  });
  it('what is on wins over what is next; done things are neither', () => {
    const now = NOW.getTime();
    const on = i('on', d(21, 14), d(21, 15));
    const next = i('next', d(21, 14, 30), d(21, 15));
    expect(upNext([next, on], now)?.key).toBe('on');
    expect(upNext([next, { ...on, closed: true }], now)?.key).toBe('next');
    expect(upNext([i('past', d(21, 9), d(21, 10))], now)).toBeNull();
  });
  it('says how long', () => {
    const now = NOW.getTime();
    expect(bigWords(i('a', d(21, 15), d(21, 16)), now)).toBe('in 36 min');
    expect(bigWords(i('a', d(21, 17), d(21, 18)), now)).toBe('in 2h 36m');
    expect(bigWords(i('a', d(21, 14), d(21, 15)), now)).toBe('Now');
    expect(bigWords(i('a', d(21, 9), d(21, 9)), now)).toBe('Earlier');
    expect(bigWords(i('a', d(21, 9), d(21, 9), true), now)).toBe('Done');
  });
});
