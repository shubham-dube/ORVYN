import { describe, expect, it } from 'vitest';
import {
  type BillIn,
  type BrainTx,
  moneyInsights,
  noSpendStreak,
  refundCandidates,
  upcoming,
} from '../src/brain';
import { budgetProgress, summarise } from '../src/insights';

const TZ = 'Asia/Kolkata';
let n = 0;
const tx = (merchant: string, rupees: number, when: string, f: Partial<BrainTx> = {}): BrainTx => ({
  id: `t${++n}`,
  amountMinor: rupees * 100,
  direction: 'debit',
  occurredAt: new Date(`${when}+05:30`).toISOString(),
  merchant,
  categoryId: null,
  transfer: false,
  accountId: null,
  ...f,
});
const SHOP = 'cat-shop';
const RENT = 'cat-rent';

describe('refunds (spec 0027 §D)', () => {
  const shoes = tx('Myntra', 2499, '2026-12-02T12:00:00', { categoryId: SHOP });
  const shirt = tx('Myntra', 999, '2026-12-05T12:00:00', { categoryId: SHOP });
  const old = tx('Myntra', 3000, '2026-09-01T12:00:00', { categoryId: SHOP });
  const flipkart = tx('Flipkart Internet', 1200, '2026-12-08T12:00:00', { categoryId: SHOP });

  it('finds the earlier payment: same amount first, then the latest, within 60 days', () => {
    const back = { id: 'r1', amountMinor: 999_00, occurredAt: '2026-12-10T06:00:00Z', merchant: 'Myntra' };
    expect(refundCandidates(back, [shoes, shirt, old])?.id).toBe(shirt.id);
    const part = { ...back, amountMinor: 500_00 };
    expect(refundCandidates(part, [shoes, shirt, old])?.id).toBe(shirt.id); // latest that covers it
    const big = { ...back, amountMinor: 2_000_00 };
    expect(refundCandidates(big, [shoes, shirt, old])?.id).toBe(shoes.id);
    const huge = { ...back, amountMinor: 2_800_00 };
    expect(refundCandidates(huge, [shoes, shirt, old])).toBeNull(); // the September one is too old
  });
  it('a payment already refunded in full is not offered again', () => {
    const first = tx('Myntra', 999, '2026-12-06T12:00:00', { direction: 'credit', refundOf: shirt.id });
    const back = { id: 'r2', amountMinor: 999_00, occurredAt: '2026-12-10T06:00:00Z', merchant: 'Myntra' };
    expect(refundCandidates(back, [shoes, shirt, first])?.id).toBe(shoes.id);
  });
  it('a credit that reads as a refund may name the merchant loosely', () => {
    const back = { id: 'r3', amountMinor: 1200_00, occurredAt: '2026-12-12T06:00:00Z', merchant: 'Flipkart' };
    expect(refundCandidates(back, [flipkart])).toBeNull(); // not the same merchant key
    expect(refundCandidates({ ...back, refund: true }, [flipkart])?.id).toBe(flipkart.id); // a refund: loosely alike
    expect(refundCandidates({ ...back, merchant: 'Amazon', refund: true }, [flipkart])).toBeNull();
  });

  it('a linked refund lowers the category and the month, not adds income', () => {
    const r = tx('Myntra', 999, '2026-12-10T12:00:00', { direction: 'credit', refundOf: shirt.id });
    const salary = tx('Acme', 50_000, '2026-12-01T10:00:00', { direction: 'credit' });
    const s = summarise([shoes, shirt, r, salary], '2026-12', TZ);
    expect(s.spentMinor).toBe(2499_00);
    expect(s.earnedMinor).toBe(50_000_00);
    expect(s.byCategory).toEqual([{ categoryId: SHOP, spentMinor: 2499_00, count: 2 }]);
    expect(
      budgetProgress([{ id: 'b', categoryId: SHOP, amountMinor: 5000_00, from: '2026-01' }], s)[0],
    ).toMatchObject({ usedMinor: 2499_00 });
  });
  it('a refund never takes a category below zero', () => {
    const r = tx('Myntra', 3000, '2026-12-10T12:00:00', { direction: 'credit', refundOf: old.id });
    const s = summarise([old, shirt, r], '2026-12', TZ);
    expect(s.spentMinor).toBe(0);
    expect(s.byCategory[0]).toMatchObject({ categoryId: SHOP, spentMinor: 0 });
  });

  it('proposes unlinked refunds as insight cards', () => {
    const back = tx('Myntra', 999, '2026-12-10T12:00:00', { direction: 'credit', reviewed: false });
    const reversal = tx('', 300, '2026-12-11T12:00:00', {
      direction: 'credit',
      reviewed: false,
      refund: true,
    });
    const linked = tx('Myntra', 100, '2026-12-11T12:00:00', { direction: 'credit', refundOf: shoes.id });
    const r = moneyInsights({
      txs: [shoes, shirt, back, reversal, linked],
      month: '2026-12',
      timeZone: TZ,
      now: new Date('2026-12-12T12:00:00+05:30'),
      budgetMinor: null,
      upcoming: [],
      tracked: [],
    });
    const cards = r.cards.filter((c) => c.kind === 'refund');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({
      title: '₹300 back from a merchant',
      action: { kind: 'link-refund', txId: reversal.id, refundOf: null },
    });
    expect(cards[1]).toMatchObject({
      title: 'Refund from Myntra for ₹999 (5 Dec)?',
      action: { kind: 'link-refund', txId: back.id, refundOf: shirt.id },
    });
    // the linked ₹100 is off spending, and so is the ₹300 filed under Refunds (spec 0034 §9): never income
    expect(r.pace.spentMinor).toBe(2499_00 + 999_00 - 100_00 - 300_00);
  });
});

