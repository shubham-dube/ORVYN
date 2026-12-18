import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  matchesQuery,
  type MoneyQuery,
  type MoneyQueryContext,
  type MoneyQueryTx,
  parseMoneyQuery,
} from '../src/search';

const { context, cases } = JSON.parse(readFileSync(join(__dirname, '../fixtures/search.json'), 'utf8')) as {
  context: MoneyQueryContext;
  cases: { q: string; expect: MoneyQuery }[];
};

describe('search words (spec 0027 §D: every fixture)', () => {
  it('has at least 20 cases', () => expect(cases.length).toBeGreaterThanOrEqual(20));
  for (const c of cases) {
    it(c.q, () => {
      expect(parseMoneyQuery(c.q, context)).toEqual(c.expect);
    });
  }
});

describe('which payments a query finds', () => {
  const tx = (f: Partial<MoneyQueryTx> = {}): MoneyQueryTx => ({
    amountMinor: 124000,
    direction: 'debit',
    occurredAt: '2026-12-17T18:40:00Z', // 18 Dec, 00:10 in India
    merchant: 'Swiggy',
    rawMerchant: 'UPI-RAZ*SWIGGY',
    title: '',
    note: 'dinner with Riya',
    categoryId: 'c-food',
    accountId: 'a-hdfc-card',
    reviewed: false,
    source: 'sms',
    seenIn: ['sms', 'email'],
    ...f,
  });
  const q = (s: string) => parseMoneyQuery(s, context);
  it('text in the merchant, raw text and note', () => {
    expect(matchesQuery(tx(), q('swiggy riya'))).toBe(true);
    expect(matchesQuery(tx(), q('raz'))).toBe(true);
    expect(matchesQuery(tx(), q('zomato'))).toBe(false);
  });
  it('amounts, exact and rounded', () => {
    expect(matchesQuery(tx(), q('₹1,240'))).toBe(true);
    expect(matchesQuery(tx({ amountMinor: 123950 }), q('₹1,240'))).toBe(true);
    expect(matchesQuery(tx({ amountMinor: 123950 }), q('₹1,239.50'))).toBe(true);
    expect(matchesQuery(tx(), q('>2k'))).toBe(false);
    expect(matchesQuery(tx(), q('<2k'))).toBe(true);
  });
  it('category, account, state and source', () => {
    expect(matchesQuery(tx(), q('food hdfc card to check from mail'))).toBe(true);
    expect(matchesQuery(tx({ reviewed: true }), q('to check'))).toBe(false);
    expect(matchesQuery(tx({ seenIn: ['sms'] }), q('from mail'))).toBe(false);
    expect(matchesQuery(tx(), q('groceries'))).toBe(false);
    expect(matchesQuery(tx(), q('in'))).toBe(false);
  });
  it('dates in the person’s zone', () => {
    expect(matchesQuery(tx(), q('dec'))).toBe(true);
    expect(matchesQuery(tx(), q('today'))).toBe(true);
    expect(matchesQuery(tx(), q('today'), 'UTC')).toBe(false);
    expect(matchesQuery(tx(), q('last month'))).toBe(false);
  });
});
