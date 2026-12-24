import { describe, expect, it } from 'vitest';
import { checkWords } from '../lib/pool-roster';

const c = (x: Partial<Parameters<typeof checkWords>[0] & object>) =>
  checkWords({
    state: 'found',
    by: 'pan',
    source: 'bigshare',
    appliedShares: null,
    allottedShares: null,
    at: null,
    ...x,
  });

describe('allotment check words (spec 0035 §5)', () => {
  it('says what the registrar said, in a line', () => {
    expect(c({ allottedShares: 150, appliedShares: 300 })).toEqual({
      text: 'Bigshare: 150 of 300 shares allotted',
      tone: 'good',
    });
    expect(c({ allottedShares: 0, appliedShares: 150 })?.text).toBe('Bigshare: not allotted (applied 150)');
    expect(c({ state: 'not_found', by: 'application', source: 'mufg' })?.text).toBe(
      'MUFG Intime has no application for this application number',
    );
    expect(c({ state: 'no_id', source: null })?.tone).toBe('warn');
    expect(c({ state: 'vault_only', source: null })?.text).toBe('PAN kept in the Vault only: check by hand');
    expect(checkWords(null)).toBeNull();
  });
});
