import { describe, expect, it } from 'vitest';
import { bookQuery, importLine } from '../lib/ipo-book';
import { MENU_STATUSES, nextActions, STATUS_WORD } from '../lib/pool-roster';

const counts = (
  c: Partial<{ add: number; same: number; skip: number; newPeople: number; newIpos: number }>,
) => ({
  counts: { add: 0, same: 0, skip: 0, newPeople: 0, newIpos: 0, ...c },
});

describe('the Book (spec 0035 §10)', () => {
  it('builds the filter query, leaving out what isn’t set', () => {
    expect(bookQuery({})).toBe('');
    expect(bookQuery({ year: 2026, outcome: 'sold' })).toBe('?year=2026&outcome=sold');
  });

  it('says what Confirm will do before anything is saved', () => {
    expect(importLine(counts({ add: 2, same: 1, skip: 2, newPeople: 1, newIpos: 1 }))).toBe(
      '2 to add · 1 already in the Book · 2 skipped. New: 1 new person (added as Quiet), 1 IPO only you will see.',
    );
    expect(importLine(counts({ same: 3 }))).toBe('0 to add · 3 already in the Book.');
  });
});

describe('applying for themselves (spec 0035 §11)', () => {
  it('has a word, can be picked, and can be undone with Will apply after all', () => {
    expect(STATUS_WORD.on_own).toBe('Applying for themselves');
    expect(MENU_STATUSES).toContain('on_own');
    expect(nextActions('on_own', false)).toEqual([{ label: 'Will apply after all', status: 'planned' }]);
  });
});
