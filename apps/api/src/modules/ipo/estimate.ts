import type { IpoEstimate, IpoGmpSource, IpoGmpSources, IpoSubscription } from '@orvyn/contracts';

/**
 * The estimated listing gain (spec 0035 §8, ADR-0028). No AI: a small linear model on what moves listings, fitted to
 * ORVYN's own past IPOs once it has enough of them, a stated prior before that.
 */

export interface Inputs {
  gmpPct: number | null;
  qib: number | null;
  retail: number | null;
  market5d: number | null;
}

export interface Past {
  inputs: Inputs;
  /** what it actually listed at, % over the issue price */
  actualPct: number;
}

/** Enough past IPOs to fit on. */
export const MIN_FIT = 12;
export const PRIOR_GMP = 0.9;
const MIN_HALF_RANGE = 3;
/** ±1.28 σ: about 80 % of outcomes */
const Z80 = 1.28;
const RIDGE = 0.5;

const feat = (x: Inputs): number[] => [
  1,
  x.gmpPct ?? 0,
  Math.log1p(Math.max(0, x.qib ?? 0)),
  Math.log1p(Math.max(0, x.retail ?? 0)),
  x.market5d ?? 0,
];

/** Solve (XᵀX + λI)β = Xᵀy by Gaussian elimination; the intercept isn't shrunk. */
export function ridge(X: number[][], y: number[], lambda = RIDGE): number[] {
  const k = X[0]!.length;
  const A = Array.from({ length: k }, (_, i) =>
    Array.from({ length: k + 1 }, (_, j) => {
      if (j === k) return X.reduce((s, row, r) => s + row[i]! * y[r]!, 0);
      return X.reduce((s, row) => s + row[i]! * row[j]!, 0) + (i === j && i > 0 ? lambda : 0);
    }),
  );
  for (let c = 0; c < k; c++) {
    let p = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r]![c]!) > Math.abs(A[p]![c]!)) p = r;
    [A[c], A[p]] = [A[p]!, A[c]!];
    const d = A[c]![c]!;
    if (Math.abs(d) < 1e-12) continue;
    for (let j = c; j <= k; j++) A[c]![j]! /= d;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = A[r]![c]!;
      for (let j = c; j <= k; j++) A[r]![j]! -= f * A[c]![j]!;
    }
  }
  return A.map((row) => row[k]!);
}

export interface Model {
  basis: 'fitted' | 'prior';
  n: number;
  beta: number[] | null;
  /** typical error of the model, % points */
  sigma: number;
}

export function fit(past: Past[]): Model {
  const usable = past.filter((p) => p.inputs.gmpPct !== null && Number.isFinite(p.actualPct));
  if (usable.length < MIN_FIT) {
    // the prior's error, measured on what there is (or a stated 8 points)
    const errs = usable.map((p) => p.actualPct - PRIOR_GMP * (p.inputs.gmpPct ?? 0));
    return { basis: 'prior', n: usable.length, beta: null, sigma: errs.length >= 3 ? rms(errs) : 8 };
  }
  const X = usable.map((p) => feat(p.inputs));
  const y = usable.map((p) => p.actualPct);
  const beta = ridge(X, y);
  const resid = X.map((row, i) => y[i]! - dot(row, beta));
  return { basis: 'fitted', n: usable.length, beta, sigma: rms(resid) };
}

const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i]!, 0);
const rms = (xs: number[]) => Math.sqrt(xs.reduce((s, x) => s + x * x, 0) / Math.max(1, xs.length));
const r1 = (n: number) => Math.round(n * 10) / 10;

export function estimate(
  m: Model,
  x: Inputs,
  price: number | null,
  accuracy: IpoEstimate['accuracy'],
  at: string,
): IpoEstimate | null {
  if (x.gmpPct === null) return null;
  const gain = m.beta ? dot(feat(x), m.beta) : PRIOR_GMP * x.gmpPct;
  const half = Math.max(MIN_HALF_RANGE, Z80 * m.sigma);
  return {
    gainPct: r1(gain),
    low: r1(gain - half),
    high: r1(gain + half),
    listingPrice: price ? Math.round(price * (1 + gain / 100) * 100) / 100 : null,
    basis: m.basis,
    n: m.n,
    accuracy,
    inputs: x,
    at,
  };
}

/** Frozen estimates against listing prices: the last 20, and their mean error in % points. */
export function accuracy(rows: { estimatePct: number; actualPct: number }[]): IpoEstimate['accuracy'] {
  const last = rows.slice(-20);
  if (last.length < 3) return null;
  const mean = last.reduce((s, r) => s + Math.abs(r.estimatePct - r.actualPct), 0) / last.length;
  return { n: last.length, within: Math.round(mean) };
}

export function inputsOf(
  gmp: number | null,
  price: number | null,
  s: IpoSubscription | null,
  market5d: number | null,
): Inputs {
  return {
    gmpPct: gmp !== null && price ? r1((gmp / price) * 100) : null,
    qib: s?.qib ?? null,
    retail: s?.retail ?? null,
    market5d: market5d === null ? null : r1(market5d),
  };
}

/** The median of the sources' GMPs; "disagree" when two are more than 5 points of the price apart. */
export function combineGmp(sources: IpoGmpSource[], price: number | null): IpoGmpSources {
  const v = sources.map((s) => s.gmp).sort((a, b) => a - b);
  const median = !v.length
    ? null
    : v.length % 2
      ? v[(v.length - 1) / 2]!
      : (v[v.length / 2 - 1]! + v[v.length / 2]!) / 2;
  const disagree = !!price && v.length > 1 && ((v.at(-1)! - v[0]!) / price) * 100 > 5;
  return { sources, median: median === null ? null : Math.round(median * 100) / 100, disagree };
}

/** The Nifty's change over its last 5 sessions, %, from daily closes oldest first. */
export function change5d(closes: number[]): number | null {
  const c = closes.filter((x) => Number.isFinite(x) && x > 0);
  if (c.length < 6) return null;
  return ((c.at(-1)! - c.at(-6)!) / c.at(-6)!) * 100;
}
