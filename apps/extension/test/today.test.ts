import { describe, expect, it } from 'vitest';
import type { TodayGlance } from '../src/core';
import { dayPlan, span, summaryLine } from '../src/day';
import { repeatLabel, understood } from '../src/understood';

const at = (h: number, m = 0) => new Date(2026, 11, 18, h, m).toISOString();
const task = (id: string, over: Partial<TodayGlance['tasks'][number]> = {}) => ({
  id,
  title: id,
  dueDate: '2026-12-18',
  dueAt: null,
  priority: 0,
  overdue: false,
  ...over,
});
const glance: TodayGlance = {
  today: '2026-12-18',
  tasks: [
    task('late', { overdue: true, dueDate: '2026-12-16' }),
    task('call', { dueAt: at(15) }),
    task('read'),
    task('pay', { priority: 3 }),
  ],
  events: [
    { id: 'standup', title: 'Standup', start: at(9), end: at(9, 30), location: '' },
    { id: 'review', title: 'Review', start: at(11), end: at(12), location: 'Room 2' },
    { id: 'holiday', title: 'Holiday', start: null, end: null, location: '' },
  ],
};

describe('Today in the extension (spec 0026 §7)', () => {
  const now = new Date(2026, 11, 18, 11, 20);

  it('says what is left: tasks, and events not yet over', () => {
    expect(dayPlan(glance, now).summary).toBe('4 tasks · 2 events left');
    expect(summaryLine(1, 0)).toBe('1 task left');
    expect(summaryLine(0, 1)).toBe('1 event left');
    expect(summaryLine(0, 0)).toBe('Nothing left today');
  });

  it('keeps overdue apart, merges events and timed tasks by start, all-day first', () => {
    const p = dayPlan(glance, now);
    expect(p.overdue.map((t) => t.id)).toEqual(['late']);
    expect(p.timeline.map((r) => r.id)).toEqual(['holiday', 'standup', 'review', 'call']);
    expect(p.anytime.map((t) => t.id)).toEqual(['pay', 'read']);
  });

  it('marks past and live events and puts the now line before what is still ahead', () => {
    const p = dayPlan(glance, now);
    const [, standup, review] = p.timeline;
    expect(standup).toMatchObject({ past: true, live: false });
    expect(review).toMatchObject({ past: false, live: true });
    expect(p.nowAt).toBe(2);
    expect(dayPlan(glance, new Date(2026, 11, 18, 23)).nowAt).toBe(4);
    expect(dayPlan(glance, new Date(2026, 11, 18, 7)).nowAt).toBe(1);
  });

  it('leaves out rows already ticked here', () => {
    const p = dayPlan(glance, now, ['call', 'pay']);
    expect(p.timeline.map((r) => r.id)).not.toContain('call');
    expect(p.anytime.map((t) => t.id)).toEqual(['read']);
    expect(p.summary).toBe('2 tasks · 2 events left');
  });

  it('writes lengths the way people say them', () => {
    expect(span(new Date(at(9)), new Date(at(9, 30)))).toBe('30 min');
    expect(span(new Date(at(9)), new Date(at(10, 15)))).toBe('1 h 15 min');
    expect(span(new Date(at(10)), new Date(at(10)))).toBe('');
  });
});

describe('understood chips', () => {
  const now = new Date('2026-12-18T09:00:00Z');

  it('turns the words it read into chips, in order', () => {
    const chips = understood('dentist fri 11 for 45m', now, 'Asia/Kolkata');
    expect(chips.map((c) => c.kind)).toEqual(expect.arrayContaining(['date', 'time', 'duration']));
    expect(chips.find((c) => c.kind === 'duration')?.label).toBe('45 min');
  });

  it('has nothing to say about plain words or nothing', () => {
    expect(understood('', now, 'Asia/Kolkata')).toEqual([]);
    expect(understood('buy milk', now, 'Asia/Kolkata')).toEqual([]);
  });

  it('names repeats in words', () => {
    expect(repeatLabel('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR')).toBe('every weekday');
    expect(repeatLabel('FREQ=MONTHLY;BYMONTHDAY=1')).toBe('every month on the 1st');
    expect(repeatLabel('FREQ=DAILY;INTERVAL=2')).toBe('every 2 days');
  });
});
