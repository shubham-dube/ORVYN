import type { IpoWorth, IpoWorthSide, ShareRule } from '@orvyn/contracts';
import { shareOf } from './odds';

/** Brokerage, STT and charges on selling, about 0.2 % of the sale (spec 0035 §8). */
export const SALE_COST = 0.002;

export interface Side {
  accounts: number;
  /** ₹ the card cash for the money still to send would cost */
  cardCost: number;
  /** each partner's share rule */
  rules: ShareRule[];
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
}): IpoWorth | null {
  if (o.chance === null || o.gainPct === null || !o.all.accounts) return null;
  const perLot = (o.minShares * o.price * o.gainPct) / 100;
  const saleValue = o.minShares * o.price * (1 + o.gainPct / 100);
  const all = side(o.all, o.chance, perLot, saleValue);
  const ready = side(o.ready, o.chance, perLot, saleValue);
  const rs = (n: number) => `₹${Math.abs(n).toLocaleString('en-IN')}`;
  if (o.gainPct <= 0 || (all.profit <= 0 && ready.profit <= 0))
    return {
      verdict: 'skip',
      all,
      ready,
      why:
        o.gainPct <= 0
          ? 'The estimate says it may list flat or lower.'
          : `Expected ${rs(all.gain)} doesn’t cover ${rs(all.costs)} of costs.`,
    };
  if (ready.accounts && ready.profit > all.profit)
    return {
      verdict: 'ready',
      all,
      ready,
      why: `Sending money to everyone costs more than it brings: Ready only keeps ${rs(ready.profit)}.`,
    };
  return {
    verdict: 'all',
    all,
    ready,
    why: `About ${all.expectedAllotments.toFixed(1)} allotments, ${rs(all.profit)} expected after costs.`,
  };
}
