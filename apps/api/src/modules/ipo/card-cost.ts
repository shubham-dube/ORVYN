/**
 * Cash from a card for IPOs (spec 0035 §7). Its cost (charge + GST, i.e. charged − arrived) is a cost of the IPOs it
 * paid for: split over the rounds by the money sent to each while it was out (30 days from the charge). With nothing
 * sent, it is split by what the rounds open in that time asked for; with no round at all, it waits as "not split".
 * The cash itself stays card debt in Money, like any other.
 */
export interface IpoCash {
  id: string;
  chargedAt: string;
  cashMinor: number;
  costMinor: number;
}

export interface RoundSend {
  roundId: string;
  at: string;
  amountMinor: number;
}

export interface RoundSpan {
  id: string;
  openDate: string | null;
  closeDate: string | null;
  amountMinor: number;
}

export const OUT_DAYS = 30;
const DAY = 86_400_000;
/** India's date of an instant */
export const istDay = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10);

/** Split whole paise by weights, so the parts add up exactly (largest remainder). */
export function shareOut(total: number, weights: Map<string, number>): Map<string, number> {
  const sum = [...weights.values()].reduce((s, w) => s + w, 0);
  const out = new Map<string, number>();
  if (sum <= 0 || total <= 0) return out;
  const parts = [...weights].map(([k, w]) => ({ k, exact: (total * w) / sum }));
  let left = total;
  for (const p of parts) {
    const v = Math.floor(p.exact);
    out.set(p.k, v);
    left -= v;
  }
  parts.sort(
    (a, b) => b.exact - Math.floor(b.exact) - (a.exact - Math.floor(a.exact)) || a.k.localeCompare(b.k),
  );
  for (let i = 0; left > 0; i = (i + 1) % parts.length, left--)
    out.set(parts[i]!.k, out.get(parts[i]!.k)! + 1);
  return out;
}

export function splitCardCost(cash: IpoCash[], sends: RoundSend[], rounds: RoundSpan[]) {
  const byRound = new Map<string, number>();
  const perGroup = new Map<string, Map<string, number>>();
  let unsplit = 0;
  for (const g of cash) {
    if (g.costMinor <= 0) continue;
    const from = Date.parse(g.chargedAt);
    const to = from + OUT_DAYS * DAY;
    const w = new Map<string, number>();
    for (const s of sends) {
      const at = Date.parse(s.at);
      if (at >= from - DAY && at <= to && s.amountMinor > 0)
        w.set(s.roundId, (w.get(s.roundId) ?? 0) + s.amountMinor);
    }
    if (!w.size) {
      const a = istDay(g.chargedAt);
      const b = istDay(new Date(to).toISOString());
      for (const r of rounds)
        if (
          r.amountMinor > 0 &&
          (r.closeDate ?? r.openDate ?? '') >= a &&
          (r.openDate ?? r.closeDate ?? '9') <= b
        )
          w.set(r.id, r.amountMinor);
    }
    if (!w.size) {
      unsplit += g.costMinor;
      continue;
    }
    const parts = shareOut(g.costMinor, w);
    perGroup.set(g.id, parts);
    for (const [k, v] of parts) byRound.set(k, (byRound.get(k) ?? 0) + v);
  }
  return { byRound, perGroup, unsplitMinor: unsplit };
}

/** Cash taken for IPOs that is still in the bank 3 days on: what's idle, and about what a month of it costs. */
export const IDLE_DAYS = 3;
/** the interest cards charge on cash, about 2 % a month (spec 0035 §7's example) */
export const IDLE_RATE_BP = 200;

export function idleCash(g: IpoCash & { state: string }, usedMinor: number, nowIso: string) {
  if (g.state !== 'arrived') return null;
  if (Date.parse(nowIso) - Date.parse(g.chargedAt) < IDLE_DAYS * DAY) return null;
  const idle = g.cashMinor - usedMinor;
  if (idle < 100_000) return null; // under ₹1,000 isn't worth a ping
  return { idleMinor: idle, saveMinor: Math.round((idle * IDLE_RATE_BP) / 10_000) };
}
