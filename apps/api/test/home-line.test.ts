import { describe, expect, it } from 'vitest';
import { freeWords, livingLine, type LineFacts } from '../src/modules/brief/home.line';

const base: LineFacts = {
  evening: false,
  needs: 0,
  current: null,
  next: null,
  tasksLeft: 0,
  freeMin: 0,
  tomorrow: null,
};

describe('the living line (spec 0029 §A, no AI)', () => {
  it('says what needs me and what is next', () => {
    expect(livingLine({ ...base, needs: 3, next: { title: 'Design review', at: '11:00' } })).toBe(
      '3 things need you · next: Design review at 11:00',
    );
    expect(livingLine({ ...base, needs: 1 })).toBe('1 thing needs you');
    expect(livingLine({ ...base, next: { title: 'Standup', at: '10:00' } })).toBe('Next: Standup at 10:00');
  });

  it('says where I am now', () => {
    expect(
      livingLine({
        ...base,
        current: { title: 'Planning', until: '12:00' },
        next: { title: 'Lunch', at: '13:00' },
      }),
    ).toBe('In Planning till 12:00 · next: Lunch at 13:00');
  });

  it('a clear day and its free time', () => {
    expect(livingLine({ ...base, freeMin: 300 })).toBe('Clear day — 5 h free');
    expect(livingLine({ ...base, freeMin: 10 })).toBe('All clear for today');
    expect(livingLine({ ...base, tasksLeft: 2, freeMin: 150 })).toBe('2 tasks left — 2 h 30 min free');
    expect(freeWords(45)).toBe('45 min');
    expect(freeWords(130)).toBe('2 h');
  });

  it('turns to tomorrow in the evening', () => {
    const tomorrow = { first: { title: 'Standup', at: '10:00' }, tasksPlanned: 0, bills: 0, billsMinor: 0 };
    expect(livingLine({ ...base, evening: true, tomorrow })).toBe('Tomorrow starts with Standup at 10:00');
    expect(
      livingLine({
        ...base,
        evening: true,
        needs: 2,
        tomorrow: { ...tomorrow, tasksPlanned: 3, bills: 1, billsMinor: 99_900 },
      }),
    ).toMatch(/^Tomorrow starts with Standup at 10:00 · 3 tasks · ₹999 due · 2 still need you$/);
    expect(
      livingLine({
        ...base,
        evening: true,
        tomorrow: { first: null, tasksPlanned: 0, bills: 0, billsMinor: 0 },
      }),
    ).toBe('Nothing planned for tomorrow yet');
  });
});
