import type { IpoWorth, IpoWorthSide, IpoWorthStep, ShareRule } from '@orvyn/contracts';
import { shareOf } from './odds';

/** Brokerage, STT and charges on selling, about 0.2 % of the sale (spec 0035 §8). */
export const SALE_COST = 0.002;

export interface Side {
  accounts: number;
  /** ₹ the card cash for the money still to send would cost */
  cardCost: number;
  /** each partner's share rule */
  rules: ShareRule[];
  /** what each account's card cash would cost, in the order they'd be used */
  costs?: number[];
}

function side(s: Side, p: number, perLot: number, saleValue: number): IpoWorthSide {
  const allotments = s.accounts * p;
  const gain = allotments * perLot;
  const shares = s.rules.reduce((t, r) => t + p * shareOf(r, perLot), 0);
  const sale = allotments * saleValue * SALE_COST;
  const costs = s.cardCost + shares + sale;
  return {
    accounts: s.accounts,
    expectedAllotments: Math.round(allotments * 100) / 100,
    gain: Math.round(gain),
    costs: Math.round(costs),
    profit: Math.round(gain - costs),
  };
}

/** What 1, 2, 3… accounts bring, in the order they'd be used. */
export function steps(s: Side, p: number, perLot: number, saleValue: number): IpoWorthStep[] {
  let cost = 0;
  let share = 0;
  return Array.from({ length: s.accounts }, (_, i) => {
    cost += s.costs?.[i] ?? 0;
    const rule = s.rules[i];
    share += rule ? p * shareOf(rule, perLot) : 0;
    const n = i + 1;
    const gain = n * p * perLot - n * p * saleValue * SALE_COST;
    return {
      n,
      allotments: Math.round(n * p * 100) / 100,
      atLeastOne: 1 - (1 - p) ** n,
      gain: Math.round(gain),
      cardCost: Math.round(cost),
      shares: Math.round(share),
      net: Math.round(gain) - Math.round(cost) - Math.round(share),
    };
  });
}

/**
 * Is it worth it (spec 0035 §8)? Expected allotments × the minimum application's gain at the estimated listing, less
 * card cash, partners' shares and sale costs; for all ready-or-ask accounts and for Ready only.
 */
export function worth(o: {
  chance: number | null;
  minShares: number;
  price: number;
  gainPct: number | null;
  all: Side;
  ready: Side;
  retail?: number | null;
}): IpoWorth | null {
  if (o.chance === null || o.gainPct === null || !o.all.accounts) return null;
  const perLot = (o.minShares * o.price * o.gainPct) / 100;
  const saleValue = o.minShares * o.price * (1 + o.gainPct / 100);
  const all = side(o.all, o.chance, perLot, saleValue);
  const ready = side(o.ready, o.chance, perLot, saleValue);
  const common = {
    all,
    ready,
    gainPct: Math.round(o.gainPct * 10) / 10,
    retail: o.retail ?? null,
    steps: steps(o.all, o.chance, perLot, saleValue),
  };
  const rs = (n: number) => `₹${Math.abs(n).toLocaleString('en-IN')}`;
  if (o.gainPct <= 0 || (all.profit <= 0 && ready.profit <= 0))
    return {
      verdict: 'skip',
      ...common,
      why:
        o.gainPct <= 0
          ? 'The estimate says it may list flat or lower.'
          : `Expected ${rs(all.gain)} doesn’t cover ${rs(all.costs)} of costs.`,
    };
  if (ready.accounts && ready.profit > all.profit)
    return {
      verdict: 'ready',
      ...common,
      why: `Sending money to everyone costs more than it brings: Ready only keeps ${rs(ready.profit)}.`,
    };
  return {
    verdict: 'all',
    ...common,
    why: `About ${all.expectedAllotments.toFixed(1)} allotments, ${rs(all.profit)} expected after costs.`,
  };
}
