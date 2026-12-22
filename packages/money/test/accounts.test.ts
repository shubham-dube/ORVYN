import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type AccountHint,
  type AccountLike,
  choicesFor,
  hintKey,
  identitiesFromJoin,
  institutionOf,
  looksAutomatic,
  nameFromHint,
  resolveAccount,
  sameDigits,
  suggestJoins,
  withIdentity,
} from '../src/accounts';

const F = JSON.parse(readFileSync(join(__dirname, '../fixtures/accounts.json'), 'utf8')) as {
  institutions: [string, string | null][];
  accounts: AccountLike[];
  resolve: { id: string; hint: AccountHint; expect: unknown }[];
  keys: [AccountHint, string | null][];
  names: [AccountHint, string][];
  joins: { accounts: AccountLike[]; expect: unknown; identities: unknown };
};

describe('one bank, one name (spec 0034 §2)', () => {
  for (const [text, want] of F.institutions)
    it(`${text} → ${want}`, () => expect(institutionOf(text)).toBe(want));
});

describe('which account a payment belongs to', () => {
  for (const c of F.resolve) it(c.id, () => expect(resolveAccount(c.hint, F.accounts)).toEqual(c.expect));

  it('never answers with an account the person does not have', () => {
    expect(resolveAccount({ institution: 'HDFC', last4: '1', kind: 'bank' }, [])).toEqual({ to: 'none' });
  });

  it('matches digits as banks print them', () => {
    expect(sameDigits('4417', '417')).toBe(true);
    expect(sameDigits('417', '4417')).toBe(true);
    expect(sameDigits('4417', '4418')).toBe(false);
    expect(sameDigits('17', '4417')).toBe(false);
  });

  it('groups waiting payments by bank and digits', () => {
    for (const [h, k] of F.keys) expect(hintKey(h)).toBe(k);
  });

  it('names an account added from a waiting payment', () => {
    for (const [h, n] of F.names) expect(nameFromHint(h)).toBe(n);
  });

  it('offers the bank’s accounts when nothing fits, else every account', () => {
    expect(choicesFor({ institution: 'SBI', last4: '7000', kind: 'bank' }, F.accounts)).toEqual([
      'sbi-sal',
      'sbi-home',
    ]);
    expect(choicesFor({ institution: 'Federal', last4: '1', kind: 'bank' }, F.accounts)).toHaveLength(8);
  });

  it('does not repeat an identity', () => {
    const one = withIdentity([], { t: 'digits', v: '7734', by: 'answer' });
    expect(withIdentity(one, { t: 'digits', v: '7734', by: 'learned' })).toHaveLength(1);
    expect(withIdentity(one, { t: 'app', v: 'gpay', by: 'answer' })).toHaveLength(2);
  });
});

describe('joining what capture split', () => {
  it('knows the accounts ORVYN made by itself', () => {
    const [mine, a1, a2, a3, a4] = F.joins.accounts;
    expect([mine, a1, a2, a3, a4].map((a) => looksAutomatic(a!))).toEqual([false, true, true, true, true]);
  });

  it('suggests joining them into the one the person made; a card is offered unticked', () => {
    expect(suggestJoins(F.joins.accounts)).toEqual(F.joins.expect);
  });

  it('keeps every number the joined accounts went by', () => {
    const [keep, ...others] = F.joins.accounts;
    expect(identitiesFromJoin(keep!, others.slice(0, 3))).toEqual(F.joins.identities);
  });

  it('suggests nothing when every account was made by the person', () => {
    expect(suggestJoins(F.accounts)).toEqual([]);
  });
});