describe('no-spend streak (spec 0027 §D)', () => {
  const txs = [
    tx('Swiggy', 300, '2026-12-10T20:00:00'),
    tx('Landlord', 25_000, '2026-12-12T09:00:00', { categoryId: RENT }),
    tx('Uber', 200, '2026-12-08T09:00:00'),
  ];
  const now = new Date('2026-12-14T18:00:00+05:30');
  it('counts quiet days up to today; bills and rent do not break it', () => {
    expect(noSpendStreak(txs, now, TZ, [RENT])).toBe(4); // 11, 12, 13, 14
    expect(noSpendStreak(txs, now, TZ)).toBe(2); // the rent on the 12th counts here
    expect(noSpendStreak([], now, TZ)).toBe(0);
    expect(noSpendStreak([...txs, tx('Chai', 20, '2026-12-14T08:00:00')], now, TZ, [RENT])).toBe(0);
  });
  it('becomes a card from 3 days', () => {
    const r = moneyInsights({
      txs,
      month: '2026-12',
      timeZone: TZ,
      now,
      budgetMinor: null,
      upcoming: [],
      tracked: [],
      quietCategoryIds: [RENT],
    });
    expect(r.cards.find((c) => c.kind === 'streak')).toMatchObject({ title: '4 days without spending' });
  });
});

describe('upcoming: bills, repeating payments and subscriptions (spec 0027 §C)', () => {
  const bills: BillIn[] = [
    { id: 'b1', title: 'HDFC card bill', amountMinor: 18_450_00, dueDate: '2026-12-25', status: 'due' },
    { id: 'b2', title: 'Electricity', amountMinor: 1_050_00, dueDate: '2026-12-16', status: 'due' },
    { id: 'b3', title: 'ICICI card bill', amountMinor: 9_210_00, dueDate: '2026-12-20', status: 'paid' },
    { id: 'b4', title: 'Far away', amountMinor: 100_00, dueDate: '2027-02-01', status: 'due' },
  ];
  const netflix = [
    tx('Netflix', 649, '2026-09-28T09:00:00'),
    tx('Netflix', 649, '2026-10-28T09:00:00'),
    tx('Netflix', 649, '2026-11-28T09:00:00'),
  ];
  it('merges and orders them, marks overdue bills, skips paid and far ones', () => {
    const list = upcoming({
      today: '2026-12-18',
      bills,
      repeating: [
        { id: 'r1', title: 'Rent', amountMinor: 25_000_00, direction: 'debit', date: '2027-01-01' },
        { id: 'r2', title: 'Salary', amountMinor: 85_000_00, direction: 'credit', date: '2026-12-31' },
      ],
      txs: netflix,
      timeZone: TZ,
    });
    expect(list).toEqual([
      {
        date: '2026-12-16',
        title: 'Electricity',
        amountMinor: 1_050_00,
        kind: 'bill',
        id: 'b2',
        overdue: true,
      },
      {
        date: '2026-12-25',
        title: 'HDFC card bill',
        amountMinor: 18_450_00,
        kind: 'bill',
        id: 'b1',
        overdue: false,
      },
      { date: '2026-12-28', title: 'Netflix', amountMinor: 649_00, kind: 'subscription', overdue: false },
      {
        date: '2027-01-01',
        title: 'Rent',
        amountMinor: 25_000_00,
        kind: 'repeating',
        id: 'r1',
        overdue: false,
      },
    ]);
  });
  it('a tracked subscription shows once, as the repeating payment', () => {
    const list = upcoming({
      today: '2026-12-18',
      repeating: [
        { id: 'r3', title: 'Netflix', amountMinor: 649_00, direction: 'debit', date: '2026-12-28' },
      ],
      txs: netflix,
      timeZone: TZ,
    });
    expect(list.map((u) => u.kind)).toEqual(['repeating']);
  });
  it('comes with the month insights', () => {
    const r = moneyInsights({
      txs: netflix,
      month: '2026-12',
      timeZone: TZ,
      now: new Date('2026-12-18T12:00:00+05:30'),
      budgetMinor: null,
      upcoming: [],
      tracked: [],
      bills,
    });
    expect(r.upcoming.map((u) => u.title)).toEqual(['Electricity', 'HDFC card bill', 'Netflix']);
    // no 'due this week' card any more (spec 0034 §10)
    expect(r.cards.find((c) => c.kind === 'upcoming')).toBeUndefined();
  });
});
