import { Injectable } from '@nestjs/common';
import type { IpoIssueView, IpoMonth, IpoWorthVerdict } from '@orvyn/contracts';
import { StandingService } from '../money/standing.service';
import { IpoService } from './ipo.service';
import { PoolService } from './pool.service';

const DAY = 86_400_000;
const add = (d: string, n: number) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
/** The most IPOs bidding at once, and when. */
function overlap(xs: IpoMonth['issues']): IpoMonth['overlap'] {
  let best: IpoMonth['overlap'] = null;
  for (const x of xs) {
    const on = xs.filter((y) => y.openDate <= x.openDate && (y.closeDate ?? y.openDate) >= x.openDate);
    if (on.length > 1 && on.length > (best?.count ?? 1))
      best = {
        count: on.length,
        from: x.openDate,
        to: on.map((y) => y.closeDate ?? y.openDate).sort()[0]!,
      };
  }
  return best;
}
/** Card cash costs about this a month when no card source says (spec 0035 §7) */
const DEFAULT_FEE = 2;

/**
 * Plan the month (spec 0035 §8): this month's IPOs on one timeline. Money goes out on the open day and comes back on
 * the refund day, except the part expected to be allotted, which stays until listing. ORVYN finds the peak, sets it
 * against what I have (Money's In hand, or what partners hold of mine without Money), and says how much card cash to
 * take, before which IPO, and what it costs, next to the month's expected profit.
 */
@Injectable()
export class MonthService {
  now: () => number = Date.now;

  constructor(
    private readonly ipo: IpoService,
    private readonly pool: PoolService,
    private readonly standing: StandingService,
  ) {}

  /** A calendar month (`2026-12`), or with none the next 30 days from today (IST). */
  async month(ownerId: string, month?: string, who: 'all' | 'ready' = 'all'): Promise<IpoMonth> {
    const today = new Date(this.now() + 330 * 60_000).toISOString().slice(0, 10);
    const first = month ? `${month}-01` : today;
    const last = month ? add(add(first, 32).slice(0, 8) + '01', -1) : add(today, 29);
    const views = [
      ...(await this.ipo.list(ownerId, 'current', 'all')).issues,
      ...(await this.ipo.list(ownerId, 'closed', 'all')).issues,
    ].filter(
      (i) =>
        i.openDate &&
        i.openDate <= last &&
        // money still out counts too in the next 30 days
        (month
          ? i.openDate >= first
          : (i.refundDate ?? i.allotmentDate ?? i.closeDate ?? i.openDate) >= first),
    );
    const rounds = await this.pool.rounds(ownerId);
    const roundOf = new Map(rounds.map((r) => [r.issue.id, r]));

    const issues: IpoMonth['issues'] = [];
    const flows: { name: string; from: string; back: string; listing: string; need: number; kept: number }[] =
      [];
    for (const v of views.sort((a, b) => a.openDate!.localeCompare(b.openDate!))) {
      const plan = this.plan(v, roundOf.get(v.id), who);
      if (!plan) continue;
      const refund =
        v.refundDate ?? (v.allotmentDate ? add(v.allotmentDate, 1) : add(v.closeDate ?? v.openDate!, 4));
      const listing = v.listingDate ?? add(refund, 1);
      issues.push({
        id: v.id,
        name: v.name,
        logo: v.logo,
        openDate: v.openDate!,
        closeDate: v.closeDate,
        refundDate: refund,
        listingDate: listing,
        gainPct: v.worth?.gainPct ?? v.estimate?.gainPct ?? null,
        ...plan,
      });
      if (plan.needMinor > 0) {
        const chance = v.odds.find((o) => o.category === 'retail')?.chance ?? 0;
        flows.push({
          name: v.name,
          from: v.openDate!,
          back: refund,
          listing,
          need: plan.needMinor,
          kept: Math.round(plan.needMinor * Math.min(1, chance)),
        });
      }
    }

    const end = month ? flows.reduce((m, f) => (f.listing > m ? f.listing : m), last) : last;
    const days: IpoMonth['days'] = [];
    for (let d = first; d <= end; d = add(d, 1)) {
      const out = flows.reduce(
        (t, f) => t + (d >= f.from && d < f.back ? f.need : d >= f.back && d < f.listing ? f.kept : 0),
        0,
      );
      days.push({ day: d, outMinor: out });
    }
    const peak = days.reduce((m, x) => (x.outMinor > m.outMinor ? x : m), { day: '', outMinor: 0 });
    let peakTo = peak.day;
    if (peak.day)
      for (const x of days) if (x.day === add(peakTo, 1) && x.outMinor === peak.outMinor) peakTo = x.day;

    const standing = await this.standing.of(ownerId).catch(() => null);
    const held = (await this.pool.balances(ownerId)).partners.reduce((t, p) => t + Math.max(0, p.cash), 0);
    // what people hold is there whatever my cards owe; my own free money comes on top
    const have = Math.max(held, standing ? standing.inHandMinor : 0);
    const sources = await this.pool.sources(ownerId);
    const card = sources.filter((s) => s.active && s.kind === 'card').sort((a, b) => a.feePct - b.feePct)[0];
    const feePct = card?.feePct || DEFAULT_FEE;
    const cardCash = Math.max(0, peak.outMinor - have);
    // the first day the money out goes past what I have: take the cash before that IPO opens
    const by = cardCash > 0 ? (days.find((x) => x.outMinor > have)?.day ?? null) : null;
    const backBy = by ? (days.find((x) => x.day > by && x.outMinor <= have)?.day ?? null) : null;
    const worthIt = issues.filter((i) => i.verdict !== 'skip');
    return {
      month: month ?? today.slice(0, 7),
      from: first,
      to: end,
      accounts: Math.max(0, ...issues.map((i) => i.accounts)),
      issues,
      days,
      peakMinor: peak.outMinor,
      peakDay: peak.day || null,
      peakTo: peakTo || null,
      peopleHoldMinor: held,
      ownMinor: have - held,
      haveMinor: have,
      cardName: card?.name ?? null,
      cardCashMinor: cardCash,
      cardCashBy: by,
      cardBackBy: backBy,
      cardBackFrom:
        by && backBy ? flows.filter((f) => f.back > by && f.back <= backBy).map((f) => f.name) : [],
      cardCostMinor: Math.round((cardCash * feePct) / 100),
      feePct,
      profitMinor: worthIt.reduce((t, i) => t + i.profitMinor, 0),
      worthIt: worthIt.length,
      overlap: overlap(worthIt),
    };
  }

