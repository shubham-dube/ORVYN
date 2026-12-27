import { Inject, Injectable } from '@nestjs/common';
import {
  type ApplicationStatus,
  formatMoney,
  type IpoAllot,
  type IpoAllotRow,
  type IpoAfterRow,
  type IpoCheckView,
  type IpoDesk,
  type IpoDeskIssue,
  type IpoIssueView,
  type IpoNeed,
  type IpoPersonPage,
  type IpoPersonRow,
  type IpoRoundBar,
  type IpoRoundCard,
  type IpoRoundRow,
  type IpoSettle,
  type IpoTone,
  REGISTRAR_NAMES,
  REGISTRAR_PAGES,
} from '@orvyn/contracts';
import { and, eq, inArray, like } from 'drizzle-orm';
import { badRequest, notFound } from '../../common/errors';
import { DB, type Db } from '../../db/db.module';
import { PeopleService } from '../money/people.service';
import { BookService } from './book.service';
import { ChecksService } from './checks.service';
import { ipoAlerts, ipoIssues } from './ipo.schema';
import { IpoService } from './ipo.service';
import { MonthService } from './month.service';
import { outcome, PoolService } from './pool.service';

type Data = Awaited<ReturnType<PoolService['everything']>>;
type App = Data['apps'][number];
type Partner = Data['partners'][number];
type Issue = Data['issues'][number];

const DAY = 86_400_000;
const APPLIED = ['applied', 'mandate', 'allotted', 'not_allotted', 'sold', 'settled'];
const OUT = ['declined', 'on_own', 'missed', 'no_reply'];
const WAY = { ready: 'Ready', ask: 'Ask first', quiet: 'Quiet', archived: 'Archived' } as const;

/** "Nexa" for Nexa Mobility: what people say. */
const short = (name: string) => {
  const [a, b] = name.trim().split(/\s+/);
  return a!.length <= 2 && b ? `${a} ${b}` : a!;
};
const first = (name: string) => name.trim().split(/\s+/)[0]!;
const money = (m: number) => formatMoney(m);
const lots = (n: number) => `${n} lot${n === 1 ? '' : 's'}`;
const ist = (at: Date | string) => new Date(new Date(at).getTime() + 330 * 60_000);
const dayOf = (at: Date | string) => ist(at).toISOString().slice(0, 10);
const clock = (at: Date | string) =>
  ist(at)
    .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
    .toLowerCase()
    .replace(':00 ', ' ');
const add = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const weekday = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' });
const dmy = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

/**
 * The IPO screens (spec 0035 §12): what each one shows, put together once from the desk, the Pool, the checks, the
 * Book and Money, so the web and the phone say the same thing. Reads only; every query is scoped by owner.
 */
