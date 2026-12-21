import type { Task } from '@orvyn/contracts';
import { describe, expect, it } from 'vitest';
import { addDays, freeMinutes, readView, tasksForDay } from '../lib/day-timeline';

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
  skipped: false,
  skipReason: null,
  moves: 0,
};
const t = (id: string, f: Partial<Task>): Task => ({ ...base, id, title: id, ...f });
const DAY = '2026-12-18';
const ms = (h: number, m = 0, day = DAY) => {
  const [y, mo, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, mo - 1, d, h, m).getTime();
};
const iso = (h: number, m = 0, day = DAY) => new Date(ms(h, m, day)).toISOString();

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

describe('free time', () => {
  it('counts free minutes after now inside working hours, ignoring slivers under 15 min', () => {
    const busy = [
      { start: ms(13), end: ms(14) },
      { start: ms(14, 10), end: ms(15) },
    ];
    // working 9–18, from 12:00: 12–13 (60) + 14:00–14:10 (10, dropped) + 15–18 (180)
    expect(freeMinutes(DAY, [{ start: '09:00', end: '18:00' }], busy, ms(12))).toBe(240);
  });
});

describe('small things', () => {
  it('adds days across a year', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('remembers a view, and starts on the List; the old Day view is gone', () => {
    expect(readView('board')).toBe('board');
    expect(readView('review')).toBe('review');
    expect(readView(null)).toBe('list');
    expect(readView('day')).toBe('list');
  });
});