  /** What I'd put in: my round's applications when there is one, else what Worth it says. */
  private plan(
    v: IpoIssueView,
    round: { accounts: number; committedMinor: number; applied: number } | undefined,
    who: 'all' | 'ready',
  ): Pick<
    IpoMonth['issues'][number],
    'verdict' | 'accounts' | 'needMinor' | 'profitMinor' | 'from' | 'applied'
  > | null {
    const w = v.worth;
    const me = v.decision === 'applied' || v.decision === 'allotted' || v.decision === 'applying';
    const mine = (v.odds.find((o) => o.category === 'retail')?.minAmount ?? 0) * 100;
    if (round?.accounts)
      return {
        verdict: w?.verdict ?? 'all',
        accounts: round.accounts + (me ? 1 : 0),
        needMinor: round.committedMinor + (me ? mine : 0),
        applied: round.applied > 0 || v.decision === 'applied',
        profitMinor: (w ? (w.verdict === 'ready' ? w.ready.profit : w.all.profit) : 0) * 100,
        from: 'round',
      };
    if (!w) return null;
    const minAmount = v.odds.find((o) => o.category === 'retail')?.minAmount ?? 0;
    const verdict: IpoWorthVerdict = who === 'ready' && w.verdict === 'all' ? 'ready' : w.verdict;
    const side = verdict === 'ready' ? w.ready : w.all;
    const accounts = verdict === 'skip' ? 0 : side.accounts;
    return {
      verdict,
      accounts,
      needMinor: accounts * minAmount * 100,
      // a skipped one says what it would have lost; it isn't in the month's profit
      profitMinor: (verdict === 'skip' ? Math.min(0, w.all.profit) : side.profit) * 100,
      applied: me,
      from: 'worth',
    };
  }
}
