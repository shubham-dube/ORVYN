import type { Task } from '@orvyn/contracts';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  atWords,
  buildTimeline,
  freeMinutes,
  loadDots,
  readView,
  summaryLine,
  tasksForDay,
  weekDays,
} from '../lib/day-timeline';

const base: Task = {
  id: 'x',
  title: 't',
  notes: '',
  checklist: [],
  projectId: null,
  tags: [],
  priority: 0,
  dueDate: null,
  dueAt: null,
  scheduledStart: null,
  durationMin: null,
  timeZone: 'Asia/Kolkata',
  rrule: null,
  reminders: null,
  completedAt: null,
  lastDoneAt: null,
  source: 'typed',
  deadline: null,
  status: 'todo',
};
const t = (id: string, f: Partial<Task>): Task => ({ ...base, id, title: id, ...f });
const DAY = '2026-12-18';
const ms = (h: number, m = 0, day = DAY) => {
  const [y, mo, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, mo - 1, d, h, m).getTime();
};
const iso = (h: number, m = 0, day = DAY) => new Date(ms(h, m, day)).toISOString();
const ev = (key: string, h1: number, h2: number) => ({ key, start: ms(h1), end: ms(h2) });

describe('tasks for a picked day', () => {
  it('keeps what is planned for that day and what was finished on it', () => {
    const tasks = [
      t('due', { dueDate: DAY }),
      t('timed', { dueAt: iso(15) }),
      t('block', { scheduledStart: iso(10) }),
      t('deadline', { deadline: DAY }),
      t('other', { dueDate: addDays(DAY, 1) }),
      t('inbox', {}),
      t('doneHere', { dueDate: '2026-12-01', completedAt: iso(9) }),
      t('doneElse', { completedAt: iso(9, 0, '2026-12-17') }),
    ];
    const r = tasksForDay(tasks, DAY);
    expect(r.open.map((x) => x.id)).toEqual(['due', 'timed', 'block', 'deadline']);
    expect(r.done.map((x) => x.id)).toEqual(['doneHere']);
  });
});

describe('the merged timeline', () => {
  it('sorts events and timed tasks by start and shows gaps of 30 min or more between them', () => {
    const rows = buildTimeline({
      day: DAY,
      events: [{ key: 'standup', start: ms(10), end: ms(10, 30) }, ev('lunch', 13, 14)],
      tasks: [t('bill', { scheduledStart: iso(11), durationMin: 15 }), t('call', { dueAt: iso(14, 10) })],
      now: ms(8, 0, '2026-12-01'), // another day: no now line, no clipping
    });
    expect(rows.map((r) => r.kind)).toEqual(['event', 'gap', 'task', 'gap', 'event', 'task']);
    const gaps = rows.filter((r) => r.kind === 'gap');
    expect(gaps.map((g) => (g.kind === 'gap' ? g.minutes : 0))).toEqual([30, 105]);
    // 14:00 → 14:10 is only 10 minutes: no gap row
  });

  it('places the now line by time and never offers a gap in the past', () => {
    const rows = buildTimeline({
      day: DAY,
      events: [ev('a', 9, 10), ev('b', 16, 17)],
      tasks: [],
      now: ms(12),
    });
    expect(rows.map((r) => r.kind)).toEqual(['event', 'now', 'gap', 'event']);
    const gap = rows[2]!;
    expect(gap.kind === 'gap' && gap.minutes).toBe(240); // 12:00 → 16:00, not 10:00 → 16:00
  });

  it('puts the now line after a meeting that is running and at the end when the day is over', () => {
    const during = buildTimeline({ day: DAY, events: [ev('a', 11, 13)], tasks: [], now: ms(12) });
    expect(during.map((r) => r.kind)).toEqual(['event', 'now']);
    const late = buildTimeline({ day: DAY, events: [ev('a', 9, 10)], tasks: [], now: ms(22) });
    expect(late.at(-1)!.kind).toBe('now');
  });

  it('adds free time from the start of work and up to its end when working hours are known', () => {
    const rows = buildTimeline({
      day: DAY,
      events: [ev('a', 11, 12)],
      tasks: [],
      now: ms(7, 0, '2026-12-01'),
      working: [{ start: '09:00', end: '18:00' }],
    });
    expect(rows.map((r) => (r.kind === 'gap' ? `gap ${r.minutes}` : r.kind))).toEqual([
      'gap 120',
      'event',
      'gap 360',
    ]);
  });

  it('an empty day inside working hours is one free gap', () => {
    const rows = buildTimeline({
      day: DAY,
      events: [],
      tasks: [],
      now: ms(7, 0, '2026-12-01'),
      working: [{ start: '09:00', end: '17:00' }],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.kind === 'gap' && rows[0]!.minutes).toBe(480);
  });
});

describe('summary', () => {
  it('counts free minutes after now inside working hours, ignoring slivers under 15 min', () => {
    const busy = [
      { start: ms(13), end: ms(14) },
      { start: ms(14, 10), end: ms(15) },
    ];
    // working 9–18, from 12:00: 12–13 (60) + 14:00–14:10 (10, dropped) + 15–18 (180)
    expect(freeMinutes(DAY, [{ start: '09:00', end: '18:00' }], busy, ms(12))).toBe(240);
  });

  it('writes the line the way the spec shows it', () => {
    expect(summaryLine({ isToday: true, openTasks: 4, events: 2, freeMin: 190 })).toBe(
      '4 tasks · 2 events left · 3 h 10 m free',
    );
    expect(summaryLine({ isToday: false, openTasks: 5, events: 1, freeMin: 360 })).toBe(
      '5 tasks · 1 event · 6 h free',
    );
    expect(summaryLine({ isToday: true, openTasks: 1, events: 0, freeMin: 10 })).toBe('1 task');
    expect(summaryLine({ isToday: false, openTasks: 0, events: 0, freeMin: 0 })).toBe('Nothing planned');
  });
});

describe('week strip and small words', () => {
  it('one load dot per ~3 items, at most three', () => {
    expect([0, 1, 3, 4, 6, 7, 20].map(loadDots)).toEqual([0, 1, 1, 2, 2, 3, 3]);
  });
  it('weeks start on Monday', () => {
    const w = weekDays(DAY); // Friday 18 Dec 2026
    expect(w[0]).toBe('2026-12-14');
    expect(w[6]).toBe('2026-12-20');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('a free gap prefills quick add with its start', () => {
    expect(atWords(ms(15))).toBe('at 3pm');
    expect(atWords(ms(9, 30))).toBe('at 9:30am');
    expect(atWords(ms(0, 0))).toBe('at 12am');
  });
  it('remembers a view, and starts on Day', () => {
    expect(readView('board')).toBe('board');
    expect(readView('list')).toBe('list');
    expect(readView(null)).toBe('day');
    expect(readView('river')).toBe('day');
  });
});
