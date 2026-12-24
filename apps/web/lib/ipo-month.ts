import type { IpoMonth } from '@orvyn/contracts';

/** Helpers for the month plan (spec 0035 §8). */

export const thisMonth = () => new Date().toLocaleDateString('en-CA').slice(0, 7);

export function shiftMonth(m: string, by: number): string {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y!, mo! - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

export const monthName = (m: string) =>
  new Date(`${m}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

/** The days that matter: every day money changes, each as a share of the peak (0–1). */
export function outBars(m: IpoMonth): { day: string; outMinor: number; share: number; peak: boolean }[] {
  const max = Math.max(m.peakMinor, 1);
  return m.days
    .filter((d, i, all) => i === 0 || d.outMinor !== all[i - 1]!.outMinor)
    .map((d) => ({ ...d, share: d.outMinor / max, peak: d.day === m.peakDay }));
}

/** One line on whether the money is there. */
export function cashLine(m: IpoMonth, money: (minor: number) => string): string {
  if (!m.issues.length) return 'Nothing to apply for this month yet.';
  if (m.cardCashMinor <= 0)
    return `You have enough: ${money(m.peakMinor)} out at the peak, ${money(m.haveMinor)} at hand.`;
  return `${money(m.cardCashMinor)} short at the peak${m.cardCashBy ? ` on ${m.cardCashBy}` : ''}: card cash at about ${m.feePct}% costs ${money(m.cardCostMinor)}.`;
}
