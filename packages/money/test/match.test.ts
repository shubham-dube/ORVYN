import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { matchPayment, matchWindowMs, mergeSighting, type Sighting2 } from '../src/match';

const { cases } = JSON.parse(readFileSync(join(__dirname, '../fixtures/match.json'), 'utf8')) as {
  cases: { id: string; candidate: Sighting2; recent: Sighting2[]; expect: string | null }[];
};

describe('one payment, many sightings (spec 0027 §B: every fixture)', () => {
  it('has at least 20 cases', () => expect(cases.length).toBeGreaterThanOrEqual(20));
  for (const c of cases) {
    it(c.id, () => {
      expect(matchPayment(c.candidate, c.recent)).toEqual(c.expect === null ? null : { id: c.expect });
    });
  }
  it('windows by pair of sources', () => {
    expect(matchWindowMs('sms', 'notification')).toBe(10 * 60_000);
    expect(matchWindowMs('notification', 'email')).toBe(6 * 3_600_000);
    expect(matchWindowMs('statement', 'manual')).toBe(36 * 3_600_000);
    expect(matchWindowMs('recurring', 'statement')).toBe(3 * 86_400_000);
    expect(matchWindowMs('voice', 'notification')).toBe(2 * 3_600_000);
    expect(matchWindowMs('manual', 'drop')).toBeNull();
  });
});

describe('merging a sighting into the recorded row', () => {
  it('adds the source and fills what was missing', () => {
    expect(
      mergeSighting(
        { source: 'sms', seenIn: [], refNo: null, rawMerchant: '', accountId: null, reviewed: false },
        {
          source: 'email',
          refNo: '634512345678',
          dedupeKey: 'ref:634512345678',
          rawMerchant: 'SWIGGY',
          accountId: 'acc-1',
        },
      ),
    ).toEqual({
      seenIn: ['sms', 'email'],
      refNo: '634512345678',
      dedupeKey: 'ref:634512345678',
      rawMerchant: 'SWIGGY',
      accountId: 'acc-1',
    });
  });
  it('never overwrites what the person chose or what the row has', () => {
    expect(
      mergeSighting(
        {
          source: 'email',
          seenIn: ['email', 'sms'],
          refNo: '111111111111',
          categoryId: 'cat-food',
          note: 'dinner',
          reviewed: true,
          accountId: 'acc-1',
        },
        { source: 'sms', refNo: '111111111111', categoryId: 'cat-other', note: 'x', accountId: 'acc-2' },
      ),
    ).toEqual({});
  });
  it('fills a category on a row not looked at yet, and keeps a recurring row its schedule', () => {
    expect(
      mergeSighting(
        { source: 'recurring', seenIn: ['recurring'], categoryId: null, reviewed: false },
        { source: 'sms', categoryId: 'cat-rent', seenIn: ['sms', 'notification'] },
      ),
    ).toEqual({ seenIn: ['recurring', 'sms', 'notification'], categoryId: 'cat-rent' });
  });
});
