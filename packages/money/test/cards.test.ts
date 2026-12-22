import { describe, expect, it } from 'vitest';
import {
  arrivalFor,
  type CardTx,
  cashSuggestions,
  costKindOf,
  costOfDebt,
  duesPlan,
  lateCash,
  nextDay,
} from '../src/cards';

const tx = (
  id: string,
  amountMinor: number,
  direction: string,
  occurredAt: string,
  accountId: string,
  merchant = '',
) => ({ id, amountMinor, direction, occurredAt, accountId, merchant }) as CardTx;

describe('cash from a card (spec 0034 §5)', () => {
  const txs = [
    tx('c1', 3_000_000, 'debit', '2026-12-11T06:00:00.000Z', 'k1', 'Quickpay Rent'),
    // 2 % less, two days later: the money arriving
    tx('a1', 2_940_000, 'credit', '2026-12-13T06:00:00.000Z', 'b1', 'Quickpay'),
    // a plain shop payment on the card, and a salary: neither looks like it
    tx('c2', 120_000, 'debit', '2026-12-12T06:00:00.000Z', 'k1', 'Zephyr Mart'),
    tx('s1', 4_000_000, 'credit', '2026-12-12T06:00:00.000Z', 'b1', 'Acme'),
    // 0.2 % less is too little to be a cash charge, 8 % too much
    tx('c3', 1_000_000, 'debit', '2026-12-14T06:00:00.000Z', 'k1', 'Orbit'),
    tx('a3', 998_000, 'credit', '2026-12-14T07:00:00.000Z', 'b1', 'Orbit'),
    tx('c4', 1_000_000, 'debit', '2026-12-15T06:00:00.000Z', 'k1', 'Nimbus'),
    tx('a4', 920_000, 'credit', '2026-12-15T07:00:00.000Z', 'b1', 'Nimbus'),
  ];

  it('suggests a charge followed within 5 days by a credit 0.5 to 5 % smaller, and only that', () => {
    const s = cashSuggestions({ txs, cardIds: ['k1'], mineIds: ['b1'], groups: [] });
    expect(s).toEqual([
      {
        chargeId: 'c1',
        arrivalId: 'a1',
        chargeMinor: 3_000_000,
        expectedMinor: 2_940_000,
        costMinor: 60_000,
        payee: 'Quickpay Rent',
        reason: 'amount',
        auto: false,
      },
    ]);
  });

  it('a credit more than 5 days later is not the money arriving', () => {
    const late = [txs[0]!, { ...txs[1]!, occurredAt: '2026-12-17T06:00:00.000Z' }];
    expect(cashSuggestions({ txs: late, cardIds: ['k1'], mineIds: ['b1'], groups: [] })).toEqual([]);
  });

  it('a payee used this way before is suggested at once, with what it kept last time; "always" makes it', () => {
    const groups = [
      {
        id: 'g0',
        chargeIds: ['old'],
        arrivalIds: ['olda'],
        chargedAt: '2026-11-11T06:00:00.000Z',
        expectedMinor: 980_000,
        state: 'arrived',
        payee: 'Quickpay Rent',
      },
    ];
    const all = [
      tx('old', 1_000_000, 'debit', '2026-11-11T06:00:00.000Z', 'k1', 'Quickpay Rent'),
      tx('olda', 980_000, 'credit', '2026-11-12T06:00:00.000Z', 'b1', 'Quickpay'),
      tx('c9', 2_000_000, 'debit', '2026-12-20T06:00:00.000Z', 'k1', 'QUICKPAY rent'),
    ];
    const s = cashSuggestions({
      txs: all,
      cardIds: ['k1'],
      mineIds: ['b1'],
      groups,
      always: ['quickpay rent'],
    });
    expect(s).toEqual([
      {
        chargeId: 'c9',
        arrivalId: null,
        chargeMinor: 2_000_000,
        expectedMinor: 1_960_000,
        costMinor: 40_000,
        payee: 'QUICKPAY rent',
        reason: 'payee',
        auto: true,
      },
    ]);
  });

  it('finds the arrival of a group on its way, and says when it is late', () => {
    const g = {
      id: 'g1',
      chargeIds: ['c1'],
      arrivalIds: [],
      chargedAt: '2026-12-11T06:00:00.000Z',
      expectedMinor: 2_940_000,
      state: 'on_the_way',
      payee: 'Quickpay Rent',
    };
    expect(arrivalFor(g, txs, ['b1'])?.id).toBe('a1');
    expect(lateCash([g], '2026-12-13T06:00:00.000Z')).toEqual([]);
    expect(lateCash([g], '2026-12-14T07:00:00.000Z')).toEqual([g]);
  });
});

