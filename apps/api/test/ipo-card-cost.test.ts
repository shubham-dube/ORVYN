import { describe, expect, it } from 'vitest';
import { idleCash, shareOut, splitCardCost } from '../src/modules/ipo/card-cost';

const at = (d: string) => `${d}T06:00:00Z`;

describe('cash from a card for IPOs: its cost over the rounds (spec 0035 §7)', () => {
  it('splits whole paise that add up exactly', () => {
    const parts = shareOut(
      100,
      new Map([
        ['a', 1],
        ['b', 1],
        ['c', 1],
      ]),
    );
    expect([...parts.values()].reduce((s, v) => s + v, 0)).toBe(100);
    expect([...parts.values()].sort()).toEqual([33, 33, 34]);
  });

  it('by what was sent to each round while the cash was out; later sends do not count', () => {
    const r = splitCardCost(
      [{ id: 'g', chargedAt: at('2027-01-02'), cashMinor: 2_940_000, costMinor: 60_000 }],
      [
        { roundId: 'r1', at: at('2027-01-03'), amountMinor: 1_000_000 },
        { roundId: 'r2', at: at('2027-01-04'), amountMinor: 500_000 },
        { roundId: 'r3', at: at('2027-03-01'), amountMinor: 900_000 },
      ],
      [],
    );
    expect(Object.fromEntries(r.byRound)).toEqual({ r1: 40_000, r2: 20_000 });
    expect(r.unsplitMinor).toBe(0);
  });

  it('with nothing sent, by what the rounds open then asked for; with no round, it waits', () => {
    const cash = [{ id: 'g', chargedAt: at('2027-01-02'), cashMinor: 1_000, costMinor: 300 }];
    const rounds = [
      { id: 'in', openDate: '2027-01-10', closeDate: '2027-01-12', amountMinor: 200 },
      { id: 'also', openDate: '2027-01-05', closeDate: '2027-01-07', amountMinor: 100 },
      { id: 'before', openDate: '2026-12-01', closeDate: '2026-12-03', amountMinor: 500 },
    ];
    expect(Object.fromEntries(splitCardCost(cash, [], rounds).byRound)).toEqual({ in: 200, also: 100 });
    expect(splitCardCost(cash, [], []).unsplitMinor).toBe(300);
  });

  it('idle: arrived, 3 days on, at least ₹1,000 not sent', () => {
    const g = {
      id: 'g',
      chargedAt: at('2027-01-01'),
      cashMinor: 3_000_000,
      costMinor: 60_000,
      state: 'arrived',
    };
    expect(idleCash(g, 0, at('2027-01-03'))).toBeNull();
    expect(idleCash(g, 0, at('2027-01-05'))).toEqual({ idleMinor: 3_000_000, saveMinor: 60_000 });
    expect(idleCash(g, 2_950_000, at('2027-01-05'))).toBeNull();
    expect(idleCash({ ...g, state: 'on_the_way' }, 0, at('2027-01-05'))).toBeNull();
  });
});
