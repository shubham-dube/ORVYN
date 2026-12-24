import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readBalance, type StablePartIn, standing, type StandingInput, stableOn } from '../src/standing';

type Want = Record<string, unknown> & {
  accounts?: Record<string, Record<string, unknown>>;
  pools?: Record<string, Record<string, unknown>>;
};
const F = JSON.parse(readFileSync(join(__dirname, '../fixtures/standing.json'), 'utf8')) as {
  cases: { name: string; input: StandingInput; expect: Want }[];
  stableOn: { day: string; expect: number }[];
  balances: [string, unknown][];
};

describe('where my money stands (spec 0034 §1)', () => {
  for (const c of F.cases)
    it(c.name, () => {
      const s = standing(c.input);
      const { accounts, pools, ...top } = c.expect;
      for (const [k, v] of Object.entries(top)) expect(s[k as keyof typeof s], k).toEqual(v);
      for (const [id, want] of Object.entries(accounts ?? {})) {
        const a = s.accounts.find((x) => x.id === id)!;
        expect(a, id).toBeTruthy();
        for (const [k, v] of Object.entries(want))
          expect(k === 'source' ? (a.known?.source ?? null) : a[k as keyof typeof a], `${id}.${k}`).toEqual(
            v,
          );
      }
      for (const [id, want] of Object.entries(pools ?? {})) {
        const p = s.pools.find((x) => x.id === id)!;
        for (const [k, v] of Object.entries(want))
          expect(k === 'source' ? (p.known?.source ?? null) : p[k as keyof typeof p], `${id}.${k}`).toEqual(
            v,
          );
      }
    });

  it('the sum always adds up: In hand = My money + With people + Stable debt − On cards − I hold for others', () => {
    for (const c of F.cases) {
      const s = standing(c.input);
      expect(s.inHandMinor).toBe(
        s.myMoneyMinor + s.withPeopleMinor + s.stableDebtMinor - s.onCardsMinor - s.holdForOthersMinor,
      );
      expect(s.allClearedMinor).toBe(s.myMoneyMinor - s.onCardsMinor);
      expect(s.afterExpectedMinor).toBe(s.inHandMinor + s.expectedMinor + s.withPeopleMaybeMinor);
    }
  });

  it('paying a card bill from the bank never moves In hand', () => {
    const base = F.cases[0]!.input;
    const before = standing(base).inHandMinor;
    const paid = standing({
      ...base,
      txs: [
        ...base.txs,
        {
          amountMinor: 777700,
          direction: 'debit',
          occurredAt: '2026-12-20T11:45:00.000Z',
          accountId: 'b1',
          toAccountId: 'k3',
        },
      ],
    });
    expect(paid.inHandMinor).toBe(before);
    expect(paid.myMoneyMinor).toBe(standing(base).myMoneyMinor - 777700);
  });
});

describe('stable debt on a day (spec 0034 §6)', () => {
  const parts = (F.cases[0]!.input.stable ?? []) as StablePartIn[];
  for (const d of F.stableOn)
    it(d.day, () => expect(stableOn(parts, d.day).reduce((s, p) => s + p.amountMinor, 0)).toBe(d.expect));
});

describe('the figure a bank message prints (spec 0034 §3)', () => {
  for (const [text, want] of F.balances) it(text.slice(0, 60), () => expect(readBalance(text)).toEqual(want));
});