describe('cost of debt (spec 0034 §5)', () => {
  it('reads which card lines are a cost', () => {
    expect(costKindOf('Finance charges')).toBe('interest');
    expect(costKindOf('IGST on finance charges')).toBe('gst');
    expect(costKindOf('Late payment fee')).toBe('late');
    expect(costKindOf('Cash advance fee')).toBe('cash');
    expect(costKindOf('Annual fee')).toBe('fee');
    expect(costKindOf('Mobile recharge')).toBeNull();
    expect(costKindOf('Swiggy')).toBeNull();
  });

  it('by month, as a rate a year on what was on the cards, and against a loan', () => {
    const months = costOfDebt({
      items: [
        { day: '2026-12-11', amountMinor: 60_000, kind: 'cash' },
        { day: '2026-12-12', amountMinor: 150_000, kind: 'interest' },
        { day: '2026-12-12', amountMinor: 27_000, kind: 'gst' },
        { day: '2026-11-03', amountMinor: 50_000, kind: 'late' },
      ],
      onCardsByDay: { '2026-12-11': 3_000_000, '2026-12-12': 3_000_000, '2026-11-03': 0 },
      loanRateBp: 1200,
    });
    expect(months.map((m) => m.month)).toEqual(['2026-12', '2026-11']);
    expect(months[0]).toEqual({
      month: '2026-12',
      costMinor: 237_000,
      byKind: { cash: 60_000, interest: 150_000, gst: 27_000 },
      avgOnCardsMinor: 3_000_000,
      // 2,370 × 12 ÷ 30,000 = 94.8 % a year
      yearRateBp: 9480,
      // a loan at 12 % on ₹30,000 for a month: ₹300
      loanMinor: 30_000,
    });
    expect(months[1]).toMatchObject({
      costMinor: 50_000,
      avgOnCardsMinor: 0,
      yearRateBp: null,
      loanMinor: null,
    });
  });
});

describe('card dues, next 30 days (spec 0034 §4)', () => {
  it('finds the next pay-by date, short months included', () => {
    expect(nextDay('2026-12-23', 25)).toBe('2026-12-25');
    expect(nextDay('2026-12-23', 5)).toBe('2027-01-05');
    expect(nextDay('2027-02-10', 31)).toBe('2027-02-28');
  });

  it('what is left on each card, and the cheapest cover from free limits when money is short', () => {
    const p = duesPlan({
      today: '2026-12-23',
      myMoneyMinor: 1_000_000,
      cards: [
        {
          id: 'k1',
          name: 'Yarra',
          dueDay: 25,
          billedMinor: 2_000_000,
          usedMinor: 2_500_000,
          paidMinor: 500_000,
          freeMinor: 500_000,
          cashChargeBp: 250,
          borrowed: null,
        },
        {
          id: 'k2',
          name: 'Union',
          dueDay: 5,
          billedMinor: null,
          usedMinor: 300_000,
          paidMinor: 0,
          freeMinor: 4_000_000,
          cashChargeBp: 100,
          borrowed: null,
        },
        // more than 30 days away is not in the plan, nor a borrowed card
        {
          id: 'k3',
          name: 'Later',
          dueDay: null,
          billedMinor: 100,
          usedMinor: 0,
          paidMinor: 0,
          freeMinor: 0,
          cashChargeBp: null,
          borrowed: null,
        },
        {
          id: 'k4',
          name: "Asha's",
          dueDay: 28,
          billedMinor: 900_000,
          usedMinor: 0,
          paidMinor: 0,
          freeMinor: 9_000_000,
          cashChargeBp: 0,
          borrowed: 'Asha',
        },
      ],
    });
    expect(p.dues).toEqual([
      {
        id: 'k1',
        name: 'Yarra',
        dueOn: '2026-12-25',
        billedMinor: 2_000_000,
        paidMinor: 500_000,
        leftMinor: 1_500_000,
        guessed: false,
      },
      {
        id: 'k2',
        name: 'Union',
        dueOn: '2027-01-05',
        billedMinor: null,
        paidMinor: 0,
        leftMinor: 300_000,
        guessed: true,
      },
    ]);
    expect(p.totalMinor).toBe(1_800_000);
    expect(p.shortMinor).toBe(800_000);
    // Union first (1 %), enough that after its charge ₹8,000 is left
    expect(p.plan).toEqual([{ cardId: 'k2', name: 'Union', amountMinor: 808_081, costMinor: 8_081 }]);
    expect(p.uncoveredMinor).toBe(0);
  });

  it('nothing short, nothing planned', () => {
    const p = duesPlan({
      today: '2026-12-23',
      myMoneyMinor: 9_000_000,
      cards: [
        {
          id: 'k1',
          name: 'Yarra',
          dueDay: 25,
          billedMinor: 2_000_000,
          usedMinor: 0,
          paidMinor: 0,
          freeMinor: 1,
          cashChargeBp: 250,
          borrowed: null,
        },
      ],
    });
    expect(p.shortMinor).toBe(0);
    expect(p.plan).toEqual([]);
  });
});
