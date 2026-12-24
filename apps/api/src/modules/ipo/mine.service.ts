import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { formatMoney, type IpoDecision, MONEY_HOLD } from '@orvyn/contracts';
import { labelScore } from '@orvyn/money';
import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import { DB, type Db } from '../../db/db.module';
import { AccessService } from '../access/access.service';
import { CardsService } from '../money/cards.service';
import { type Hold, HoldsService } from '../money/holds.service';
import { type NotifyAction, NotifyService } from '../notify/notify.service';
import { serverOrigin, type SyncApplied } from '../sync/sync.service';
import { idleCash, istDay } from './card-cost';
import { ipoAlerts, ipoDecisions, ipoIssues, ipoLedger, ipoRounds } from './ipo.schema';
import { IpoService } from './ipo.service';

type Issue = typeof ipoIssues.$inferSelect;
const REF = 'ipo.mine:';
const DAY = 86_400_000;
const RANK: Record<string, number> = { applying: 0, skipped: 0, applied: 1, allotted: 2, not_allotted: 2 };

/**
 * My own application, read from my bank (spec 0035 §6), and idle IPO cash (§7).
 *
 * The phone reads the bank's ASBA or UPI-mandate SMS into a Money hold. Here it becomes My application: the IPO it is
 * for is found by the company the bank named (or, with no name, by the amount being whole lots of the one IPO open that
 * day), and the desk's decision follows it: blocked → Applied, released → Not allotted (or withdrawn before the close),
 * used → Allotted. Every change says so in a notification with "Not this IPO" to take it back. Nothing moves money.
 */