@Injectable()
export class ScreensService {
  now: () => number = Date.now;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ipo: IpoService,
    private readonly pool: PoolService,
    private readonly checks: ChecksService,
    private readonly months: MonthService,
    private readonly books: BookService,
    private readonly people: PeopleService,
  ) {}

  // ---------------------------------------------------------------- words

  private today() {
    return dayOf(new Date(this.now()));
  }
  /** "11:02 am" today, "yesterday, 6 pm", "Mon, 6 pm" this week, "12 Dec" before. */
  private when(at: Date | string) {
    const d = dayOf(at);
    const t = this.today();
    if (d === t) return clock(at);
    if (d === add(t, -1)) return `yesterday, ${clock(at)}`;
    return d > add(t, -6) ? `${weekday(d)}, ${clock(at)}` : dmy(d);
  }
  /** "today", "tomorrow", "Thu", "6 Jan". */
  private day(d: string) {
    const t = this.today();
    if (d === t) return 'today';
    if (d === add(t, 1)) return 'tomorrow';
    return d > t && d < add(t, 7) ? weekday(d) : dmy(d);
  }
  private issueOf(d: Data, a: App): Issue | undefined {
    const r = d.rounds.find((x) => x.id === a.roundId);
    return d.issues.find((i) => i.id === r?.issueId);
  }
  private balances(d: Data) {
    // what they hold of mine, cash and shares: the same figure as in Money
    return new Map(this.pool.positions(d).map((p) => [p.partnerId, p.cash + p.inShares]));
  }

  // ---------------------------------------------------------------- the round

  private bar(d: Data, roundId: string, send: { partnerId: string; needMinor: number }[]): IpoRoundBar {
    const role = (a: App) => d.partners.find((p) => p.id === a.partnerId)?.role;
    const apps = d.apps.filter((a) => a.roundId === roundId && role(a) !== 'checked');
    const issueId = d.rounds.find((r) => r.id === roundId)!.issueId;
    const me = this.pool.me(d, issueId).decision;
    const n = (s: string[]) => apps.filter((a) => s.includes(a.status)).length;
    const applied = n(APPLIED) + (me && ['applied', 'allotted', 'not_allotted'].includes(me) ? 1 : 0);
    const willApply = n(['planned', 'funded']) + (me === 'applying' ? 1 : 0);
    const need = send.find((x) => x.needMinor > 0);
    const p = need && d.partners.find((x) => x.id === need.partnerId);
    return {
      id: roundId,
      people: applied + willApply + n(['asked', 'to_ask', ...OUT]),
      applied,
      willApply,
      asked: n(['asked']),
      toAsk: n(['to_ask']),
      out: n(OUT),
      left: n(['planned', 'funded', 'to_ask']),
      send: p ? { partnerId: p.id, name: p.name, amountMinor: need.needMinor, upi: p.upi } : null,
    };
  }

  /** What each planned application still needs sent. */
  private needs(d: Data, roundId: string) {
    const pos = new Map(this.pool.positions(d, roundId).map((p) => [p.partnerId, p.available]));
    return d.apps
      .filter((a) => a.roundId === roundId && ['planned', 'funded'].includes(a.status))
      .map((a) => ({
        partnerId: a.partnerId,
        needMinor: Math.max(0, a.amountMinor - Math.max(0, pos.get(a.partnerId) ?? 0)),
      }));
  }

  async roundCard(ownerId: string, issueId: string): Promise<IpoRoundCard | null> {
    await this.ipo.visible(ownerId, issueId);
    const d = await this.pool.everything(ownerId);
    const round = d.rounds.find((r) => r.issueId === issueId);
    if (!round) return null;
    const view = await this.pool.roundView(ownerId, round.id);
    const rows: IpoRoundRow[] = [];
    const me = this.pool.me(d, issueId);
    const h = me.hold;
    const base = { partnerId: null, applicationId: null, forName: null, sendMinor: 0, upi: '', phone: '' };
    rows.push({
      ...base,
      name: 'Me',
      sub: h
        ? `${h.accountName ?? 'My bank'} · ${money(h.amountMinor)} ${h.state}${h.source === 'sms' ? `, SMS ${this.when(h.at)}` : ''}`
        : me.decision === null
          ? 'Will you apply yourself?'
          : me.decision === 'skipped'
            ? 'Not this time'
            : 'From my own account',
      status: me.decision ?? 'none',
      chip:
        me.decision === null
          ? { text: 'Decide', tone: 'plain' }
          : me.decision === 'skipped'
            ? { text: 'Skipping', tone: 'plain' }
            : this.chip(me.decision === 'applying' ? 'planned' : me.decision, me.allottedLots),
    });
    const order = [...APPLIED, 'asked', 'to_ask', 'planned', 'funded', ...OUT];
    const apps = view.applications
      .filter((a) => d.partners.find((p) => p.id === a.partner.id)?.role !== 'checked')
      .sort(
        (a, b) =>
          Math.min(5, order.indexOf(a.status)) - Math.min(5, order.indexOf(b.status)) ||
          order.indexOf(a.status) - order.indexOf(b.status) ||
          a.partner.name.localeCompare(b.partner.name),
      );
    for (const a of apps) {
      const forName = a.forPartner?.name ?? null;
      const last = a.history.at(-1);
      const asked = [...a.history].reverse().find((x) => x.status === 'asked');
      const way = WAY[a.partner.way];
      const sub = OUT.includes(a.status)
        ? last?.by === 'partner'
          ? `Their link, ${this.when(last.at)}`
          : last
            ? `${last.by === 'auto' ? 'At the close' : 'You said so'}, ${this.when(last.at)}`
            : way
        : a.status === 'asked'
          ? `${way} · asked ${asked ? this.when(asked.at) : ''}`
          : a.status === 'to_ask'
            ? `${way} · not asked yet`
            : a.status === 'planned' || a.status === 'funded'
              ? a.needMinor > 0
                ? `Holds ${money(Math.max(0, a.holdsMinor))} · needs ${money(a.needMinor)}`
                : `Holds ${money(a.holdsMinor)}`
              : `${way} · ${
                  forName
                    ? `with ${first(forName)}’s ${money(a.amountMinor)}`
                    : a.reportedBy === 'partner'
                      ? 'applied from their link'
                      : a.fundedMinor > 0
                        ? `sent ${money(a.fundedMinor)}`
                        : a.holdsMinor > 0
                          ? `held ${money(a.holdsMinor)} of yours`
                          : 'applied'
                }`;
      rows.push({
        partnerId: a.partner.id,
        applicationId: a.id,
        name: a.partner.name,
        sub,
        status: a.status,
        chip: this.chip(a.status, a.allottedLots),
        forName,
        sendMinor: a.needMinor,
        upi: a.partner.upi,
        phone: a.partner.phone,
      });
    }
    const inRound = new Set(apps.map((a) => a.partner.id));
    return {
      bar: this.bar(
        d,
        round.id,
        apps.map((a) => ({ partnerId: a.partner.id, needMinor: a.needMinor })),
      ),
      rows,
      notIn: d.partners
        .filter((p) => p.active && p.role !== 'checked' && !inRound.has(p.id))
        .map((p) => ({ partnerId: p.id, name: p.name, why: p.role === 'backer' ? 'backer' : WAY[p.way] })),
    };
  }

  private chip(status: string, allottedLots: number | null): { text: string; tone: IpoTone } {
    switch (status as ApplicationStatus) {
      case 'applied':
      case 'mandate':
        return { text: status === 'mandate' ? 'Mandate done' : 'Applied', tone: 'good' };
      case 'planned':
        return { text: 'Will apply', tone: 'accent' };
      case 'funded':
        return { text: 'Money sent', tone: 'accent' };
      case 'asked':
        return { text: 'Asked', tone: 'plain' };
      case 'to_ask':
        return { text: 'To ask', tone: 'plain' };
      case 'allotted':
        return { text: `Allotted${allottedLots ? `, ${lots(allottedLots)}` : ''}`, tone: 'good' };
      case 'not_allotted':
        return { text: 'Not allotted', tone: 'plain' };
      case 'sold':
        return { text: 'Sold', tone: 'accent' };
      case 'settled':
        return { text: 'Settled', tone: 'good' };
      case 'declined':
        return { text: 'Can’t this time', tone: 'plain' };
      case 'on_own':
        return { text: 'Applying themselves', tone: 'plain' };
      case 'missed':
        return { text: 'Missed', tone: 'bad' };
      default:
        return { text: 'No reply', tone: 'plain' };
    }
  }

  // ---------------------------------------------------------------- the desk

  async desk(ownerId: string): Promise<IpoDesk> {
    return (await this.deskData(ownerId)).desk;
  }

  /**
   * What the dashboard shows of IPO (spec 0038): the desk's rows with one next step each, who said yes and hasn't
   * applied, whose mandate waits on the closing day, and an allotment that came out today.
   */
  async home(ownerId: string) {
    const today = this.today();
    const { desk, d } = await this.deskData(ownerId);
    const rows: {
      id: string;
      name: string;
      sme: boolean;
      status: 'open' | 'upcoming' | 'closed' | 'listed';
      openDate: string | null;
      closeDate: string | null;
      allotmentDate: string | null;
      listingDate: string | null;
      gmpPct: number | null;
      decision: string | null;
      applied: number;
      of: number;
      allotted: number | null;
      known: number;
      skip: boolean;
      action: 'allotment' | 'sell' | null;
    }[] = [];
    for (const i of desk.issues)
      rows.push({
        id: i.id,
        name: i.name,
        sme: i.type === 'sme',
        status: i.status as 'open' | 'upcoming',
        openDate: i.openDate,
        closeDate: i.closeDate,
        allotmentDate: i.allotmentDate,
        listingDate: i.listingDate,
        gmpPct: i.gmpPct,
        decision: i.decision,
        applied: i.round?.applied ?? (i.decision === 'applied' ? 1 : 0),
        of: i.round ? i.round.people - i.round.out : 1,
        allotted: null,
        known: 0,
        skip: i.worth?.verdict === 'skip' || (i.gmpPct !== null && i.gmpPct < 10),
        action: null,
      });
    for (const a of desk.after) {
      const i = d.issues.find((x) => x.id === a.issueId);
      const mine = d.decisions.find((x) => x.issueId === a.issueId)?.decision;
      const own = !!mine && ['applied', 'allotted', 'not_allotted'].includes(mine);
      const apps = d.apps.filter((x) => x.roundId === a.roundId && APPLIED.includes(x.status) && !x.importId);
      const gmp = i ? (i.gmpSources?.median ?? i.gmp) : null;
      rows.push({
        id: a.issueId,
        name: a.name,
        sme: i?.type === 'sme',
        status: a.action === 'sell' ? 'listed' : 'closed',
        openDate: i?.openDate ?? null,
        closeDate: i?.closeDate ?? null,
        allotmentDate: i?.allotmentDate ?? null,
        listingDate: i?.listingDate ?? null,
        gmpPct: gmp !== null && i?.priceMax ? (gmp / i.priceMax) * 100 : null,
        decision: mine ?? null,
        applied: apps.length + (own ? 1 : 0),
        of: apps.length + (own ? 1 : 0),
        allotted: apps.filter((x) => (x.allottedLots ?? 0) > 0).length + (own && mine === 'allotted' ? 1 : 0),
        known: apps.filter((x) => x.allottedLots !== null).length + (own && mine !== 'applied' ? 1 : 0),
        skip: false,
        action: a.action,
      });
    }
    const open = new Map(
      desk.issues.filter((i) => i.status === 'open' && i.closeDate).map((i) => [i.id, i] as const),
    );
    const waiting: {
      id: string;
      kind: 'apply' | 'mandate';
      name: string;
      amountMinor: number;
      issue: string;
      issueId: string;
      closeDate: string;
      asked: boolean;
    }[] = [];
    for (const a of d.apps) {
      const r = d.rounds.find((x) => x.id === a.roundId);
      const i = r && open.get(r.issueId);
      const p = d.partners.find((x) => x.id === a.partnerId);
      if (!i || !p || a.importId || p.role === 'checked') continue;
      const kind =
        a.status === 'planned' || a.status === 'funded'
          ? ('apply' as const)
          : a.status === 'applied' && i.closeDate === today
            ? ('mandate' as const)
            : null;
      if (kind)
        waiting.push({
          id: a.id,
          kind,
          name: first(p.name),
          amountMinor: a.amountMinor,
          issue: short(i.name),
          issueId: i.id,
          closeDate: i.closeDate!,
          asked: a.status === 'funded',
        });
    }
    const out = rows.find(
      (r) => r.action && r.allotmentDate && r.allotmentDate <= today && r.allotmentDate >= add(today, -1),
    );
    return {
      blockedMinor: desk.stats.blockedMinor,
      rows,
      waiting,
      allotment: out ? await this.allotment(ownerId, out.id).catch(() => null) : null,
    };
  }

  private async deskData(ownerId: string): Promise<{ desk: IpoDesk; d: Data }> {
    const today = this.today();
    const [d, current, closed, listed, asks, partners, book] = await Promise.all([
      this.pool.everything(ownerId),
      this.ipo.list(ownerId, 'current'),
      this.ipo.list(ownerId, 'closed', 'all'),
      this.ipo.list(ownerId, 'listed', 'all'),
      this.people.asks(ownerId).catch(() => ({ waiting: [], filed: [] })),
      this.pool.partnersView(ownerId),
      this.books.book(ownerId),
    ]);
    const month = await this.months.month(ownerId);
    const bal = this.balances(d);
    const holding = [...bal.values()].filter((x) => x > 0);
    const blocked = d.holds.filter((h) => h.state === 'blocked');
    const h = blocked[0];
    const hIssue = h && [...current.issues, ...closed.issues].find((i) => i.id === h.issueId);
    const cash = d.ipoCash.filter((c) => dayOf(c.chargedAt).slice(0, 7) === today.slice(0, 7));

    const texts = current.issues.length
      ? await this.db
          .select({ id: ipoIssues.id, research: ipoIssues.research })
          .from(ipoIssues)
          .where(
            inArray(
              ipoIssues.id,
              current.issues.map((i) => i.id),
            ),
          )
      : [];
    const issues: IpoDeskIssue[] = current.issues
      .map((i) => {
        const r = d.rounds.find((x) => x.issueId === i.id);
        return {
          ...i,
          round: r ? this.bar(d, r.id, this.needs(d, r.id)) : null,
          line: this.line(i, texts.find((t) => t.id === i.id)?.research ?? null),
          day: i.status === 'open' && i.openDate ? this.bidDay(i.openDate, today) : null,
        };
      })
      .filter((i) => i.decision !== 'skipped' || i.round)
      .sort(
        (a, b) =>
          Number(b.status === 'open') - Number(a.status === 'open') ||
          Number(!!b.round) - Number(!!a.round) ||
          (a.openDate ?? '9').localeCompare(b.openDate ?? '9'),
      );

    const desk: IpoDesk = {
      stats: {
        withPeopleMinor: holding.reduce((t, x) => t + x, 0),
        withPeople: holding.length,
        blockedMinor: blocked.reduce((t, x) => t + x.amountMinor, 0),
        blockedSub: h
          ? `${h.accountName ?? 'My bank'}${hIssue ? `, for ${short(hIssue.name)}` : ''}${blocked.length > 1 ? ` and ${blocked.length - 1} more` : ''}`
          : 'nothing blocked now',
        cardCashMinor: cash.reduce((t, c) => t + c.cashMinor, 0),
        cardCostMinor: cash.reduce((t, c) => t + c.costMinor, 0),
        netMonthMinor: book.rows
          .filter((r) => (r.listingDate ?? r.date ?? '').startsWith(today.slice(0, 7)))
          .reduce((t, r) => t + (r.netMinor ?? 0), 0),
      },
      issues,
      after: this.after(d, [...closed.issues, ...listed.issues], today),
      needs: await this.deskNeeds(ownerId, d, bal, asks.waiting, partners),
      month,
      iHold: d.partners
        .filter((p) => (bal.get(p.id) ?? 0) < 0)
        .map((p) => ({ name: p.name, amountMinor: -bal.get(p.id)! })),
      feed: { name: current.feed.name, ready: current.feed.ready, credit: current.feed.credit },
    };
    return { desk, d };
  }

  /** Bidding days so far (weekends don't count). */
  private bidDay(open: string, today: string) {
    let n = 0;
    for (let x = open; x <= today && n < 9; x = add(x, 1))
      if (![0, 6].includes(new Date(`${x}T00:00:00Z`).getUTCDay())) n++;
    return Math.max(1, n);
  }

  private line(i: IpoIssueView, research: Issue['research']): IpoDeskIssue['line'] {
    const w = i.worth;
    if (w) {
      const side = w.verdict === 'ready' ? w.ready : w.all;
      const net = `${side.profit >= 0 ? '+' : '−'}${money(Math.abs(side.profit) * 100)}`;
      if (w.verdict === 'skip')
        return {
          strong: 'Skip.',
          text: `All ${w.all.accounts} would make ${net} after card cash and shares.`,
        };
      return {
        strong: w.verdict === 'all' ? `Worth it with all ${w.all.accounts}.` : 'Ready partners only.',
        text: `About ${side.expectedAllotments.toFixed(1)} allotments, ${net} after card cash and shares.`,
      };
    }
    const say = research?.valuation?.text ?? research?.about?.text;
    if (say) return { strong: 'Research is ready.', text: say };
    if (i.gmp === null) return { strong: 'No GMP yet.', text: 'The estimate comes with the first one.' };
    return null;
  }

  private after(d: Data, views: IpoIssueView[], today: string): IpoAfterRow[] {
    const out: (IpoAfterRow & { order: string })[] = [];
    for (const v of views) {
      const r = d.rounds.find((x) => x.issueId === v.id);
      const mine = d.decisions.find((x) => x.issueId === v.id);
      const iApplied = mine && ['applied', 'allotted', 'not_allotted'].includes(mine.decision);
      const apps = d.apps.filter((a) => a.roundId === r?.id && APPLIED.includes(a.status) && !a.importId);
      if ((!apps.length && !iApplied) || (!apps.length && mine?.importId)) continue;
      const of = apps.length + (iApplied ? 1 : 0);
      const known =
        apps.filter((a) => a.allottedLots !== null).length +
        (iApplied && mine.decision !== 'applied' ? 1 : 0);
      const got =
        apps.filter((a) => (a.allottedLots ?? 0) > 0).length +
        (iApplied && mine.decision === 'allotted' ? 1 : 0);
      const base = { issueId: v.id, roundId: r?.id ?? null, name: v.name, logo: v.logo };
      if (v.status === 'listed') {
        const toSell =
          apps.filter((a) => a.status === 'allotted').length +
          (iApplied && mine.decision === 'allotted' && mine.soldPrice === null ? 1 : 0);
        // once everything is sold it lives in the Book
        if (!toSell) continue;
        const pct = v.listingGainPct;
        out.push({
          ...base,
          sub: `Listed ${v.listingDate ? this.day(v.listingDate) : ''}${v.listingPrice ? ` at ₹${v.listingPrice}` : ''}${pct !== null ? `, ${pct >= 0 ? '+' : '−'}${Math.abs(Math.round(pct))}%` : ''}`,
          chip: { text: `${toSell} to sell`, tone: 'warn' },
          action: 'sell',
          order: `1${v.listingDate ?? ''}`,
        });
        continue;
      }
      const at = v.allotmentDate;
      out.push({
        ...base,
        sub:
          at && at <= today
            ? `Allotment ${at === today ? 'out today' : `was ${this.day(at)}`} · checked ${known} of ${of}`
            : `Allotment ${at ? this.day(at) : 'soon'} · ${of} applied`,
        chip: known ? { text: `${got} allotted`, tone: got ? 'good' : 'plain' } : null,
        action: 'allotment',
        order: `0${at ?? ''}`,
      });
    }
    return out.sort((a, b) => a.order.localeCompare(b.order)).map(({ order: _o, ...x }) => x);
  }

  private async deskNeeds(
    ownerId: string,
    d: Data,
    bal: Map<string, number>,
    waiting: Awaited<ReturnType<PeopleService['asks']>>['waiting'],
    partners: Awaited<ReturnType<PoolService['partnersView']>>,
  ): Promise<IpoNeed[]> {
    const today = this.today();
    const out: IpoNeed[] = [];
    for (const w of waiting) {
      const s = this.sms(w, d, bal);
      out.push({
        kind: 'sms',
        id: `sms:${w.txId}`,
        title: s.title,
        body: s.sub.replace(' · ', '. ') + '.',
        tone: 'accent',
        txId: w.txId,
        personId: w.person.id,
        yes: s.yes,
        credit: w.credit,
      });
    }
    const seen = new Set(
      (
        await this.db
          .select({ reason: ipoAlerts.reason })
          .from(ipoAlerts)
          .where(and(eq(ipoAlerts.ownerId, ownerId), like(ipoAlerts.reason, 'seen:own:%')))
      ).map((x) => x.reason.slice(9)),
    );
    for (const r of d.rounds) {
      const issue = d.issues.find((i) => i.id === r.issueId);
      if (!issue) continue;
      const apps = d.apps.filter((a) => a.roundId === r.id && !a.importId);
      const bidding = issue.status === 'open' || issue.status === 'upcoming';
      if (bidding) {
        for (const a of apps) {
          const p = d.partners.find((x) => x.id === a.partnerId);
          const last = a.history.at(-1);
          if (!p || !last) continue;
          if (a.status === 'on_own' && last.by === 'partner' && !seen.has(a.id)) {
            const other = d.partners.find(
              (x) =>
                x.active &&
                x.role === 'partner' &&
                x.way === 'ready' &&
                !apps.some((y) => y.partnerId === x.id) &&
                (bal.get(x.id) ?? 0) >= 0,
            );
            out.push({
              kind: 'own',
              id: `own:${a.id}`,
              title: `${first(p.name)} is applying on their own`,
              body: `Their link, ${this.when(last.at)}. Out of ${short(issue.name)}.`,
              tone: 'plain',
              applicationId: a.id,
              roundId: r.id,
              instead: other ? { partnerId: other.id, name: first(other.name) } : null,
            });
          }
          if (a.status === 'asked' && dayOf(last.at) < today)
            out.push({
              kind: 'no_answer',
              id: `asked:${a.id}`,
              title: `${first(p.name)} hasn’t answered`,
              body: `Asked ${this.when(last.at)}.${issue.closeDate ? ` ${short(issue.name)} closes ${this.day(issue.closeDate)}.` : ''}`,
              tone: 'warn',
              partnerId: p.id,
              roundId: r.id,
              name: first(p.name),
            });
        }
        continue;
      }
      if (issue.status !== 'closed' || !issue.allotmentDate || issue.allotmentDate > add(today, 1)) continue;
      const mine = await this.checks.mine(ownerId, issue.id);
      const of = (state: string) => [
        ...(mine?.state === state && d.decisions.find((x) => x.issueId === issue.id)?.decision === 'applied'
          ? ['you']
          : []),
        ...apps
          .filter((a) => a.registrarResult?.state === state && a.allottedLots === null)
          .map((a) => first(d.partners.find((p) => p.id === a.partnerId)?.name ?? '')),
      ];
      const reg = this.registrarShort(issue);
      for (const [kind, names] of [
        ['captcha', of('captcha')],
        ['look', of('needs_you')],
      ] as const)
        if (names.length)
          out.push({
            kind,
            id: `${kind}:${issue.id}`,
            title: `${names.length} allotment${names.length === 1 ? ' needs' : 's need'} you`,
            body:
              kind === 'captcha'
                ? `${reg} asks a captcha for ${and_(names)}.`
                : `Look up ${and_(names)} on ${reg}’s page, then say what it says.`,
            tone: 'warn',
            issueId: issue.id,
            count: names.length,
          });
      const noId = apps.filter(
        (a) =>
          a.allottedLots === null &&
          APPLIED.includes(a.status) &&
          !a.applicationNo &&
          d.partners.some((p) => p.id === a.partnerId && !p.panMask && !p.panVaultOnly),
      );
      for (const a of noId) {
        const p = d.partners.find((x) => x.id === a.partnerId)!;
        out.push({
          kind: 'no_id',
          id: `noid:${a.id}`,
          title: `${first(p.name)} has no PAN here`,
          body: `So ORVYN can’t check their ${short(issue.name)} allotment.`,
          tone: 'plain',
          partnerId: p.id,
          issueId: issue.id,
          name: first(p.name),
        });
      }
    }
    for (const p of partners)
      if (p.suggestQuiet)
        out.push({
          kind: 'quiet',
          id: `quiet:${p.id}`,
          title: `Quiet ${first(p.name)}?`,
          body: `No reply to the last ${p.record.noReplyRun} asks. Quiet people aren’t asked by themselves.`,
          tone: 'plain',
          partnerId: p.id,
          name: first(p.name),
        });
    const order = ['sms', 'captcha', 'look', 'own', 'no_answer', 'no_id', 'quiet'];
    return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  }

  /** "OK" on someone applying for themselves: not shown again. */
  async ackOwn(ownerId: string, applicationId: string) {
    const d = await this.pool.everything(ownerId);
    if (!d.apps.some((a) => a.id === applicationId)) throw notFound();
    await this.db
      .insert(ipoAlerts)
      .values({ ownerId, day: this.today(), reason: `seen:own:${applicationId}` })
      .onConflictDoNothing();
    return { ok: true };
  }

  // ---------------------------------------------------------------- allotment day

  private registrarShort(issue: Issue) {
    const r = this.checks.registrar(issue);
    return first(r ? REGISTRAR_NAMES[r] : (issue.details?.registrar?.name ?? 'The registrar'));
  }

  async allotment(ownerId: string, issueId: string): Promise<IpoAllot> {
    await this.ipo.visible(ownerId, issueId);
    const [d, runs, mine, myPan] = await Promise.all([
      this.pool.everything(ownerId),
      this.checks.runs(ownerId, issueId),
      this.checks.mine(ownerId, issueId),
      this.checks.myPan(ownerId),
    ]);
    const issue =
      d.issues.find((i) => i.id === issueId) ??
      (await this.db.select().from(ipoIssues).where(eq(ipoIssues.id, issueId)))[0]!;
    const round = d.rounds.find((r) => r.issueId === issueId) ?? null;
    const reg = this.checks.registrar(issue);
    const lotMinor = Math.round((issue.priceMax ?? 0) * (issue.lotSize ?? 0) * 100);
    const me = this.pool.me(d, issueId);
    const rows: IpoAllotRow[] = [];
    const needs: IpoAllot['needs'] = [];
    if (me.decision && ['applied', 'allotted', 'not_allotted'].includes(me.decision)) {
      const known = me.decision !== 'applied';
      const got = me.decision === 'allotted' ? (me.allottedLots ?? 1) : 0;
      const bank = me.hold?.accountName ?? 'my bank';
      const amount = money(me.hold?.amountMinor ?? lotMinor);
      const row = this.allotRow(known ? got : null, mine?.state ?? null, false);
      rows.push({
        partnerId: null,
        applicationId: null,
        name: 'Me',
        forName: null,
        checkedWith: myPan.pan ? `PAN ${myPan.pan}` : null,
        ...row,
        money: known
          ? got
            ? `${money(got * lotMinor)} taken from ${bank}`
            : `${amount} unblocked at ${bank}`
          : null,
        action: row.action === 'ask' ? 'pan' : row.action,
      });
      if (row.action === 'captcha' || row.action === 'look')
        needs.push({ partnerId: null, applicationId: null, name: 'Me', kind: row.action });
    }
    const apps = d.apps
      .filter(
        (a) =>
          a.roundId === round?.id &&
          (APPLIED.includes(a.status) || (a.status === 'on_own' && a.registrarResult)),
      )
      .map((a) => ({ a, p: d.partners.find((p) => p.id === a.partnerId)! }))
      .sort((x, y) => rank(x.a) - rank(y.a) || x.p.name.localeCompare(y.p.name));
    for (const { a, p } of apps) {
      const own = a.status === 'on_own';
      const r = a.registrarResult;
      const got = own
        ? r?.state === 'found'
          ? Math.floor((r.allottedShares ?? 0) / (issue.lotSize ?? 1))
          : null
        : a.allottedLots;
      const backer = a.forPartnerId ? d.partners.find((x) => x.id === a.forPartnerId) : undefined;
      const row = this.allotRow(got, r?.state ?? null, !p.panMask && !p.panVaultOnly && !a.applicationNo);
      const n = first(p.name);
      rows.push({
        partnerId: p.id,
        applicationId: a.id,
        name: p.name,
        forName: backer?.name ?? null,
        checkedWith: a.applicationNo
          ? `Application ${maskNo(a.applicationNo)}`
          : p.panMask
            ? `PAN ${p.panMask}`
            : p.panVaultOnly
              ? 'PAN in the Vault'
              : null,
        ...row,
        money:
          got === null
            ? null
            : own
              ? 'Their own money'
              : got > 0
                ? a.status === 'sold' || a.status === 'settled'
                  ? `Sold at ₹${a.soldPrice ?? ''}`
                  : backer
                    ? `${first(backer.name)}’s: the profit goes to them`
                    : `${n}’s ${money(a.amountMinor)} is now ${lots(got)}`
                : `${money(a.amountMinor)} unblocked, ${n} keeps it`,
      });
      if (row.action === 'captcha' || row.action === 'look')
        needs.push({ partnerId: p.id, applicationId: a.id, name: p.name, kind: row.action });
    }
    const won = apps.filter(({ a }) => a.status !== 'on_own' && (a.allottedLots ?? 0) > 0);
    const lost = apps.filter(({ a }) => a.status !== 'on_own' && a.allottedLots === 0);
    const iGot = me.decision === 'allotted' ? (me.allottedLots ?? 1) : 0;
    const total = won.reduce((t, { a }) => t + (a.allottedLots ?? 0), 0) + iGot;
    const next = d.rounds
      .map((r) => d.issues.find((i) => i.id === r.issueId)!)
      .concat()
      .find((i) => i && i.id !== issueId && (i.status === 'upcoming' || i.status === 'open'));
    const share = (p: Partner) =>
      p.share.kind === 'percent'
        ? `keeps ${p.share.value}% of the profit`
        : p.share.kind === 'fixed'
          ? `keeps ₹${p.share.value} an allotment`
          : 'all the profit is yours';
    const keep = lost.filter(({ a }) => a.status === 'not_allotted');
    const flow: IpoAllot['money'] = [
      ...won
        .filter(({ a }) => a.status === 'allotted')
        .map(({ a, p }) => {
          const backer = a.forPartnerId ? d.partners.find((x) => x.id === a.forPartnerId) : undefined;
          return {
            kind: 'shares' as const,
            title: `${first(p.name)} holds ${lots(a.allottedLots!)} of ${backer ? `${first(backer.name)}’s` : 'yours'}`,
            sub: `Sell on listing day; ${backer ? `the profit is ${first(backer.name)}’s` : share(p)}`,
            amountMinor: a.allottedLots! * lotMinor,
            note: 'in shares',
          };
        }),
      ...(keep.length
        ? [
            {
              kind: 'keep' as const,
              title:
                keep.length === 1
                  ? `${first(keep[0]!.p.name)} keeps ${money(keep[0]!.a.amountMinor)}`
                  : `${and_(keep.map(({ p }) => first(p.name)))} keep ${money(keep[0]!.a.amountMinor)} each`,
              sub: next
                ? `Ready for ${next.name}${next.openDate ? `, opens ${this.day(next.openDate)}` : ''}`
                : 'Ready for the next one',
              amountMinor: keep.reduce((t, { a }) => t + a.amountMinor, 0),
              note: null,
            },
          ]
        : []),
    ];
    const pct = issue.gmp !== null && issue.priceMax ? (issue.gmp / issue.priceMax) * 100 : null;
    const starts = this.checks.startsAt(issue);
    return {
      issueId,
      roundId: round?.id ?? null,
      name: issue.name,
      registrarName: reg ? REGISTRAR_NAMES[reg] : (issue.details?.registrar?.name ?? null),
      registrarShort: this.registrarShort(issue),
      statusPage: issue.details?.registrar?.statusPage ?? (reg ? REGISTRAR_PAGES[reg] : null),
      allotmentDate: issue.allotmentDate,
      startsAt: starts,
      checkedAt: runs,
      canCheck: rows.some((r) => r.result.tone !== 'good' && r.money === null),
      allotted: rows.filter((r) => r.result.icon === 'check').length,
      of: rows.length,
      allottedNames: rows.filter((r) => r.result.icon === 'check').map((r) => first(r.name)),
      lots: total,
      lotsMinor: total * lotMinor,
      unblockedMinor: lost.reduce((t, { a }) => t + a.amountMinor, 0),
      keep: keep.length,
      listingDate: issue.listingDate,
      listingPrice: issue.listingPrice,
      gmp: issue.gmpSources?.median ?? issue.gmp,
      gainPct: issue.estimate?.gainPct ?? pct,
      rows,
      needs,
      money: flow,
      tell: apps.filter(({ a }) => a.status !== 'on_own').map(({ p }) => p.id),
      askBack: keep.map(({ a, p }) => ({ partnerId: p.id, name: p.name, amountMinor: a.amountMinor })),
    };
  }

  private allotRow(
    got: number | null,
    state: IpoCheckView['state'] | string | null,
    noId: boolean,
  ): Pick<IpoAllotRow, 'result' | 'state' | 'action'> {
    if (got !== null)
      return {
        result: got
          ? { text: `Allotted, ${lots(got)}`, tone: 'good', icon: 'check' }
          : { text: 'Not allotted', tone: 'plain', icon: null },
        state: state === 'found' ? 'found' : 'set',
        action: null,
      };
    if (noId || state === 'no_id')
      return { result: { text: 'No PAN or number', tone: 'bad', icon: null }, state: 'no_id', action: 'ask' };
    const r = (
      text: string,
      tone: IpoTone,
      action: IpoAllotRow['action'] = null,
      icon: 'scan' | null = null,
    ) => ({
      result: { text, tone, icon },
      state: (state ?? 'waiting') as IpoAllotRow['state'],
      action,
    });
    switch (state) {
      case 'captcha':
        return r('Needs a captcha', 'warn', 'captcha', 'scan');
      case 'needs_you':
        return r('Look it up', 'warn', 'look');
      case 'vault_only':
        return r('PAN in the Vault', 'plain', 'look');
      case 'not_found':
        return r('Not found', 'bad');
      case 'failed':
        return r('Will try again', 'plain');
      default:
        return r('Not out yet', 'plain');
    }
  }

  // ---------------------------------------------------------------- people

  private personRow(
    d: Data,
    p: Awaited<ReturnType<PoolService['partnersView']>>[number],
    balanceMinor: number,
  ): IpoPersonRow {
    const forWhom = d.apps.find(
      (a) =>
        a.partnerId === p.id &&
        a.forPartnerId &&
        !['settled', 'not_allotted', 'missed', ...OUT].includes(a.status),
    );
    const backer = forWhom && d.partners.find((x) => x.id === forWhom.forPartnerId);
    const using = d.apps.find((a) => a.forPartnerId === p.id && a.status !== 'settled');
    const usingFor = using && this.issueOf(d, using);
    const rec = p.record;
    const sub =
      p.role === 'backer'
        ? balanceMinor < 0
          ? `Gave you ${money(-balanceMinor)}${usingFor ? ` for ${short(usingFor.name)}` : ''}`
          : 'Gives money to apply for them'
        : p.role === 'checked'
          ? p.panMask
            ? 'PAN only, no money'
            : p.panVaultOnly
              ? 'PAN in the Vault'
              : 'Application numbers only'
          : p.way === 'quiet' && rec.noReplyRun
            ? `No reply to the last ${rec.noReplyRun === 1 ? 'ask' : `${rec.noReplyRun} asks`}`
            : `${rec.asked ? `Answered ${rec.answered} of ${rec.asked}` : rec.of ? `Applied ${rec.applied} of ${rec.of}` : 'Not asked yet'}${backer ? ` · holds ${first(backer.name)}’s` : ''}`;
    return {
      id: p.id,
      personId: p.personId,
      name: p.name,
      role: p.role,
      way: p.way,
      sub,
      phone: p.phone,
      upi: p.upi,
      balanceMinor,
      suggestQuiet: p.suggestQuiet,
    };
  }

  async peopleList(ownerId: string): Promise<IpoPersonRow[]> {
    const [d, partners] = await Promise.all([this.pool.everything(ownerId), this.pool.partnersView(ownerId)]);
    const bal = this.balances(d);
    return partners.map((p) => this.personRow(d, p, bal.get(p.id) ?? 0));
  }

  /** What the money with someone is doing now: "1 lot of Meridian", "blocked for Nexa"… */
  private doing(d: Data, partnerId: string): string | null {
    const live = d.apps.filter((a) => a.partnerId === partnerId && !a.importId);
    const at = (a: App | undefined) => a && this.issueOf(d, a);
    const shares = live.find((a) => a.status === 'allotted');
    const forWhom = (a: App) => {
      const b = a.forPartnerId && d.partners.find((p) => p.id === a.forPartnerId);
      return b ? `${first(b.name)}’s, ` : '';
    };
    if (shares) return `${forWhom(shares)}${lots(shares.allottedLots ?? 1)} of ${short(at(shares)!.name)}`;
    const bid = live.find((a) => a.status === 'applied' || a.status === 'mandate');
    if (bid) return `${forWhom(bid)}${forWhom(bid) ? 'for' : 'Blocked for'} ${short(at(bid)!.name)}`;
    const sold = live.find((a) => a.status === 'sold');
    if (sold) return `${short(at(sold)!.name)} sold, to settle`;
    const today = this.today();
    const sent = d.entries
      .filter((e) => e.kind === 'fund' && e.partnerId === partnerId)
      .sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    const plan = live.find((a) => a.status === 'funded' || a.status === 'planned');
    if (plan)
      return sent && sent.roundId === plan.roundId
        ? `Sent for ${short(at(plan)!.name)}${dayOf(sent.at) === today ? ' today' : ''}`
        : `Ready for ${short(at(plan)!.name)}`;
    const free = live.find((a) => a.status === 'not_allotted' && a.checkedAt && dayOf(a.checkedAt) === today);
    return free ? 'Unblocked today' : null;
  }

  async person(ownerId: string, id: string): Promise<IpoPersonPage> {
    const [d, partners] = await Promise.all([this.pool.everything(ownerId), this.pool.partnersView(ownerId)]);
    const p = partners.find((x) => x.id === id);
    if (!p) throw notFound();
    const balance = this.balances(d).get(id) ?? 0;
    const year = this.today().slice(0, 4);
    const apps = d.apps
      .filter((a) => a.partnerId === id || a.forPartnerId === id)
      .map((a) => ({ a, issue: this.issueOf(d, a) }))
      .filter((x): x is { a: App; issue: Issue } => !!x.issue)
      .sort((x, y) =>
        (y.issue.openDate ?? y.issue.listingDate ?? '').localeCompare(
          x.issue.openDate ?? x.issue.listingDate ?? '',
        ),
      );
    const his = apps.filter(({ a }) => a.partnerId === id);
    const thisYear = his.filter(({ issue }) => (issue.openDate ?? issue.listingDate ?? '').startsWith(year));
    const applied = his.filter(({ a }) => APPLIED.includes(a.status));
    const results = applied.filter(({ a }) => a.allottedLots !== null);
    const asked = thisYear.filter(({ a }) => a.history.some((h) => h.status === 'asked'));
    let sendMinor = 0;
    let sendRound: IpoPersonPage['sendRound'] = null;
    for (const r of d.rounds) {
      const i = d.issues.find((x) => x.id === r.issueId);
      const need = this.needs(d, r.id).find((x) => x.partnerId === id && x.needMinor > 0);
      if (i && need && (i.status === 'open' || i.status === 'upcoming')) {
        sendMinor = need.needMinor;
        sendRound = { id: r.id, name: short(i.name) };
        break;
      }
    }
    if (!sendMinor) sendMinor = await this.usual(ownerId, p.personId);
    const forMe = applied.filter(({ a }) => !a.forPartnerId);
    const sums = forMe.map(({ a, issue }) => outcome(a, issue, p));
    return {
      row: this.personRow(d, p, balance),
      relation: p.relation,
      share: p.share,
      pan: p.panMask,
      panVaultOnly: p.panVaultOnly,
      holdsAs: balance > 0 ? this.doing(d, id) : null,
      sendMinor,
      sendRound,
      stats: {
        asked: asked.length,
        answered: asked.filter(({ a }) => a.status !== 'no_reply' && a.status !== 'asked').length,
        applied: applied.length,
        missed: his.filter(({ a }) => a.status === 'missed' || a.status === 'no_reply').length,
        allotted: results.filter(({ a }) => (a.allottedLots ?? 0) > 0).length,
        netMinor: sums.reduce((t, o) => t + (o.gain ?? 0) - (o.share ?? 0), 0),
      },
      money: await this.moneyWith(ownerId, d, p),
      ipos: apps.slice(0, 50).map(({ a, issue }) => {
        const o = outcome(
          a,
          issue,
          d.partners.find((x) => x.id === a.partnerId)!,
        );
        const backer = a.forPartnerId && d.partners.find((x) => x.id === a.forPartnerId);
        const got = (a.allottedLots ?? 0) > 0;
        return {
          applicationId: a.id,
          roundId: a.roundId,
          issueId: issue.id,
          ipo: issue.name,
          result: got
            ? 'Allotted'
            : a.allottedLots === 0
              ? 'Not allotted'
              : this.chip(a.status, null).text.replace('Mandate done', 'Applied'),
          gainMinor: o.gain,
          shareMinor: o.gain === null ? null : o.share,
          state:
            a.partnerId !== id
              ? `with ${first(d.partners.find((x) => x.id === a.partnerId)!.name)}`
              : backer
                ? `for ${first(backer.name)}`
                : a.status === 'settled' || a.allottedLots === 0
                  ? 'Settled'
                  : a.status === 'sold'
                    ? 'To settle'
                    : a.status === 'allotted' && issue.listingDate && issue.status !== 'listed'
                      ? `Lists ${this.day(issue.listingDate)}`
                      : a.status === 'allotted'
                        ? 'To sell'
                        : '',
        };
      }),
    };
  }

  /** The amount usually sent to someone (learnt in Money), else a lot's worth. */
  private async usual(ownerId: string, personId: string | null) {
    const m = personId
      ? (await this.people.people(ownerId).catch(() => [])).find((x) => x.id === personId)
      : null;
    return m?.quickMinor ?? 1_500_000;
  }

  private async moneyWith(ownerId: string, d: Data, p: Partner): Promise<IpoPersonPage['money']> {
    const name = (roundId: string | null) => {
      const r = d.rounds.find((x) => x.id === roundId);
      const i = d.issues.find((x) => x.id === r?.issueId);
      return i ? short(i.name) : null;
    };
    const mine = d.moneyEntries
      .filter((e) => p.personId && e.personId === p.personId)
      .sort((a, b) => b.on.getTime() - a.on.getTime())
      .slice(0, 60);
    const txs = new Map(
      (
        await this.people
          .payments(
            ownerId,
            mine.map((e) => e.txId).filter((x): x is string => !!x),
          )
          .catch(() => [])
      ).map((t) => [t.txId, t]),
    );
    return mine.map((e) => {
      const ipo = name(e.roundId);
      const t = e.txId ? txs.get(e.txId) : undefined;
      const abs = money(Math.abs(e.amountMinor));
      const title =
        e.kind === 'sent'
          ? ipo
            ? `Sent for ${ipo}`
            : `Sent ${abs}`
          : e.kind === 'received'
            ? `Returned ${abs}`
            : e.kind === 'result'
              ? `${e.amountMinor >= 0 ? 'Gain' : 'Loss'}${ipo ? `, ${ipo}` : ''}`
              : e.kind === 'settle'
                ? e.forPersonId
                  ? e.note || 'Settled directly'
                  : `Their share${ipo ? `, ${ipo}` : ''}`
                : e.note || 'Correction';
      const sub = t
        ? `${t.credit ? 'From' : 'To'} ${t.payee}${t.bank ? `, ${this.via(t)}` : ''}${ipo && e.kind === 'received' ? ` · ${ipo} refund` : ''}`
        : e.paidBy
          ? `Paid by ${e.paidBy} from their account`
          : e.kind === 'settle' && !e.forPersonId
            ? `Kept from the sale${p.share.kind === 'percent' ? `, ${p.share.value}%` : ''}`
            : e.kind === 'result'
              ? 'From the sale'
              : e.kind === 'adjust'
                ? 'Put right by hand'
                : e.note || 'Added by you';
      return { id: e.id, on: e.on.toISOString(), title, sub, amountMinor: e.amountMinor };
    });
  }

  // ---------------------------------------------------------------- money with people

  private via(t: { bank: string | null; source: string }) {
    const how = t.source === 'sms' ? ' SMS' : t.source === 'email' ? ' email' : '';
    return `${t.bank ?? 'Bank'}${how}`;
  }

  private sms(
    w: Awaited<ReturnType<PeopleService['asks']>>['waiting'][number],
    d: Data,
    bal: Map<string, number>,
  ) {
    const n = first(w.person.name);
    const p = d.partners.find((x) => x.personId === w.person.id);
    const held = p ? (bal.get(p.id) ?? 0) : 0;
    const app = p && d.apps.find((a) => a.partnerId === p.id && ['planned', 'funded'].includes(a.status));
    const issue = app && this.issueOf(d, app);
    const why = w.credit
      ? held > 0
        ? `${n} held ${money(held)}`
        : 'no round needs it'
      : issue
        ? `${n} is in ${short(issue.name)}`
        : `money for ${n}?`;
    return {
      title: `${formatMoney(w.amountMinor, w.currency)} ${w.credit ? 'from' : 'to'} ${w.payee}`,
      sub: `${this.via(w)}, ${this.when(w.at)} · ${why}`,
      yes: w.credit ? `${n} returned it` : `Sent to ${n}`,
    };
  }

  async settle(ownerId: string): Promise<IpoSettle> {
    const today = this.today();
    const [d, asks, all, people] = await Promise.all([
      this.pool.everything(ownerId),
      this.people.asks(ownerId).catch(() => ({ waiting: [], filed: [] })),
      this.people.balances(ownerId).catch(() => []),
      this.people.people(ownerId).catch(() => []),
    ]);
    const bal = this.balances(d);
    const partnerOf = new Map(d.partners.filter((p) => p.personId).map((p) => [p.personId!, p]));
    const everyone: IpoSettle['everyone'] = [
      ...d.partners
        .filter((p) => p.personId && bal.get(p.id))
        .map((p) => ({
          partnerId: p.id,
          personId: p.personId!,
          name: p.name,
          sub: bal.get(p.id)! < 0 ? 'You hold theirs' : (this.doing(d, p.id) ?? 'Free for the next one'),
          balanceMinor: bal.get(p.id)!,
        })),
      // people Money knows and IPO doesn't: the same list as Money's
      ...all
        .filter((x) => !partnerOf.has(x.personId) && x.balanceMinor && !x.archived)
        .map((x) => ({
          partnerId: null,
          personId: x.personId,
          name: x.name,
          sub: x.sure ? 'Not part of IPOs' : 'Not sure yet',
          balanceMinor: x.balanceMinor,
        })),
    ].sort((a, b) => b.balanceMinor - a.balanceMinor || a.name.localeCompare(b.name));

    const week = add(today, 7);
    const soon = (x: string | null | undefined) => !!x && x >= add(today, -1) && x <= week;
    let back = 0;
    for (const a of d.apps) {
      if (a.importId) continue;
      const i = this.issueOf(d, a);
      const p = d.partners.find((x) => x.id === a.partnerId);
      if (!i || !p) continue;
      const o = outcome(a, i, p);
      if ((a.status === 'applied' || a.status === 'mandate') && soon(i.refundDate)) back += a.amountMinor;
      else if (a.status === 'allotted' && soon(i.listingDate)) back += o.cost;
      else if (a.status === 'sold' && o.gain !== null) back += o.cost + o.gain - (o.share ?? 0);
    }

    const chains: IpoSettle['chains'] = [];
    for (const b of d.partners) {
      const owe = -(bal.get(b.id) ?? 0);
      if (owe <= 0 || !b.personId) continue;
      const a = d.apps.find(
        (x) => x.forPartnerId === b.id && x.status !== 'settled' && (bal.get(x.partnerId) ?? 0) > 0,
      );
      const h = a && d.partners.find((x) => x.id === a.partnerId);
      if (h?.personId)
        chains.push({
          fromPersonId: h.personId,
          from: h.name,
          toPersonId: b.personId,
          to: b.name,
          amountMinor: Math.min(owe, bal.get(h.id)!),
        });
    }

    const open = d.rounds.find((r) => {
      const i = d.issues.find((x) => x.id === r.issueId);
      return i?.status === 'open' || i?.status === 'upcoming';
    });
    const openIssue = open && d.issues.find((i) => i.id === open.issueId);
    const needs = new Map(open ? this.needs(d, open.id).map((x) => [x.partnerId, x.needMinor]) : []);
    const recPeople = d.partners
      .filter((p) => p.active && p.role !== 'checked')
      .sort((a, b) => (needs.get(b.id) ?? 0) - (needs.get(a.id) ?? 0) || a.name.localeCompare(b.name));
    const plus = everyone.filter((e) => e.balanceMinor > 0);
    const minus = everyone.filter((e) => e.balanceMinor < 0);
    return {
      theyHoldMinor: plus.reduce((t, e) => t + e.balanceMinor, 0),
      theyHold: plus.length,
      unsure: all.filter((x) => !x.sure && x.balanceMinor > 0).length,
      iHoldMinor: -minus.reduce((t, e) => t + e.balanceMinor, 0),
      iHold: minus.map((e) => first(e.name)),
      backMinor: back,
      asks: asks.waiting.map((w) => {
        const s = this.sms(w, d, bal);
        return {
          txId: w.txId,
          title: s.title,
          sub: s.sub,
          credit: w.credit,
          payee: w.payee,
          personId: w.person.id,
          personName: first(w.person.name),
          yes: s.yes,
        };
      }),
      filed: asks.filed.map((f) => ({
        txId: f.txId,
        title: `${formatMoney(f.amountMinor, f.currency)} ${f.credit ? 'from' : 'to'} ${f.payee}`,
        sub: `${this.via(f)}, ${this.when(f.at)}`,
        credit: f.credit,
        said: `Filed: ${f.credit ? `back from ${first(f.person.name)}` : `sent ${first(f.person.name)}`}`,
      })),
      chains,
      everyone,
      record: {
        people: recPeople.map((p) => {
          const quick = people.find((x) => x.id === p.personId)?.quickMinor ?? 1_500_000;
          const lot = openIssue ? Math.round((openIssue.priceMax ?? 0) * (openIssue.lotSize ?? 0) * 100) : 0;
          const need = needs.get(p.id) ?? 0;
          return {
            partnerId: p.id,
            name: p.name,
            amounts: [...new Set([need, quick, lot, quick * 2].filter((x) => x > 0))].slice(0, 3),
            round: openIssue && needs.has(p.id) ? { id: open.id, name: openIssue.name } : null,
          };
        }),
        payers: d.sources.filter((s) => s.active).map((s) => ({ sourceId: s.id, name: s.name })),
      },
    };
  }

  /** Someone else could apply instead: into the round as "will apply". */
  async instead(ownerId: string, applicationId: string, partnerId: string) {
    const d = await this.pool.everything(ownerId);
    const a = d.apps.find((x) => x.id === applicationId);
    if (!a) throw notFound();
    if (a.status !== 'on_own') throw badRequest('changed', 'This has changed. Open the round.');
    await this.pool.setRoster(ownerId, a.roundId, { partnerIds: [partnerId], status: 'to_ask' });
    await this.ackOwn(ownerId, applicationId);
    return { roundId: a.roundId };
  }
}

const and_ = (xs: string[]) =>
  xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;
/** "6100·····238": enough to tell which one it is. */
const maskNo = (n: string) => (n.length < 8 ? n : `${n.slice(0, 5)}·····${n.slice(-3)}`);
function rank(a: App) {
  if ((a.allottedLots ?? 0) > 0) return 0;
  if (a.allottedLots === 0) return 1;
  if (a.status === 'on_own') return 2;
  return a.registrarResult?.state === 'captcha' ? 3 : 4;
}
