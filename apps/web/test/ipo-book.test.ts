import { describe, expect, it } from 'vitest';
import { bookQuery } from '../lib/ipo-book';
import { MENU_STATUSES, nextActions, STATUS_WORD } from '../lib/pool-roster';

describe('the Book (spec 0035 §10)', () => {
  it('builds the filter query, leaving out what isn’t set', () => {
    expect(bookQuery({})).toBe('');
    expect(bookQuery({ year: 2026, outcome: 'sold' })).toBe('?year=2026&outcome=sold');
  });
});

describe('applying for themselves (spec 0035 §11)', () => {
  it('has a word, can be picked, and can be undone with Will apply after all', () => {
    expect(STATUS_WORD.on_own).toBe('Applying for themselves');
    expect(MENU_STATUSES).toContain('on_own');
    expect(nextActions('on_own', false)).toEqual([{ label: 'Will apply after all', status: 'planned' }]);
  });
});
