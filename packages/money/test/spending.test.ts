import { describe, expect, it } from 'vitest';
import { dailySpend, isSpending, spendChange, summarise, type Tx } from '../src';

// spec 0034 §9: one spending rule for both apps, refunds in the month they arrive, what changed in six months.
// Invented payees and amounts.
const TZ = 'Asia/Kolkata';
const FOOD = 'cat-food';
const SHOP = 'cat-shop';
let n = 0;
const tx = (merchant: string, rupees: number, at: string, more: Partial<Tx> = {}): Tx => ({
  id: `t${++n}`,
  amountMinor: rupees * 100,
  direction: 'debit',
  occurredAt: `${at}T12:00:00+05:30`,
  merchant,
  categoryId: FOOD,
  transfer: false,
  ...more,
});
const CARD = 'card-1';

describe('the one spending rule', () => {
  it('counted debits only: not a move, cash from a card, or a cost of debt on a card', () => {
    const cards = new Set([CARD]);
    expect(isSpending(tx('Leafy Cafe', 200, '2026-12-01'), cards)).toBe(true);
    expect(isSpending(tx('Leafy Cafe', 200, '2026-12-01', { counted: false }), cards)).toBe(false);
    expect(isSpending(tx('Own transfer', 200, '2026-12-01', { transfer: true }), cards)).toBe(false);
    expect(isSpending(tx('Quickpay Rent', 200, '2026-12-01', { groupId: 'g1' }), cards)).toBe(false);
    expect(isSpending(tx('Finance charges', 200, '2026-12-01', { accountId: CARD }), cards)).toBe(false);
    // the same words on a bank account are spending
    expect(isSpending(tx('Finance charges', 200, '2026-12-01', { accountId: 'bank-1' }), cards)).toBe(true);
    expect(isSpending(tx('Salary', 200, '2026-12-01', { direction: 'credit' }), cards)).toBe(false);
  });

  it('the daily chart follows it', () => {
    const d = dailySpend(
      [
        tx('Leafy Cafe', 200, '2026-12-02'),
        tx('Leafy Cafe', 300, '2026-12-02', { counted: false }),
        tx('Quickpay Rent', 900, '2026-12-03', { groupId: 'g1' }),
        tx('GST', 50, '2026-12-03', { accountId: CARD }),
      ],
      '2026-12',
      TZ,
      3,
      new Set([CARD]),
    );
    expect(d.map((x) => x.spentMinor)).toEqual([0, 200_00, 0]);
  });
});

describe('refunds in the month they arrive', () => {
  const shirt = tx('Quill Wear', 1500, '2026-11-20', { categoryId: SHOP });
  const socks = tx('Quill Wear', 400, '2026-12-05', { categoryId: SHOP });
  it('a linked refund still uncounted (not yet confirmed) lowers its category in the month it arrives', () => {
    const back = tx('Quill Wear', 300, '2026-12-08', {
      direction: 'credit',
      refundOf: shirt.id,
      counted: false,
      categoryId: null,
    });
    const s = summarise([shirt, socks, back], '2026-12', TZ);
    expect(s.spentMinor).toBe(100_00);
    expect(s.earnedMinor).toBe(0);
    expect(s.byCategory).toEqual([{ categoryId: SHOP, spentMinor: 100_00, count: 1 }]);
  });
  it('a refund filed under Refunds but not linked lowers the month, and is never income', () => {
    const back = tx('Quill Wear', 300, '2026-12-08', { direction: 'credit', refund: true, categoryId: 'cat-refunds' });
    const s = summarise([socks, back], '2026-12', TZ);
    expect(s.earnedMinor).toBe(0);
    expect(s.spentMinor).toBe(100_00);
  });
});

describe('what changed in how I spend', () => {
  it('six months in sentences: the months, the moves by category, the steady charges', () => {
    const txs: Tx[] = [];
    const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
    months.forEach((m, i) => {
      txs.push(tx('Leafy Cafe', i < 3 ? 4000 : 9000, `${m}-10`));
      txs.push(tx('Quill Wear', 2000, `${m}-12`, { categoryId: SHOP }));
      txs.push(tx('Streamly', 649, `${m}-03`, { categoryId: null }));
    });
    const r = spendChange({
      txs,
      month: '2026-12',
      timeZone: TZ,
      categories: [
        { id: FOOD, name: 'Food' },
        { id: SHOP, name: 'Shopping' },
      ],
    });
    expect(r.months.map((m) => m.month)).toEqual(months);
    expect(r.sentences[0]).toBe(
      'Over 6 months you spent ₹9,149 a month on average: the most in Oct (₹11,649), the least in Jul (₹6,649).',
    );
    expect(r.sentences[1]).toBe('Food went up from ₹4,000 to ₹9,000 a month (+125 %).');
    expect(r.sentences).toHaveLength(3); // Shopping didn't move
    expect(r.sentences[2]).toContain('Charges that come every month: ');
    expect(r.sentences[2]).toContain('Streamly ₹649');
  });
  it('says nothing with less than two months', () => {
    expect(
      spendChange({ txs: [tx('Leafy Cafe', 100, '2026-12-01')], month: '2026-12', timeZone: TZ, categories: [] })
        .sentences,
    ).toEqual([]);
  });
});
