import { Injectable } from '@nestjs/common';
import type { IpoIssueView, IpoMonth, IpoWorthVerdict } from '@orvyn/contracts';
import { StandingService } from '../money/standing.service';
import { IpoService } from './ipo.service';
import { PoolService } from './pool.service';

const DAY = 86_400_000;
const add = (d: string, n: number) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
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
  constructor(
    private readonly ipo: IpoService,
    private readonly pool: PoolService,
    private readonly standing: StandingService,
  ) {}

  async month(ownerId: string, month: string): Promise<IpoMonth> {
    const first = `${month}-01`;
    const last = add(add(first, 32).slice(0, 8) + '01', -1);
    const views = [
      ...(await this.ipo.list(ownerId, 'current', 'all')).issues,
      ...(await this.ipo.list(ownerId, 'closed', 'all')).issues,
    ].filter((i) => i.openDate && i.openDate >= first && i.openDate <= last);
    const rounds = await this.pool.rounds(ownerId);
    const roundOf = new Map(rounds.map((r) => [r.issue.id, r]));

    const issues: IpoMonth['issues'] = [];
    const flows: { from: string; back: string; listing: string; need: number; kept: number }[] = [];
    for (const v of views.sort((a, b) => a.openDate!.localeCompare(b.openDate!))) {
      const plan = this.plan(v, roundOf.get(v.id));
      if (!plan) continue;
      const refund =
        v.refundDate ?? (v.allotmentDate ? add(v.allotmentDate, 1) : add(v.closeDate ?? v.openDate!, 4));
      const listing = v.listingDate ?? add(refund, 1);
      issues.push({
        id: v.id,
        name: v.name,
        openDate: v.openDate!,
        refundDate: refund,
        listingDate: listing,
        ...plan,
      });
      if (plan.needMinor > 0) {
        const chance = v.odds.find((o) => o.category === 'retail')?.chance ?? 0;
        flows.push({
          from: v.openDate!,
          back: refund,
          listing,
          need: plan.needMinor,
          kept: Math.round(plan.needMinor * chance),
        });
      }
    }

    const end = flows.reduce((m, f) => (f.listing > m ? f.listing : m), last);
    const days: IpoMonth['days'] = [];
    for (let d = first; d <= end; d = add(d, 1)) {
      const out = flows.reduce(
        (t, f) => t + (d >= f.from && d < f.back ? f.need : d >= f.back && d < f.listing ? f.kept : 0),
        0,
      );
      days.push({ day: d, outMinor: out });
    }
    const peak = days.reduce((m, x) => (x.outMinor > m.outMinor ? x : m), { day: '', outMinor: 0 });

    const standing = await this.standing.of(ownerId).catch(() => null);
    const have = standing
      ? Math.max(0, standing.inHandMinor)
      : (await this.pool.balances(ownerId)).partners.reduce((t, p) => t + Math.max(0, p.available), 0);
    const sources = await this.pool.sources(ownerId);
    const card = sources.filter((s) => s.active && s.kind === 'card').sort((a, b) => a.feePct - b.feePct)[0];
    const feePct = card?.feePct || DEFAULT_FEE;
    const cardCash = Math.max(0, peak.outMinor - have);
    // the first day the money out goes past what I have: take the cash before that IPO opens
    const by = cardCash > 0 ? (days.find((x) => x.outMinor > have)?.day ?? null) : null;
    return {
      month,
      issues,
      days,
      peakMinor: peak.outMinor,
      peakDay: peak.day || null,
      haveMinor: have,
      cardCashMinor: cardCash,
      cardCashBy: by,
      cardCostMinor: Math.round((cardCash * feePct) / 100),
      feePct,
      profitMinor: issues.reduce((t, i) => t + i.profitMinor, 0),
    };
  }

  /** What I'd put in: my round's applications when there is one, else what Worth it says. */
  private plan(
    v: IpoIssueView,
    round: { accounts: number; committedMinor: number } | undefined,
  ): Pick<IpoMonth['issues'][number], 'verdict' | 'accounts' | 'needMinor' | 'profitMinor' | 'from'> | null {
    const w = v.worth;
    if (round?.accounts)
      return {
        verdict: w?.verdict ?? 'all',
        accounts: round.accounts,
        needMinor: round.committedMinor,
        profitMinor: (w ? (w.verdict === 'ready' ? w.ready.profit : w.all.profit) : 0) * 100,
        from: 'round',
      };
    if (!w) return null;
    const minAmount = v.odds.find((o) => o.category === 'retail')?.minAmount ?? 0;
    const verdict: IpoWorthVerdict = w.verdict;
    const side = verdict === 'ready' ? w.ready : w.all;
    const accounts = verdict === 'skip' ? 0 : side.accounts;
    return {
      verdict,
      accounts,
      needMinor: accounts * minAmount * 100,
      profitMinor: verdict === 'skip' ? 0 : side.profit * 100,
      from: 'worth',
    };
  }
}