@Injectable()
export class MineService {
  private readonly log = new Logger('ipo.mine');
  now: () => number = Date.now;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ipo: IpoService,
    private readonly holds: HoldsService,
    private readonly cards: CardsService,
    private readonly notify: NotifyService,
    private readonly access: AccessService,
  ) {
    ipo.afterTick = (today, hhmm) => this.idleAll(today, hhmm);
  }

  @OnEvent('sync.applied', { async: true, promisify: true })
  async onSync(e: SyncApplied): Promise<void> {
    if (e.entity !== MONEY_HOLD || e.op !== 'upsert' || serverOrigin.getStore()) return;
    await this.consider(e.ownerId, e.entityId).catch((err: Error) =>
      this.log.warn(`hold ${e.entityId}: ${err.message}`),
    );
  }

  /** The IPO a hold is for, if one is clear: by name, else by amount on the day it was blocked. */
  async match(ownerId: string, h: Hold): Promise<Issue | null> {
    const day = istDay(h.at.toISOString());
    // a block happens while bidding; a release or a debit up to about 3 weeks after it opened
    const from = new Date(Date.parse(day) - (h.state === 'blocked' ? 1 : 21) * DAY)
      .toISOString()
      .slice(0, 10);
    const near = await this.db
      .select()
      .from(ipoIssues)
      .where(
        and(
          inArray(ipoIssues.status, ['upcoming', 'open', 'closed', 'listed']),
          lte(ipoIssues.openDate, day),
          gte(ipoIssues.closeDate, from),
        ),
      );
    const no = new Set(
      (
        await this.db
          .select({ reason: ipoAlerts.reason })
          .from(ipoAlerts)
          .where(and(eq(ipoAlerts.ownerId, ownerId), eq(ipoAlerts.day, 'mine')))
      ).map((r) => r.reason),
    );
    const open = near.filter((i) => !no.has(`mine:no:${h.id}:${i.id}`));
    if (h.label) {
      const scored = open
        .map((i) => ({ i, s: labelScore(h.label, i.name) }))
        .filter((x) => x.s >= 0.5)
        .sort((a, b) => b.s - a.s);
      if (scored.length && (scored.length === 1 || scored[0]!.s > scored[1]!.s)) return scored[0]!.i;
    }
    // whole lots at the top of the band (a cut-off bid), and the issue was taking bids that day
    const fits = open.filter((i) => {
      const lot = i.priceMax && i.lotSize ? Math.round(i.priceMax * i.lotSize * 100) : 0;
      const bidding = (i.openDate ?? '') <= day && day <= (i.closeDate ?? '');
      return lot > 0 && h.amountMinor % lot === 0 && (h.state !== 'blocked' || bidding);
    });
    return fits.length === 1 ? fits[0]! : null;
  }

  /** What the bank said about a hold, made into My application. Safe to run again: it only moves forward. */
  async consider(ownerId: string, holdId: string): Promise<'matched' | 'unknown' | 'none'> {
    const h = await this.holds.get(ownerId, holdId);
    if (!h || h.purpose !== 'ipo') return 'none';
    const p = await this.access.principal(ownerId);
    if (!p || p.disabled || !p.entitlements.has('ipo')) return 'none';
    let issue: Issue | null = null;
    if (h.issueId) [issue = null] = await this.db.select().from(ipoIssues).where(eq(ipoIssues.id, h.issueId));
    issue ??= await this.match(ownerId, h);
    const amount = formatMoney(h.amountMinor);
    const where = h.accountName ? ` in ${h.accountName}` : h.last4 ? ` in ••${h.last4}` : '';
    if (!issue) {
      if (h.state !== 'blocked') return 'unknown';
      await this.notify.send({
        userId: ownerId,
        module: 'ipo',
        kind: 'pool',
        type: 'ipo.mine',
        title: `${amount} blocked for an IPO${where}`,
        body: 'ORVYN couldn’t tell which IPO it’s for. Open it and tap I applied.',
        url: '/ipo',
        ref: `${REF}${h.id}`,
        dedupeKey: `ipo:mine:${h.id}:unknown`,
      });
      return 'unknown';
    }
    if (h.issueId !== issue.id) await this.holds.setIssue(ownerId, h.id, issue.id);
    const released = h.state === 'released';
    const withdrawn =
      released && !!issue.closeDate && istDay((h.endedAt ?? h.at).toISOString()) <= issue.closeDate;
    const want: IpoDecision | null =
      h.state === 'blocked' ? 'applied' : h.state === 'used' ? 'allotted' : withdrawn ? null : 'not_allotted';
    const [had] = await this.db
      .select()
      .from(ipoDecisions)
      .where(and(eq(ipoDecisions.ownerId, ownerId), eq(ipoDecisions.issueId, issue.id)));
    const current = had?.decision ?? null;
    const forward = want === null ? current === 'applied' : RANK[want]! >= (current ? RANK[current]! : 0);
    if (want !== current && forward) await this.ipo.decide(ownerId, issue.id, want);
    const text =
      h.state === 'blocked'
        ? {
            title: `${issue.name}: your application is in`,
            body: `${amount} blocked${where}. It stays your money until allotment.`,
          }
        : h.state === 'used'
          ? { title: `${issue.name}: allotted 🎉`, body: `${amount} taken${where} for the shares.` }
          : withdrawn
            ? { title: `${issue.name}: bid withdrawn`, body: `${amount} released${where}.` }
            : { title: `${issue.name}: not allotted`, body: `${amount} released${where}. It’s free again.` };
    await this.notify.send({
      userId: ownerId,
      module: 'ipo',
      kind: 'pool',
      type: 'ipo.mine',
      ...text,
      url: `/ipo/${issue.id}`,
      ref: `${REF}${h.id}`,
      dedupeKey: `ipo:mine:${h.id}:${h.state}`,
      actions: [{ id: 'not_this', label: 'Not this IPO' }],
    });
    return 'matched';
  }

  /** "Not this IPO": the hold forgets it, the decision goes back, and it's never matched to that IPO again. */
  @OnEvent('notify.action', { async: true, promisify: true })
  async onAction(e: NotifyAction): Promise<void> {
    if (e.notification.module !== 'ipo' || !e.notification.ref?.startsWith(REF) || e.actionId !== 'not_this')
      return;
    await this.notThis(e.ownerId, e.notification.ref.slice(REF.length));
  }

  async notThis(ownerId: string, holdId: string): Promise<boolean> {
    const h = await this.holds.get(ownerId, holdId);
    if (!h?.issueId) return false;
    await this.db
      .insert(ipoAlerts)
      .values({ ownerId, issueId: h.issueId, day: 'mine', reason: `mine:no:${h.id}:${h.issueId}` })
      .onConflictDoNothing();
    await this.holds.setIssue(ownerId, h.id, null);
    await this.ipo.decide(ownerId, h.issueId, null);
    return true;
  }

  // ------------------------------------------------------------------ idle IPO cash (spec 0035 §7)

  async idleAll(today: string, hhmm: string): Promise<number> {
    if (hhmm < '10:00' || hhmm >= '21:00') return 0;
    const owners = await this.db.selectDistinct({ ownerId: ipoRounds.ownerId }).from(ipoRounds);
    let n = 0;
    for (const o of owners) n += await this.idle(o.ownerId).catch(() => 0);
    void today;
    return n;
  }

  /** Cash taken from a card for IPOs and still in the bank 3 days on: "₹30,000 is idle. Pay it back and save ₹600?" */
  async idle(ownerId: string): Promise<number> {
    const p = await this.access.principal(ownerId);
    if (!p || p.disabled || !p.entitlements.has('ipo') || !p.entitlements.has('money')) return 0;
    const cash = await this.cards.forIpos(ownerId);
    if (!cash.length) return 0;
    const [sends, holds] = await Promise.all([
      this.db
        .select()
        .from(ipoLedger)
        .where(and(eq(ipoLedger.ownerId, ownerId), eq(ipoLedger.kind, 'fund'))),
      this.holds.list(ownerId),
    ]);
    const nowIso = new Date(this.now()).toISOString();
    let sent = 0;
    for (const g of cash) {
      const since = Date.parse(g.chargedAt) - DAY;
      const used =
        sends.filter((e) => e.at.getTime() >= since).reduce((s, e) => s + e.amountMinor, 0) +
        holds.filter((h) => h.at.getTime() >= since).reduce((s, h) => s + h.amountMinor, 0);
      const idle = idleCash(g, used, nowIso);
      if (!idle) continue;
      const key = `ipo:idle:${g.id}`;
      if (await this.notify.hasKey(ownerId, key)) continue;
      await this.notify.send({
        userId: ownerId,
        module: 'ipo',
        kind: 'pool',
        type: 'ipo.idle',
        title: `${formatMoney(idle.idleMinor)} is idle. Pay it back and save ${formatMoney(idle.saveMinor)}?`,
        body: `Cash taken from ${g.payee || 'a card'} for IPOs hasn’t been sent in 3 days. Paying the card back now saves about ${formatMoney(idle.saveMinor)} a month in interest. ORVYN never pays for you.`,
        url: '/money?view=cards',
        ref: `ipo.idle:${g.id}`,
        dedupeKey: key,
      });
      sent++;
    }
    return sent;
  }
}
