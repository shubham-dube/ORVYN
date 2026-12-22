import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type DayFigures, type DayTx, dayFigures, unusual, whyChanged } from '../src/days';
import type { StandingInput } from '../src/standing';

const F = JSON.parse(readFileSync(join(__dirname, '../fixtures/days.json'), 'utf8')) as {
  offsetMinutes: number;
  input: Omit<StandingInput, 'asOf'> & { txs: (DayTx & { id: string })[] };
  days: { day: string; asOf: string; expect: Record<string, number>; unusual: string[] }[];
  why: { from: string; to: string; expect: Record<string, number> }[];
};
const dayOf = (iso: string) =>
  new Date(Date.parse(iso) + F.offsetMinutes * 60_000).toISOString().slice(0, 10);
const figures = new Map<string, DayFigures>(
  F.days.map((d) => [d.day, dayFigures({ ...F.input, asOf: d.asOf }, d.day, dayOf)]),
);

describe('every day, kept (spec 0034 §8)', () => {
  for (const d of F.days)
    it(`the figures of ${d.day}`, () => {
      const f = figures.get(d.day)!;
      for (const [k, v] of Object.entries(d.expect)) expect(f[k as keyof DayFigures], k).toEqual(v);
      expect(f.accounts.find((a) => a.id === 'b1')!.source).toBeTruthy();
      const got = unusual(f, F.input.txs, dayOf).map((u) => (u.txId ? `${u.kind}:${u.txId}` : u.kind));
      expect(got).toEqual(d.unusual);
    });

  for (const w of F.why)
    it(`why In hand changed from ${w.from} to ${w.to}`, () => {
      const between = F.days.filter((d) => d.day > w.from && d.day <= w.to).map((d) => figures.get(d.day)!);
      const y = whyChanged(figures.get(w.from)!, figures.get(w.to)!, between);
      for (const [k, v] of Object.entries(w.expect)) expect(y[k as keyof typeof y], k).toEqual(v);
      // the sum is always exact
      expect(
        y.cameInMinor - y.spentMinor - y.costMinor - y.lentMinor + y.stableChangeMinor + y.notExplainedMinor,
      ).toBe(y.changeMinor);
    });

  it('says what was unusual plainly', () => {
    const u = unusual(figures.get('2026-12-22')!, F.input.txs, dayOf);
    expect(u.map((x) => x.text)).toEqual([
      '₹1,000 less than the payments explain',
      '₹50 at Metro card twice within 10 minutes',
    ]);
  });
});

describe('cash from a card, day by day (spec 0034 §5)', () => {
  const C = (
    JSON.parse(readFileSync(join(__dirname, '../fixtures/days.json'), 'utf8')) as {
      cash: {
        input: Omit<StandingInput, 'asOf'> & { txs: (DayTx & { id: string })[] };
        days: { day: string; asOf: string; expect: Record<string, number> }[];
        why: { from: string; to: string; expect: Record<string, number> };
      };
    }
  ).cash;
  const got = new Map(C.days.map((d) => [d.day, dayFigures({ ...C.input, asOf: d.asOf }, d.day, dayOf)]));
  for (const d of C.days)
    it(`the figures of ${d.day}`, () => {
      const f = got.get(d.day)!;
      for (const [k, v] of Object.entries(d.expect)) expect(f[k as keyof DayFigures], k).toEqual(v);
    });
  it('only the cost moved In hand, to the paisa', () => {
    const between = C.days.filter((d) => d.day > C.why.from && d.day <= C.why.to).map((d) => got.get(d.day)!);
    const y = whyChanged(got.get(C.why.from)!, got.get(C.why.to)!, between);
    for (const [k, v] of Object.entries(C.why.expect)) expect(y[k as keyof typeof y], k).toEqual(v);
  });
});
