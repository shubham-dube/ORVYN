import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  type ApplicationStatus,
  type ApplicationUpdate,
  formatMoney,
  type IpoCategory,
  type LedgerEntryInput,
  type NewRound,
  type PartnerAction,
  type PartnerFields,
  type PartnersImport,
  type PartnerWay,
  type PlanRound,
  POOL_MESSAGE_KINDS,
  POOL_PLACEHOLDERS,
  type PoolMessageKind,
  type PoolMessageRequest,
  type PoolStage,
  type PoolTemplates,
  POOL_STAGES,
  type RosterSet,
  type SourceFields,
  STAGE_OF,
} from '@orvyn/contracts';
import { and, desc, eq, getTableColumns, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { badRequest, notFound } from '../../common/errors';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from '../../db/db.module';
import { users } from '../auth/auth.schema';
import { type NotifyAction, NotifyService } from '../notify/notify.service';
import { type MirroredEntry, PeopleService } from '../money/people.service';
import { CardsService } from '../money/cards.service';
import { HoldsService } from '../money/holds.service';
import { splitCardCost } from './card-cost';
import {
  ipoApplications,
  ipoDecisions,
  ipoIssues,
  ipoLedger,
  ipoLinks,
  ipoPartners,
  ipoPoolSettings,
  ipoRounds,
  ipoSources,
} from './ipo.schema';
import { minLots, shareOf } from './odds';

type Partner = Omit<typeof ipoPartners.$inferSelect, 'panEnc'>;
type Source = typeof ipoSources.$inferSelect;
type App = typeof ipoApplications.$inferSelect;
type Issue = typeof ipoIssues.$inferSelect;
type Entry = typeof ipoLedger.$inferSelect;

const P = (rupees: number) => Math.round(rupees * 100);
const R = (paise: number) => Math.round(paise) / 100;
/** money is with the partner, waiting on the IPO */
const BLOCKING: ApplicationStatus[] = ['applied', 'mandate'];
/** cheapest money first: your own, then family, then anything else, then cards; then by fee */
const SOURCE_ORDER = { self: 0, family: 1, other: 2, card: 3 } as const;
const LINK_DAYS = 90;
/** got a bid in */
const DID_APPLY: ApplicationStatus[] = ['applied', 'mandate', 'allotted', 'not_allotted', 'sold', 'settled'];
/** before any result: going back to one of these clears the allotment and the sale */
const BEFORE_RESULT: ApplicationStatus[] = [
  'to_ask',
  'asked',
  'planned',
  'funded',
  'applied',
  'mandate',
  'declined',
  'no_reply',
  'missed',
  'on_own',
];
/** a partner's private page shows only what is theirs to act on */
const HIDDEN_FROM_PARTNER: ApplicationStatus[] = ['to_ask', 'no_reply', 'missed', 'settled'];
/** while bidding, before they've applied, a partner can answer Yes / Can't / Applying myself, and change it */
const ANSWERABLE: ApplicationStatus[] = ['asked', 'planned', 'funded', 'declined', 'on_own'];
type By = 'owner' | 'partner' | 'auto';
type Step = { status: string; at: string; by: By };

/** ORVYN's words for each moment (spec 0018 D); the owner can rewrite any of them. */
export const DEFAULT_TEMPLATES: Record<PoolMessageKind, string> = {
  ask: 'Hi {name}! {ipo} is open till {closes}. Will you apply this time? It’s {lots} lot(s), {amount}. GMP {gmp}. {missedLast}',
  apply:
    'Hi {name}, please apply to {ipo}: {lots} lot(s) ({amount}) before {closes}. Accept the UPI mandate after. Tap here when done: {link}',
  mandate:
    'Hi {name}, your {ipo} bid is in 👍 Please approve the UPI mandate in your UPI app ({upi}) before {closes}.',
  allotment: 'Hi {name}, the {ipo} allotment is out. Did you get it? Tell me here: {link}',
  settle: 'Hi {name}, {ipo} is sold 🎉 Please send back {back}. Thank you!',
};

/** "5 pm, Wed 26 Nov" */
function closesAt(date: string | null) {
  if (!date) return 'it closes';
  const d = new Date(`${date}T00:00:00Z`);
  return `5 pm, ${d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}`;
}

/** wa.me wants the number with its country code and digits only; a 10-digit number is Indian. */
export function whatsappUrl(phone: string, text: string) {
  const digits = phone.replace(/\D/g, '').replace(/^0+/, '');
  const to = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
}

export function render(template: string, v: Record<string, string>) {
  return template
    .replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? v[k]! : m))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** A second id worked out from the first, for the entry a backer gets from the same sale. */
const idFor = (id: string) => {
  const h = createHash('sha256').update(`${id}|for`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

const WAY_ORDER: Record<PartnerWay, number> = { ready: 0, ask: 1, quiet: 2, archived: 3 };
const QUIET_REF = 'ipo.quiet:';

/** What one application is worth once it is sold (paise). */
export function outcome(a: App, issue: Pick<Issue, 'priceMax' | 'lotSize'>, partner: Pick<Partner, 'share'>) {
  const price = issue.priceMax ?? 0;
  const shares = (a.allottedLots ?? 0) * (issue.lotSize ?? 0);
  const cost = P(shares * price);
  // a gain typed in an imported sheet counts only when there's no sale with a known price to work it out from
  const gain =
    a.soldPrice !== null && price && issue.lotSize
      ? P(shares * a.soldPrice) - cost - a.saleCostsMinor
      : (a.importedGainMinor ?? null);
  const share = gain === null ? null : (a.shareMinor ?? P(shareOf(partner.share, R(gain))));
  return { shares, cost, gain, share };
}

/**
 * The IPO Pool (spec 0010 part B): the founder's partners, the sources of money, every movement between them, the
 * applications per IPO, and what each step earned or cost. Balances are always sums of the ledger (D-0010-2).
 */
@Injectable()
export class PoolService implements OnApplicationBootstrap {
  now: () => number = Date.now;
  private readonly log = new Logger('ipo.pool');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly notify: NotifyService,
    private readonly people: PeopleService,
    private readonly cards: CardsService,
    private readonly holds: HoldsService,
  ) {
    // every change to who holds what is mirrored into Money (spec 0035 §3, ADR-0026)
    const mirrored = [
      'record',
      'unrecord',
      'savePartner',
      'removeFromRound',
      'undo',
      'updateApplication',
      'setFor',
      'settle',
    ] as const;
    for (const m of mirrored) {
      const f = (this[m] as (...a: unknown[]) => Promise<unknown>).bind(this);
      (this as unknown as Record<string, unknown>)[m] = async (ownerId: string, ...rest: unknown[]) => {
        const r = await f(ownerId, ...rest);
        await this.mirror(ownerId);
        return r;
      };
    }
  }

  // ------------------------------------------------------------------ Money with people

  /**
   * What IPO knows about money with each partner, written into Money: each partner is a Money person; every journal
   * movement with them, and each sale's gain or loss, is an entry. Rebuilt whole, so it can never drift. Never
   * fails an IPO change: Money may be off for this person, and IPO's own figures don't depend on it.
   */
  async mirror(ownerId: string): Promise<void> {
    // one at a time per owner: two at once would both write the same missing entries
    const prev = this.mirroring.get(ownerId) ?? Promise.resolve();
    const next = prev.then(() => this.mirrorNow(ownerId));
    this.mirroring.set(ownerId, next);
    try {
      await next;
    } finally {
      if (this.mirroring.get(ownerId) === next) this.mirroring.delete(ownerId);
    }
  }
  private readonly mirroring = new Map<string, Promise<void>>();

  private async mirrorNow(ownerId: string): Promise<void> {
    try {
      const d = await this.everything(ownerId);
      const personOf = new Map<string, string>();
      const known = new Map((await this.people.people(ownerId)).map((x) => [x.id, x]));
      for (const p of d.partners) {
        let pid = p.personId;
        // renamed, or a new phone or UPI ID, in IPO: the same in Money
        const was = pid ? known.get(pid) : undefined;
        if (pid && was && (was.name !== p.name || was.phone !== p.phone || was.upi !== p.upi))
          await this.people.ensurePerson(ownerId, pid, { name: p.name, phone: p.phone, upi: p.upi });
        if (!pid) {
          pid = await this.people.ensurePerson(ownerId, null, {
            name: p.name,
            phone: p.phone,
            upi: p.upi,
            relation: p.relation,
          });
          if (!pid) return; // no Money for this person: nothing to mirror into
          await this.db.update(ipoPartners).set({ personId: pid }).where(eq(ipoPartners.id, p.id));
        }
        personOf.set(p.id, pid);
      }
      const sourceName = new Map(d.sources.map((s) => [s.id, s]));
      const want: MirroredEntry[] = [];
      for (const e of d.entries) {
        const personId = e.partnerId ? personOf.get(e.partnerId) : undefined;
        if (!personId) continue;
        const src = e.sourceId ? sourceName.get(e.sourceId) : undefined;
        const base = { ipoEntryId: e.id, personId, on: e.at, roundId: e.roundId, note: e.note };
        if (e.kind === 'fund')
          want.push({
            ...base,
            amountMinor: e.amountMinor,
            kind: 'sent',
            paidBy: src && src.kind !== 'self' ? src.name : '',
          });
        else if (e.kind === 'return') want.push({ ...base, amountMinor: -e.amountMinor, kind: 'received' });
        else if (e.kind === 'share')
          want.push({ ...base, amountMinor: -e.amountMinor, kind: 'settle', note: e.note || 'Their share' });
        else if (e.kind === 'adjust' && !e.sourceId)
          want.push({
            ...base,
            amountMinor: e.direction === 'in' ? e.amountMinor : -e.amountMinor,
            kind: 'adjust',
          });
      }
      const issueOf = new Map(d.rounds.map((r) => [r.id, d.issues.find((i) => i.id === r.issueId)]));
      for (const a of d.apps) {
        if (a.status !== 'sold' && a.status !== 'settled') continue;
        const partner = d.partners.find((p) => p.id === a.partnerId);
        const issue = issueOf.get(a.roundId);
        const personId = partner && personOf.get(partner.id);
        if (!partner || !issue || !personId) continue;
        const o = outcome(a, issue, partner);
        if (o.gain === null || o.gain === 0) continue;
        want.push({
          ipoEntryId: a.id,
          personId,
          amountMinor: o.gain,
          on: a.soldAt ?? a.updatedAt,
          kind: 'result',
          roundId: a.roundId,
          note: `${issue.name}: ${o.gain > 0 ? 'gain' : 'loss'}`,
        });
        // done for a backer: what's left after the applicant's share is theirs (spec 0035 §3)
        const backer = a.forPartnerId ? personOf.get(a.forPartnerId) : undefined;
        const theirs = o.gain - (o.share ?? 0);
        if (backer && theirs)
          want.push({
            ipoEntryId: idFor(a.id),
            personId: backer,
            amountMinor: -theirs,
            on: a.soldAt ?? a.updatedAt,
            kind: 'result',
            roundId: a.roundId,
            note: `${issue.name}: their ${theirs > 0 ? 'gain' : 'loss'}, with ${partner.name}`,
          });
      }
      await this.people.mirror(ownerId, want);
    } catch (err) {
      this.log.warn(`mirror into Money failed: ${(err as Error).message}`);
    }
  }

  onApplicationBootstrap(): void {
    if (this.env.PROCESS_ROLE === 'worker') return;
    void this.mirrorAll().catch((err: Error) => this.log.warn(`mirror at start failed: ${err.message}`));
  }

  /** Once at start: Money gets what IPO already knew (rows from before people existed). */
  async mirrorAll(): Promise<void> {
    const owners = await this.db.selectDistinct({ ownerId: ipoPartners.ownerId }).from(ipoPartners);
    for (const o of owners) await this.mirror(o.ownerId);
  }

  // ------------------------------------------------------------------ partners and sources

  /** Partners without their sealed PAN: it is read only by the allotment checks (spec 0035 §5). */
  partners(ownerId: string) {
    const { panEnc: _sealed, ...cols } = getTableColumns(ipoPartners);
    return this.db
      .select(cols)
      .from(ipoPartners)
      .where(eq(ipoPartners.ownerId, ownerId))
      .orderBy(ipoPartners.name);
  }

  /**
   * Partners as the People list shows them (spec 0035 §9): Ready, then Ask first, then Quiet, then Archived; each
   * with their reply record, and whether ORVYN suggests Quiet (3 asks with no reply in a row).
   */
  async partnersView(ownerId: string) {
    const d = await this.everything(ownerId);
    const recs = this.records(d);
    return [...d.partners]
      .sort((a, b) => WAY_ORDER[a.way] - WAY_ORDER[b.way] || a.name.localeCompare(b.name))
      .map((p) => {
        const record = recs.get(p.id)!;
        return { ...p, record, suggestQuiet: this.quietDue(p, record) };
      });
  }

  /** Quiet is suggested after 3 asks in a row with no reply, unless I said "not now" since the last of them. */
  private quietDue(p: Partner, r: { noReplyRun: number; lastNoReplyAt: string | null }) {
    if (p.role !== 'partner') return false;
    if (p.way !== 'ready' && p.way !== 'ask') return false;
    if (r.noReplyRun < 3) return false;
    return !p.quietAskedAt || (!!r.lastNoReplyAt && p.quietAskedAt.toISOString() < r.lastNoReplyAt);
  }

  /** One tap to agree (Quiet) or "not now" (asked again only after another no-reply). */
  async answerQuiet(ownerId: string, id: string, agree: boolean) {
    const p = await this.partner(ownerId, id);
    if (!p) throw notFound();
    await this.db
      .update(ipoPartners)
      .set(
        agree
          ? { way: 'quiet', active: true, quietAskedAt: new Date(this.now()) }
          : { quietAskedAt: new Date(this.now()) },
      )
      .where(and(eq(ipoPartners.id, id), eq(ipoPartners.ownerId, ownerId)));
    return (await this.partnersView(ownerId)).find((x) => x.id === id)!;
  }

  /** After a close: anyone who has now not replied 3 times in a row gets one suggestion to move to Quiet. */
  async suggestQuiet(ownerId: string) {
    for (const p of await this.partnersView(ownerId)) {
      if (!p.suggestQuiet) continue;
      await this.notify.send({
        userId: ownerId,
        module: 'ipo',
        kind: 'pool',
        type: 'ipo.quiet',
        title: `${p.name} hasn't replied to the last ${p.record.noReplyRun} asks`,
        body: 'Move them to Quiet? They stay at the bottom and aren’t asked automatically.',
        url: '/ipo?tab=people',
        ref: `${QUIET_REF}${p.id}`,
        dedupeKey: `ipo:quiet:${p.id}:${p.record.lastNoReplyAt ?? ''}`,
        actions: [
          { id: 'quiet', label: 'Move to Quiet' },
          { id: 'not_now', label: 'Not now' },
        ],
      });
    }
  }

  @OnEvent('notify.action', { async: true, promisify: true })
  async onQuietAction(e: NotifyAction): Promise<void> {
    const ref = e.notification.ref;
    if (e.notification.module !== 'ipo' || !ref?.startsWith(QUIET_REF)) return;
    if (e.actionId !== 'quiet' && e.actionId !== 'not_now') return;
    try {
      await this.answerQuiet(e.ownerId, ref.slice(QUIET_REF.length), e.actionId === 'quiet');
    } catch (err) {
      this.log.warn(`quiet answer failed: ${(err as Error).message}`);
    }
  }

  /** Several people at once, from the phone's contacts or a .vcf (spec 0035 §9). Same phone (last 10 digits) or, with
   * no phone, the same name: already there, skipped. */
  async importPartners(ownerId: string, b: PartnersImport) {
    const have = await this.partners(ownerId);
    const digits = (x: string) => x.replace(/\D/g, '').slice(-10);
    const phones = new Set(have.map((p) => digits(p.phone)).filter(Boolean));
    const names = new Set(have.map((p) => p.name.trim().toLowerCase()));
    const add: (typeof ipoPartners.$inferInsert)[] = [];
    let skipped = 0;
    for (const x of b.people) {
      const ph = digits(x.phone);
      if (ph ? phones.has(ph) : names.has(x.name.toLowerCase())) {
        skipped++;
        continue;
      }
      if (ph) phones.add(ph);
      names.add(x.name.toLowerCase());
      add.push({
        ownerId,
        name: x.name,
        phone: x.phone,
        way: x.way ?? b.way,
        role: x.role ?? 'partner',
        active: (x.way ?? b.way) !== 'archived',
        share: { kind: 'none', value: 0 },
      });
    }
    if (add.length) await this.db.insert(ipoPartners).values(add);
    await this.mirror(ownerId);
    return { added: add.length, skipped };
  }

  private async partner(ownerId: string, id: string) {
    const [p] = await this.db
      .select()
      .from(ipoPartners)
      .where(and(eq(ipoPartners.id, id), eq(ipoPartners.ownerId, ownerId)));
    return p ?? null;
  }

  async savePartner(ownerId: string, id: string | null, input: PartnerFields) {
    const before = id ? await this.partner(ownerId, id) : null;
    if (id && !before) throw notFound();
    // way wins; an older app only sends `active`, which archives or brings back
    const way: PartnerWay =
      input.way ?? (!input.active ? 'archived' : before && before.way !== 'archived' ? before.way : 'ask');
    const f = { ...input, way, active: way !== 'archived' };
    if (id) {
      const [r] = await this.db
        .update(ipoPartners)
        .set(f)
        .where(and(eq(ipoPartners.id, id), eq(ipoPartners.ownerId, ownerId)))
        .returning();
      if (!r) throw notFound();
      return r;
    }
    const [r] = await this.db
      .insert(ipoPartners)
      .values({ ownerId, ...f })
      .returning();
    return r!;
  }

  /** Your own money is always there; the rest you add (Brother, Dad, a credit card…). */
  async sources(ownerId: string): Promise<Source[]> {
    const rows = await this.db.select().from(ipoSources).where(eq(ipoSources.ownerId, ownerId));
    if (rows.length)
      return rows.sort((a, b) => SOURCE_ORDER[a.kind] - SOURCE_ORDER[b.kind] || a.feePct - b.feePct);
    const [me] = await this.db.insert(ipoSources).values({ ownerId, name: 'Me', kind: 'self' }).returning();
    return [me!];
  }

  async saveSource(ownerId: string, id: string | null, f: SourceFields) {
    if (id) {
      const [r] = await this.db
        .update(ipoSources)
        .set(f)
        .where(and(eq(ipoSources.id, id), eq(ipoSources.ownerId, ownerId)))
        .returning();
      if (!r) throw notFound();
      return r;
    }
    const [r] = await this.db
      .insert(ipoSources)
      .values({ ownerId, ...f })
      .returning();
    return r!;
  }

  // ------------------------------------------------------------------ the ledger

  ledger(ownerId: string, o: { partnerId?: string; sourceId?: string; roundId?: string } = {}) {
    return this.db
      .select()
      .from(ipoLedger)
      .where(
        and(
          eq(ipoLedger.ownerId, ownerId),
          ...(o.partnerId ? [eq(ipoLedger.partnerId, o.partnerId)] : []),
          ...(o.sourceId ? [eq(ipoLedger.sourceId, o.sourceId)] : []),
          ...(o.roundId ? [eq(ipoLedger.roundId, o.roundId)] : []),
        ),
      )
      .orderBy(desc(ipoLedger.at), desc(ipoLedger.createdAt));
  }

  /**
   * One movement. A fund from a card writes its cost too (the card fee, as a cost of that IPO). A fund for an
   * application moves it to "funded".
   */
  async record(ownerId: string, e: LedgerEntryInput): Promise<Entry[]> {
    const needsPartner = ['fund', 'return', 'share'].includes(e.kind) || (e.kind === 'adjust' && !e.sourceId);
    const needsSource = ['fund', 'repay'].includes(e.kind);
    if (needsPartner && !e.partnerId) throw badRequest('partner_needed', 'Pick the person.');
    if (needsSource && !e.sourceId) throw badRequest('source_needed', 'Pick where the money came from.');
    const partner = e.partnerId ? await this.partner(ownerId, e.partnerId) : null;
    if (e.partnerId && !partner) throw notFound();
    const source = e.sourceId ? (await this.sources(ownerId)).find((s) => s.id === e.sourceId) : null;
    if (e.sourceId && !source) throw notFound();
    if (e.roundId && !(await this.round(ownerId, e.roundId))) throw notFound();
    const at = e.at ? new Date(e.at) : new Date(this.now());
    const [row] = await this.db
      .insert(ipoLedger)
      .values({
        ownerId,
        at,
        kind: e.kind,
        amountMinor: P(e.amount),
        sourceId: e.sourceId,
        partnerId: e.partnerId,
        roundId: e.roundId,
        applicationId: e.applicationId,
        direction: e.direction,
        method: e.method,
        note: e.note,
      })
      .returning();
    const out = [row!];
    if (e.kind === 'fund' && source && source.feePct > 0) {
      const [fee] = await this.db
        .insert(ipoLedger)
        .values({
          ownerId,
          at,
          kind: 'cost',
          amountMinor: Math.round((P(e.amount) * source.feePct) / 100),
          sourceId: source.id,
          partnerId: e.partnerId,
          roundId: e.roundId,
          method: e.method,
          note: `${source.name} fee ${source.feePct}%`,
          forEntryId: row!.id,
        })
        .returning();
      out.push(fee!);
    }
    if (e.kind === 'fund' && e.roundId && e.partnerId) {
      // money sent means a yes: whoever was still being asked moves to "money sent"
      await this.db
        .update(ipoApplications)
        .set({
          status: 'funded',
          history: sql`${ipoApplications.history} || ${JSON.stringify([this.step('funded', 'owner')])}::jsonb`,
        })
        .where(
          and(
            eq(ipoApplications.ownerId, ownerId),
            eq(ipoApplications.roundId, e.roundId),
            eq(ipoApplications.partnerId, e.partnerId),
            inArray(ipoApplications.status, ['to_ask', 'asked', 'planned']),
          ),
        );
    }
    return out;
  }

  /** A mistake: the entry goes, with the fee it wrote. */
  async unrecord(ownerId: string, id: string): Promise<boolean> {
    const gone = await this.db
      .delete(ipoLedger)
      .where(and(eq(ipoLedger.id, id), eq(ipoLedger.ownerId, ownerId)))
      .returning();
    if (!gone.length) return false;
    await this.db.delete(ipoLedger).where(and(eq(ipoLedger.ownerId, ownerId), eq(ipoLedger.forEntryId, id)));
    return true;
  }

  // ------------------------------------------------------------------ balances (always from the ledger)

  async everything(ownerId: string) {
    const [partners, sources, entries, apps, rounds] = await Promise.all([
      this.partners(ownerId),
      this.sources(ownerId),
      this.db.select().from(ipoLedger).where(eq(ipoLedger.ownerId, ownerId)),
      this.db.select().from(ipoApplications).where(eq(ipoApplications.ownerId, ownerId)),
      this.db.select().from(ipoRounds).where(eq(ipoRounds.ownerId, ownerId)),
    ]);
    const issueIds = [...new Set(rounds.map((r) => r.issueId))];
    const issues = issueIds.length
      ? await this.db.select().from(ipoIssues).where(inArray(ipoIssues.id, issueIds))
      : [];
    const [moneyEntries, ipoCash, holds, decisions] = await Promise.all([
      this.people.entries(ownerId).catch(() => []),
      // Money may be off for this person: IPO's own figures don't depend on it
      this.cards.forIpos(ownerId).catch(() => []),
      this.holds.list(ownerId).catch(() => []),
      this.db.select().from(ipoDecisions).where(eq(ipoDecisions.ownerId, ownerId)),
    ]);
    const cardCost = splitCardCost(
      ipoCash,
      entries
        .filter((e) => e.kind === 'fund' && e.roundId)
        .map((e) => ({ roundId: e.roundId!, at: e.at.toISOString(), amountMinor: e.amountMinor })),
      rounds.map((r) => {
        const i = issues.find((x) => x.id === r.issueId);
        return {
          id: r.id,
          openDate: i?.openDate ?? null,
          closeDate: i?.closeDate ?? null,
          amountMinor: apps.filter((a) => a.roundId === r.id).reduce((s, a) => s + a.amountMinor, 0),
        };
      }),
    );
    return {
      partners,
      sources,
      entries,
      apps,
      rounds,
      issues,
      moneyEntries,
      ipoCash,
      cardCost,
      holds,
      decisions,
    };
  }

  /**
   * My own application in a round (spec 0035 §6): what I decided on the desk, and the money my bank blocked for it
   * (read from its SMS), released or used.
   */
  me(d: Awaited<ReturnType<PoolService['everything']>>, issueId: string) {
    const dec = d.decisions.find((x) => x.issueId === issueId);
    const decision = dec?.decision ?? null;
    const h = d.holds.filter((x) => x.issueId === issueId).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    return {
      decision,
      /** for the Book (spec 0035 §10) */
      allottedLots: dec?.allottedLots ?? null,
      soldPrice: dec?.soldPrice ?? null,
      hold: h
        ? {
            id: h.id,
            amountMinor: h.amountMinor,
            state: h.state as 'blocked' | 'released' | 'used',
            at: h.at.toISOString(),
            accountName: h.accountName,
            last4: h.last4,
            source: h.source,
          }
        : null,
    };
  }

  /**
   * Each partner's position with your money: cash (what came in and stayed, plus what sales made, less what is in
   * shares now), how much of it is blocked for open bids, and what is free for the next IPO.
   */
  positions(d: Awaited<ReturnType<PoolService['everything']>>, excludeRound?: string) {
    const issueOf = new Map(d.rounds.map((r) => [r.id, d.issues.find((i) => i.id === r.issueId)!]));
    return d.partners.map((p) => {
      let ledger = 0;
      // money with them that Money knows and IPO didn't write (a bank SMS answered "yes, Ravi")
      for (const e of d.moneyEntries)
        if (p.personId && e.personId === p.personId && e.tag !== 'ipo') ledger += e.amountMinor;
      for (const e of d.entries) {
        if (e.partnerId !== p.id) continue;
        if (e.kind === 'fund') ledger += e.amountMinor;
        if (e.kind === 'return' || e.kind === 'share') ledger -= e.amountMinor;
        if (e.kind === 'adjust' && !e.sourceId)
          ledger += e.direction === 'in' ? e.amountMinor : -e.amountMinor;
      }
      let realized = 0;
      let inShares = 0;
      let blocked = 0;
      let shareDue = 0;
      for (const a of d.apps) {
        // applied for by someone else with this backer's money: the profit is theirs, so I hold (or owe) it
        if (a.forPartnerId === p.id && !a.importId && (a.status === 'sold' || a.status === 'settled')) {
          const issue = issueOf.get(a.roundId);
          const by = d.partners.find((x) => x.id === a.partnerId);
          const o = issue && by ? outcome(a, issue, by) : null;
          if (o?.gain != null) realized -= o.gain - (o.share ?? 0);
        }
        // history brought in from a sheet never moves who holds what (ADR-0029)
        if (a.partnerId !== p.id || a.importId) continue;
        const issue = issueOf.get(a.roundId);
        if (!issue) continue;
        const o = outcome(a, issue, p);
        if (a.status === 'allotted') inShares += o.cost;
        if ((a.status === 'sold' || a.status === 'settled') && o.gain !== null) realized += o.gain;
        if (a.status === 'sold' && o.share) shareDue += o.share;
        if (BLOCKING.includes(a.status as ApplicationStatus) && a.roundId !== excludeRound)
          blocked += a.amountMinor;
      }
      const cash = ledger + realized - inShares;
      return {
        partnerId: p.id,
        name: p.name,
        cash,
        blocked,
        available: cash - blocked,
        inShares,
        shareDue,
      };
    });
  }

  async balances(ownerId: string) {
    const d = await this.everything(ownerId);
    const partners = this.positions(d);
    const sources = d.sources.map((s) => {
      let given = 0;
      let back = 0;
      let fees = 0;
      for (const e of d.entries) {
        if (e.sourceId !== s.id) continue;
        if (e.kind === 'fund') given += e.amountMinor;
        if (e.kind === 'repay' || e.kind === 'return') back += e.amountMinor;
        if (e.kind === 'cost') fees += e.amountMinor;
      }
      return {
        sourceId: s.id,
        name: s.name,
        kind: s.kind,
        given,
        back,
        fees,
        owed: s.repay ? Math.max(0, given - back) : 0,
      };
    });
    return { partners, sources };
  }

  // ------------------------------------------------------------------ rounds

  private async round(ownerId: string, id: string) {
    const [r] = await this.db
      .select()
      .from(ipoRounds)
      .where(and(eq(ipoRounds.id, id), eq(ipoRounds.ownerId, ownerId)));
    return r ?? null;
  }

  private async issue(id: string) {
    const [i] = await this.db.select().from(ipoIssues).where(eq(ipoIssues.id, id));
    return i ?? null;
  }

  async createRound(ownerId: string, b: NewRound) {
    const issue = await this.issue(b.issueId);
    if (!issue || (issue.privateOwnerId && issue.privateOwnerId !== ownerId)) throw notFound();
    if (!issue.priceMax || !issue.lotSize)
      throw badRequest('no_price', 'This IPO has no price or lot size yet.');
    const mine = (await this.partners(ownerId)).filter((p) => b.partnerIds.includes(p.id));
    if (mine.length !== b.partnerIds.length) throw notFound();
    let round = (
      await this.db
        .select()
        .from(ipoRounds)
        .where(and(eq(ipoRounds.ownerId, ownerId), eq(ipoRounds.issueId, issue.id)))
    )[0];
    round ??= (
      await this.db.insert(ipoRounds).values({ ownerId, issueId: issue.id, note: b.note }).returning()
    )[0]!;
    const lots = b.lots ?? minLots(b.category, issue.type, issue.priceMax, issue.lotSize);
    if (mine.length)
      await this.db
        .insert(ipoApplications)
        .values(
          mine.map((p) => ({
            ownerId,
            roundId: round.id,
            partnerId: p.id,
            category: b.category,
            lots,
            amountMinor: P(lots * issue.lotSize! * issue.priceMax!),
            status: b.status,
            history: [this.step(b.status, 'owner')],
          })),
        )
        .onConflictDoNothing();
    return this.roundView(ownerId, round.id);
  }

  /**
   * Plan it (spec 0035 §2): Ready partners go straight to Will apply, Ask-first ones to To ask, Quiet and Archived are
   * left out (they can be added by hand). Someone already in the round stays where they are.
   */
  async planRound(ownerId: string, b: PlanRound) {
    const all = (await this.partners(ownerId)).filter(
      (p) => p.role === 'partner' && p.categories.includes(b.category),
    );
    const of = (w: PartnerWay) => all.filter((p) => p.way === w).map((p) => p.id);
    const base = { issueId: b.issueId, category: b.category, lots: b.lots, note: '' };
    let view = await this.createRound(ownerId, { ...base, partnerIds: of('ready'), status: 'planned' });
    if (of('ask').length)
      view = await this.createRound(ownerId, { ...base, partnerIds: of('ask'), status: 'to_ask' });
    return view;
  }

  /**
   * Ask and tell (spec 0035 §2): one queue. Whoever will apply gets "Apply now"; whoever is still to ask gets "Ask"
   * with their link. Asking moves them to Asked.
   */
  async askRound(ownerId: string, roundId: string) {
    const view = await this.roundView(ownerId, roundId);
    const apply = view.applications
      .filter((a) => a.status === 'planned' || a.status === 'funded')
      .map((a) => a.partner.id);
    const ask = view.applications.filter((a) => a.status === 'to_ask').map((a) => a.partner.id);
    const out: (Awaited<ReturnType<PoolService['messages']>>[number] & { kind: PoolMessageKind })[] = [];
    if (apply.length)
      out.push(
        ...(await this.messages(ownerId, roundId, { partnerIds: apply, kind: 'apply' })).map((m) => ({
          ...m,
          kind: 'apply' as const,
        })),
      );
    if (ask.length)
      out.push(
        ...(await this.messages(ownerId, roundId, { partnerIds: ask, kind: 'ask' })).map((m) => ({
          ...m,
          kind: 'ask' as const,
        })),
      );
    return out;
  }

  async rounds(ownerId: string) {
    const d = await this.everything(ownerId);
    return d.rounds
      .map((r) => this.roundSummary(d, r))
      .sort((a, b) => (b.issue.openDate ?? '').localeCompare(a.issue.openDate ?? ''));
  }

  private roundSummary(d: Awaited<ReturnType<PoolService['everything']>>, r: (typeof d.rounds)[number]) {
    const issue = d.issues.find((i) => i.id === r.issueId)!;
    const apps = d.apps.filter((a) => a.roundId === r.id);
    let gain = 0;
    let shares = 0;
    for (const a of apps) {
      const p = d.partners.find((x) => x.id === a.partnerId)!;
      // a backer's profit isn't mine
      if (a.forPartnerId) continue;
      const o = outcome(a, issue, p);
      if (o.gain !== null) gain += o.gain;
      if (o.share) shares += o.share;
    }
    const costs = d.entries
      .filter((e) => e.roundId === r.id && e.kind === 'cost')
      .reduce((s, e) => s + e.amountMinor, 0);
    // its part of the cash taken from cards for IPOs (spec 0035 §7)
    const cardCost = d.cardCost.byRound.get(r.id) ?? 0;
    const count = (s: ApplicationStatus[]) =>
      apps.filter((a) => s.includes(a.status as ApplicationStatus)).length;
    return {
      id: r.id,
      note: r.note,
      issue: {
        id: issue.id,
        name: issue.name,
        status: issue.status,
        openDate: issue.openDate,
        closeDate: issue.closeDate,
        allotmentDate: issue.allotmentDate,
        listingDate: issue.listingDate,
        priceMax: issue.priceMax,
        lotSize: issue.lotSize,
        gmp: issue.gmp,
        listingPrice: issue.listingPrice,
      },
      accounts: apps.filter((a) =>
        ['will_apply', 'applied', 'mandate'].includes(STAGE_OF[a.status as ApplicationStatus]),
      ).length,
      /** the money those applications put in (spec 0035 §8, Plan the month) */
      committedMinor: apps
        .filter((a) => ['will_apply', 'applied', 'mandate'].includes(STAGE_OF[a.status as ApplicationStatus]))
        .reduce((t, a) => t + a.amountMinor, 0),
      applied: count(['applied', 'mandate', 'allotted', 'not_allotted', 'sold', 'settled']),
      allotted: apps.filter((a) => (a.allottedLots ?? 0) > 0).length,
      gainMinor: gain,
      costsMinor: costs + cardCost,
      cardCostMinor: cardCost,
      sharesMinor: shares,
      netMinor: gain - costs - cardCost - shares,
      me: this.me(d, issue.id),
    };
  }

  /** One round: each application, what each partner holds, and the plan to fund the rest. */
  async roundView(ownerId: string, id: string) {
    const d = await this.everything(ownerId);
    const r = d.rounds.find((x) => x.id === id);
    if (!r) throw notFound();
    const issue = d.issues.find((i) => i.id === r.issueId)!;
    const pos = new Map(this.positions(d, id).map((p) => [p.partnerId, p]));
    const sources = d.sources.filter((s) => s.active);
    const cheapest = sources[0] ?? null;
    const apps = d.apps
      .filter((a) => a.roundId === id)
      .map((a) => {
        const p = d.partners.find((x) => x.id === a.partnerId)!;
        const o = outcome(a, issue, p);
        const holds = pos.get(p.id)!.available;
        const funded = d.entries
          .filter((e) => e.kind === 'fund' && e.roundId === id && e.partnerId === p.id)
          .reduce((s, e) => s + e.amountMinor, 0);
        const need = ['planned', 'funded'].includes(a.status) ? Math.max(0, a.amountMinor - holds) : 0;
        return {
          id: a.id,
          partner: {
            id: p.id,
            name: p.name,
            upi: p.upi,
            phone: p.phone,
            share: p.share,
            way: p.way,
            role: p.role,
          },
          forPartner: a.forPartnerId
            ? { id: a.forPartnerId, name: d.partners.find((x) => x.id === a.forPartnerId)?.name ?? '' }
            : null,
          category: a.category,
          lots: a.lots,
          amountMinor: a.amountMinor,
          status: a.status,
          stage: STAGE_OF[a.status as ApplicationStatus] ?? 'not_asked',
          history: a.history,
          canUndo: a.history.length > 1 && a.status !== 'settled',
          reportedBy: a.reportedBy,
          applicationNo: a.applicationNo,
          /** what the registrar said last (spec 0035 §5) */
          check: a.registrarResult ?? null,
          allottedLots: a.allottedLots,
          soldPrice: a.soldPrice,
          saleCostsMinor: a.saleCostsMinor,
          holdsMinor: holds,
          fundedMinor: funded,
          needMinor: need,
          suggestion:
            need > 0 && cheapest
              ? {
                  sourceId: cheapest.id,
                  source: cheapest.name,
                  feeMinor: Math.round((need * cheapest.feePct) / 100),
                }
              : null,
          gainMinor: o.gain,
          shareMinor: o.share,
          /** what they send back after a sale: the money of yours they held for it plus the gain, less their share */
          backMinor: o.gain === null ? null : a.amountMinor + o.gain - (o.share ?? 0),
        };
      });
    const records = this.records(d, id);
    const inRound = new Map(apps.map((a) => [a.partner.id, a]));
    const roster = [...d.partners]
      .sort((a, b) => WAY_ORDER[a.way] - WAY_ORDER[b.way] || a.name.localeCompare(b.name))
      .filter((p) => (p.active && p.role === 'partner') || inRound.has(p.id))
      .map((p) => {
        const a = inRound.get(p.id);
        return {
          partner: {
            id: p.id,
            name: p.name,
            phone: p.phone,
            upi: p.upi,
            relation: p.relation,
            categories: p.categories,
            way: p.way,
          },
          applicationId: a?.id ?? null,
          status: a?.status ?? null,
          stage: a ? a.stage : null,
          record: records.get(p.id)!,
        };
      });
    return {
      ...this.roundSummary(d, r),
      applications: apps,
      roster,
      board: this.board(
        d.apps.filter((a) => a.roundId === id),
        d.partners,
      ),
      closed: !!r.closedAt,
      closesAt: issue.closeDate ? closesAt(issue.closeDate) : null,
      toSendMinor: apps.reduce((s, a) => s + a.needMinor, 0),
      feesIfCheapestMinor: apps.reduce((s, a) => s + (a.suggestion?.feeMinor ?? 0), 0),
    };
  }

  private step(status: string, by: By): Step {
    return { status, at: new Date(this.now()).toISOString(), by };
  }

  /** Counts by stage and the names behind the ones that matter at the close (spec 0018 C). */
  private board(apps: App[], partners: Partner[]) {
    const name = (a: App) => partners.find((p) => p.id === a.partnerId)?.name ?? '';
    const names = (s: ApplicationStatus[]) =>
      apps
        .filter((a) => s.includes(a.status as ApplicationStatus))
        .map(name)
        .sort((x, y) => x.localeCompare(y));
    const stages = Object.fromEntries(POOL_STAGES.map((k) => [k, 0])) as Record<PoolStage, number>;
    for (const a of apps) stages[STAGE_OF[a.status as ApplicationStatus] ?? 'not_asked']++;
    return {
      stages,
      applied: stages.applied + stages.mandate,
      mandates: stages.mandate,
      notYet: names(['to_ask', 'asked', 'planned', 'funded']),
      mandatePending: names(['applied']),
      missed: names(['missed']),
      noReply: names(['no_reply']),
      declined: names(['declined']),
      onOwn: names(['on_own']),
    };
  }

  /** Each partner's track record from the other rounds that have closed (spec 0018 B). */
  records(d: Awaited<ReturnType<PoolService['everything']>>, exceptRound?: string) {
    const closeOf = (roundId: string) => {
      const r = d.rounds.find((x) => x.id === roundId);
      return d.issues.find((i) => i.id === r?.issueId);
    };
    const created = (roundId: string) => d.rounds.find((r) => r.id === roundId)?.createdAt.getTime() ?? 0;
    const past = d.apps
      .filter((a) => a.roundId !== exceptRound && d.rounds.find((r) => r.id === a.roundId)?.closedAt)
      .sort(
        (a, b) =>
          (closeOf(a.roundId)?.closeDate ?? '').localeCompare(closeOf(b.roundId)?.closeDate ?? '') ||
          created(a.roundId) - created(b.roundId),
      );
    return new Map(
      d.partners.map((p) => {
        const mine = past.filter(
          (a) => a.partnerId === p.id && !['to_ask', 'declined', 'on_own'].includes(a.status),
        );
        const applied = mine.filter((a) => DID_APPLY.includes(a.status as ApplicationStatus)).length;
        const missedApps = mine.filter((a) => a.status === 'missed' || a.status === 'no_reply');
        const last = mine.at(-1);
        const lastMissed = missedApps.at(-1);
        // replies: every past round where they were asked; no_reply is the only "didn't answer"
        const asked = past.filter((a) => a.partnerId === p.id && a.history.some((h) => h.status === 'asked'));
        const answered = asked.filter((a) => a.status !== 'no_reply').length;
        let noReplyRun = 0;
        for (let i = asked.length - 1; i >= 0 && asked[i]!.status === 'no_reply'; i--) noReplyRun++;
        const lastNo = [...asked].reverse().find((a) => a.status === 'no_reply');
        const lastNoReplyAt = lastNo
          ? (d.rounds.find((r) => r.id === lastNo.roundId)?.closedAt?.toISOString() ?? null)
          : null;
        return [
          p.id,
          {
            applied,
            of: mine.length,
            missed: missedApps.length,
            lastMissed: lastMissed ? (closeOf(lastMissed.roundId)?.name ?? null) : null,
            /** the most recent round they were in, they missed */
            missedLast: !!last && (last.status === 'missed' || last.status === 'no_reply'),
            /** "answered 8 of 10" (spec 0035 §9) */
            asked: asked.length,
            answered,
            /** asks in a row, newest first, with no reply */
            noReplyRun,
            lastNoReplyAt,
          },
        ] as const;
      }),
    );
  }

  // ------------------------------------------------------------------ the roster (spec 0018 A)

  /** Add people to the round, or move them (one or many): any status, forward or back. */
  async setRoster(ownerId: string, roundId: string, b: RosterSet) {
    const r = await this.round(ownerId, roundId);
    if (!r) throw notFound();
    const issue = (await this.issue(r.issueId))!;
    const partners = (await this.partners(ownerId)).filter((p) => b.partnerIds.includes(p.id));
    if (partners.length !== new Set(b.partnerIds).size) throw notFound();
    const apps = await this.db
      .select()
      .from(ipoApplications)
      .where(and(eq(ipoApplications.ownerId, ownerId), eq(ipoApplications.roundId, roundId)));
    for (const p of partners) {
      const a = apps.find((x) => x.partnerId === p.id);
      const category = b.category ?? a?.category ?? (p.categories.includes('retail') ? 'retail' : 'snii');
      const lots =
        b.lots ??
        (a && !b.category ? a.lots : minLots(category, issue.type, issue.priceMax ?? 0, issue.lotSize ?? 1));
      const amountMinor = P(lots * (issue.lotSize ?? 0) * (issue.priceMax ?? 0));
      if (!a) {
        await this.db
          .insert(ipoApplications)
          .values({
            ownerId,
            roundId,
            partnerId: p.id,
            category,
            lots,
            amountMinor,
            status: b.status,
            history: [this.step(b.status, 'owner')],
            ...(b.status === 'applied' ? { appliedAt: new Date(this.now()) } : {}),
          })
          .onConflictDoNothing();
        continue;
      }
      if (a.status === 'settled' || a.status === 'sold')
        throw badRequest(
          'settled',
          `${p.name}’s ${a.status === 'sold' ? 'sale' : 'settlement'} is recorded already.`,
        );
      if (b.lots || b.category)
        await this.db
          .update(ipoApplications)
          .set({ lots, category, amountMinor })
          .where(eq(ipoApplications.id, a.id));
      if (a.status !== b.status) await this.updateApplication(ownerId, a.id, { status: b.status });
    }
    return this.roundView(ownerId, roundId);
  }

  /** Out of the round — only while nothing about them is in the ledger (D-0018-5). */
  async removeFromRound(ownerId: string, roundId: string, partnerId: string) {
    const [a] = await this.db
      .select()
      .from(ipoApplications)
      .where(
        and(
          eq(ipoApplications.ownerId, ownerId),
          eq(ipoApplications.roundId, roundId),
          eq(ipoApplications.partnerId, partnerId),
        ),
      );
    if (!a) throw notFound();
    const [money] = await this.db
      .select({ id: ipoLedger.id })
      .from(ipoLedger)
      .where(
        and(
          eq(ipoLedger.ownerId, ownerId),
          or(
            eq(ipoLedger.applicationId, a.id),
            and(eq(ipoLedger.roundId, roundId), eq(ipoLedger.partnerId, partnerId)),
          ),
        ),
      )
      .limit(1);
    if (money)
      throw badRequest('has_money', 'Money is recorded for them in this round — remove those entries first.');
    await this.db.delete(ipoApplications).where(eq(ipoApplications.id, a.id));
    return this.roundView(ownerId, roundId);
  }

  /** Back to the status before the last change. */
  async undo(ownerId: string, id: string) {
    const [a] = await this.db
      .select()
      .from(ipoApplications)
      .where(and(eq(ipoApplications.id, id), eq(ipoApplications.ownerId, ownerId)));
    if (!a) throw notFound();
    if (a.status === 'settled') throw badRequest('settled', 'A settled one stays settled.');
    if (a.history.length < 2) throw badRequest('nothing_to_undo', 'Nothing to undo.');
    const prev = a.history[a.history.length - 2]!.status as ApplicationStatus;
    await this.db
      .update(ipoApplications)
      .set({
        status: prev,
        history: a.history.slice(0, -1),
        reportedBy: 'owner',
        ...(BEFORE_RESULT.includes(prev) ? { allottedLots: null, soldPrice: null, soldAt: null } : {}),
        ...(DID_APPLY.includes(prev) ? {} : { appliedAt: null }),
      })
      .where(eq(ipoApplications.id, a.id));
    return this.roundView(ownerId, a.roundId);
  }

  /** This application is for a backer, with their money (or mine again): their profit goes to them. */
  async setFor(ownerId: string, id: string, forPartnerId: string | null) {
    const [a] = await this.db
      .select()
      .from(ipoApplications)
      .where(and(eq(ipoApplications.id, id), eq(ipoApplications.ownerId, ownerId)));
    if (!a) throw notFound();
    if (forPartnerId) {
      if (forPartnerId === a.partnerId) throw badRequest('same_person', 'Pick someone else.');
      if (!(await this.partner(ownerId, forPartnerId))) throw notFound();
    }
    await this.db.update(ipoApplications).set({ forPartnerId }).where(eq(ipoApplications.id, id));
    return this.roundView(ownerId, a.roundId);
  }

  // ------------------------------------------------------------------ messages in my words (spec 0018 D)

  async templates(ownerId: string) {
    const [row] = await this.db.select().from(ipoPoolSettings).where(eq(ipoPoolSettings.ownerId, ownerId));
    const mine = row?.templates ?? {};
    return {
      templates: Object.fromEntries(
        POOL_MESSAGE_KINDS.map((k) => [k, mine[k] || DEFAULT_TEMPLATES[k]]),
      ) as Record<PoolMessageKind, string>,
      custom: POOL_MESSAGE_KINDS.filter((k) => !!mine[k]),
      defaults: DEFAULT_TEMPLATES,
      placeholders: POOL_PLACEHOLDERS,
    };
  }

  /** A blank or null one goes back to ORVYN's words. */
  async saveTemplates(ownerId: string, t: PoolTemplates) {
    const [row] = await this.db.select().from(ipoPoolSettings).where(eq(ipoPoolSettings.ownerId, ownerId));
    const next: Record<string, string> = { ...(row?.templates ?? {}) };
    for (const k of POOL_MESSAGE_KINDS) {
      if (!(k in t)) continue;
      const v = t[k]?.trim();
      if (v && v !== DEFAULT_TEMPLATES[k]) next[k] = v;
      else delete next[k];
    }
    await this.db
      .insert(ipoPoolSettings)
      .values({ ownerId, templates: next })
      .onConflictDoUpdate({
        target: ipoPoolSettings.ownerId,
        set: { templates: next, updatedAt: new Date() },
      });
    return this.templates(ownerId);
  }

  /**
   * The message for each person, rendered here so the web and the phone send the same words, with its wa.me link.
   * Asking moves "to ask" to "asked" (and puts someone not in the round yet into it).
   */
  async messages(ownerId: string, roundId: string, b: PoolMessageRequest) {
    const view = await this.roundView(ownerId, roundId);
    const { templates } = await this.templates(ownerId);
    const template = templates[b.kind];
    const issue = (await this.issue(view.issue.id))!;
    const out: { partnerId: string; name: string; phone: string; text: string; url: string }[] = [];
    const toAsk: string[] = [];
    for (const pid of [...new Set(b.partnerIds)]) {
      const row = view.roster.find((x) => x.partner.id === pid);
      if (!row) throw notFound();
      const a = view.applications.find((x) => x.partner.id === pid);
      const lots = a?.lots ?? minLots('retail', issue.type, issue.priceMax ?? 0, issue.lotSize ?? 1);
      const link = template.includes('{link}') ? (await this.createLink(ownerId, pid)).url : '';
      const text = render(template, {
        name: row.partner.name.split(' ')[0] ?? row.partner.name,
        ipo: issue.name,
        lots: String(lots),
        amount: formatMoney(a?.amountMinor ?? P(lots * (issue.lotSize ?? 0) * (issue.priceMax ?? 0))),
        closes: closesAt(issue.closeDate),
        link,
        upi: row.partner.upi || 'your UPI app',
        gmp:
          issue.gmp !== null && issue.priceMax
            ? `₹${issue.gmp} (${Math.round((issue.gmp / issue.priceMax) * 100)}%)`
            : 'not out yet',
        back: a?.backMinor != null ? formatMoney(a.backMinor) : '',
        missedLast:
          row.record.missedLast && row.record.lastMissed
            ? `Last time ${row.record.lastMissed} slipped by, so a quick yes or no helps 🙂`
            : '',
      });
      out.push({
        partnerId: pid,
        name: row.partner.name,
        phone: row.partner.phone,
        text,
        url: whatsappUrl(row.partner.phone, text),
      });
      if (b.kind === 'ask' && (!a || a.status === 'to_ask')) toAsk.push(pid);
    }
    if (toAsk.length) await this.setRoster(ownerId, roundId, { partnerIds: toAsk, status: 'asked' });
    return out;
  }

  // ------------------------------------------------------------------ the close (spec 0018 C)

  /**
   * Bidding closes at 5 pm on the close day: whoever said yes and didn't apply missed it, whoever was asked and never
   * answered gave no reply, and the owner gets one summary. Rounds long past close quietly (no late pings).
   */
  async closeDue(today: string, hhmm: string): Promise<number> {
    const due = await this.db
      .select({ round: ipoRounds, issue: ipoIssues })
      .from(ipoRounds)
      .innerJoin(ipoIssues, eq(ipoIssues.id, ipoRounds.issueId))
      .where(
        and(
          isNull(ipoRounds.closedAt),
          hhmm >= '17:00' ? lte(ipoIssues.closeDate, today) : sql`${ipoIssues.closeDate} < ${today}`,
        ),
      );
    const stale = new Date(Date.parse(`${today}T00:00:00Z`) - 3 * 86_400_000).toISOString().slice(0, 10);
    let n = 0;
    for (const { round, issue } of due) {
      const at = new Date(this.now());
      await this.db.update(ipoRounds).set({ closedAt: at }).where(eq(ipoRounds.id, round.id));
      if ((issue.closeDate ?? '') < stale) continue;
      for (const [from, to] of [
        [['planned', 'funded'], 'missed'],
        [['asked'], 'no_reply'],
      ] as const)
        await this.db
          .update(ipoApplications)
          .set({
            status: to,
            history: sql`${ipoApplications.history} || ${JSON.stringify([this.step(to, 'auto')])}::jsonb`,
          })
          .where(and(eq(ipoApplications.roundId, round.id), inArray(ipoApplications.status, [...from])));
      const apps = await this.db.select().from(ipoApplications).where(eq(ipoApplications.roundId, round.id));
      if (!apps.some((a) => a.status !== 'to_ask')) continue;
      const partners = await this.partners(round.ownerId);
      const b = this.board(apps, partners);
      const plural = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
      const lost = [...b.missed, ...b.noReply];
      await this.notify.send({
        userId: round.ownerId,
        module: 'ipo',
        kind: 'pool',
        type: 'ipo.closed',
        title: `${issue.name} closed: ${b.applied} applied · ${plural(b.mandates, 'mandate')}${lost.length ? ` · ${lost.length} missed` : ''}`,
        body:
          [
            b.missed.length ? `Missed: ${b.missed.join(', ')}.` : '',
            b.noReply.length ? `No reply: ${b.noReply.join(', ')}.` : '',
            b.mandatePending.length ? `Mandate pending: ${b.mandatePending.join(', ')}.` : '',
          ]
            .filter(Boolean)
            .join(' ') || 'Everyone who said yes got their bid in. 🎉',
        url: `/ipo/pool/rounds/${round.id}`,
        dedupeKey: `ipo:pool:closed:${round.id}`,
      });
      await this.suggestQuiet(round.ownerId);
      n++;
    }
    return n;
  }

  async updateApplication(ownerId: string, id: string, u: ApplicationUpdate, by: By = 'owner') {
    const [a] = await this.db
      .select()
      .from(ipoApplications)
      .where(and(eq(ipoApplications.id, id), eq(ipoApplications.ownerId, ownerId)));
    if (!a) throw notFound();
    if (a.status === 'settled' && u.status && u.status !== 'settled')
      throw badRequest('settled', 'A settled one stays settled.');
    const set: Partial<App> = { reportedBy: by };
    if (u.status) set.status = u.status;
    if (
      u.status &&
      BEFORE_RESULT.includes(u.status) &&
      !BEFORE_RESULT.includes(a.status as ApplicationStatus)
    ) {
      set.allottedLots = null;
      set.soldPrice = null;
      set.soldAt = null;
    }
    if (u.status === 'applied' && !a.appliedAt) set.appliedAt = new Date(this.now());
    if (u.allottedLots !== undefined) {
      set.allottedLots = u.allottedLots;
      if (!u.status) set.status = (u.allottedLots ?? 0) > 0 ? 'allotted' : 'not_allotted';
    }
    if (u.status === 'allotted' && u.allottedLots === undefined && !a.allottedLots) set.allottedLots = a.lots;
    if (u.status === 'not_allotted') set.allottedLots = 0;
    if (u.soldPrice !== undefined) {
      set.soldPrice = u.soldPrice;
      if (u.soldPrice !== null) {
        set.status = u.status ?? 'sold';
        set.soldAt = new Date(this.now());
        if (!a.allottedLots && set.allottedLots === undefined) set.allottedLots = a.lots;
      }
    }
    if (u.saleCosts !== undefined) set.saleCostsMinor = P(u.saleCosts);
    if (u.share !== undefined) set.shareMinor = u.share === null ? null : P(u.share);
    if (set.status && set.status !== a.status) set.history = [...a.history, this.step(set.status, by)];
    const [r] = await this.db.update(ipoApplications).set(set).where(eq(ipoApplications.id, id)).returning();
    return r!;
  }

  /**
   * After a sale: the partner keeps their share (written as `share`) and either sends the rest back (`return`) or
   * keeps it as float for the next IPO. The application is settled.
   */
  async settle(
    ownerId: string,
    id: string,
    b: { returned: number; method: string; sourceId?: string | null },
  ) {
    const d = await this.everything(ownerId);
    const a = d.apps.find((x) => x.id === id);
    if (!a) throw notFound();
    if (a.status !== 'sold') throw badRequest('not_sold', 'Enter the sale first.');
    const r = d.rounds.find((x) => x.id === a.roundId)!;
    const issue = d.issues.find((i) => i.id === r.issueId)!;
    const p = d.partners.find((x) => x.id === a.partnerId)!;
    const o = outcome(a, issue, p);
    if (o.share)
      await this.record(ownerId, {
        kind: 'share',
        amount: R(o.share),
        partnerId: p.id,
        roundId: r.id,
        applicationId: a.id,
        sourceId: null,
        method: 'kept',
        note: `${p.name}'s share`,
        direction: 'in',
      });
    if (b.returned > 0)
      await this.record(ownerId, {
        kind: 'return',
        amount: b.returned,
        partnerId: p.id,
        roundId: r.id,
        applicationId: a.id,
        sourceId: b.sourceId ?? null,
        method: b.method,
        note: '',
        direction: 'in',
      });
    await this.db
      .update(ipoApplications)
      .set({
        status: 'settled',
        settledAt: new Date(this.now()),
        shareMinor: o.share,
        history: [...a.history, this.step('settled', 'owner')],
      })
      .where(eq(ipoApplications.id, a.id));
    return this.roundView(ownerId, r.id);
  }

  // ------------------------------------------------------------------ where the profit went

  async summary(ownerId: string) {
    const d = await this.everything(ownerId);
    const rounds = d.rounds.map((r) => this.roundSummary(d, r));
    const sum = (k: 'gainMinor' | 'costsMinor' | 'sharesMinor' | 'netMinor') =>
      rounds.reduce((s, r) => s + r[k], 0);
    const otherCosts = d.entries
      .filter((e) => e.kind === 'cost' && !e.roundId)
      .reduce((s, e) => s + e.amountMinor, 0);
    const pos = this.positions(d);
    const bal = await this.balances(ownerId);
    const fromMe = d.entries
      .filter((e) => e.kind === 'fund' && d.sources.find((s) => s.id === e.sourceId)?.kind === 'self')
      .reduce((s, e) => s + e.amountMinor, 0);
    const home = d.entries
      .filter((e) => e.kind === 'return' && !e.sourceId)
      .reduce((s, e) => s + e.amountMinor, 0);
    return {
      gainMinor: sum('gainMinor'),
      costsMinor: sum('costsMinor') + otherCosts + d.cardCost.unsplitMinor,
      sharesMinor: sum('sharesMinor'),
      netMinor: sum('netMinor') - otherCosts - d.cardCost.unsplitMinor,
      /** cash from cards for IPOs: what it cost, and the part no round could take yet */
      cardCostMinor: d.ipoCash.reduce((s, g) => s + g.costMinor, 0),
      cardCostUnsplitMinor: d.cardCost.unsplitMinor,
      ipoCash: d.ipoCash,
      /** money of yours with partners right now (cash), and in shares not sold yet (at cost) */
      withPartnersMinor: pos.reduce((s, p) => s + p.cash, 0),
      inSharesMinor: pos.reduce((s, p) => s + p.inShares, 0),
      sharesDueMinor: pos.reduce((s, p) => s + p.shareDue, 0),
      owedMinor: bal.sources.reduce((s, x) => s + x.owed, 0),
      fromMeMinor: fromMe,
      backHomeMinor: home,
      rounds,
      partners: pos,
      sources: bal.sources,
    };
  }

  // ------------------------------------------------------------------ for the desk: what a new IPO would cost

  /** How many accounts can bid in a category, and the card cost of topping them up to `amount` (paise). */
  async readiness(
    ownerId: string,
    category: IpoCategory,
    amountMinor: number,
    data?: Awaited<ReturnType<PoolService['everything']>>,
  ) {
    const d = data ?? (await this.everything(ownerId));
    const eligible = d.partners.filter(
      (p) => p.active && p.role === 'partner' && p.categories.includes(category),
    );
    const pos = new Map(this.positions(d).map((p) => [p.partnerId, p]));
    const cheapest = d.sources.find((s) => s.active) ?? null;
    const feeOf = (p: Partner) =>
      cheapest ? (Math.max(0, amountMinor - pos.get(p.id)!.available) * cheapest.feePct) / 100 : 0;
    const fee = eligible.reduce((t, p) => t + feeOf(p), 0);
    // Worth it (spec 0035 §8): those who'd be asked (Ready and Ask first), and Ready alone
    const side = (ps: Partner[]) => ({
      accounts: ps.length,
      cardCost: Math.round(ps.reduce((t, p) => t + feeOf(p), 0)) / 100,
      rules: ps.map((p) => p.share),
      costs: ps.map((p) => feeOf(p) / 100),
    });
    return {
      accounts: eligible.length,
      cardCostMinor: Math.round(fee),
      // Ready first, so N accounts are the ones I'd use first
      all: side([...eligible.filter((p) => p.way === 'ready'), ...eligible.filter((p) => p.way === 'ask')]),
      ready: side(eligible.filter((p) => p.way === 'ready')),
    };
  }

  // ------------------------------------------------------------------ partner links (ADR-0013)

  private static hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  async createLink(ownerId: string, partnerId: string) {
    if (!(await this.partner(ownerId, partnerId))) throw notFound();
    await this.db
      .update(ipoLinks)
      .set({ revokedAt: new Date(this.now()) })
      .where(
        and(eq(ipoLinks.partnerId, partnerId), eq(ipoLinks.ownerId, ownerId), isNull(ipoLinks.revokedAt)),
      );
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(this.now() + LINK_DAYS * 86_400_000);
    await this.db
      .insert(ipoLinks)
      .values({ ownerId, partnerId, tokenHash: PoolService.hash(token), expiresAt });
    return { url: `${this.env.WEB_URL}/p/${token}`, expiresAt: expiresAt.toISOString() };
  }

  async revokeLinks(ownerId: string, partnerId: string) {
    await this.db
      .update(ipoLinks)
      .set({ revokedAt: new Date(this.now()) })
      .where(
        and(eq(ipoLinks.partnerId, partnerId), eq(ipoLinks.ownerId, ownerId), isNull(ipoLinks.revokedAt)),
      );
  }

  private async byToken(token: string) {
    if (!/^[\w-]{20,100}$/.test(token)) return null;
    const [l] = await this.db
      .select()
      .from(ipoLinks)
      .where(
        and(
          eq(ipoLinks.tokenHash, PoolService.hash(token)),
          isNull(ipoLinks.revokedAt),
          gt(ipoLinks.expiresAt, new Date(this.now())),
        ),
      );
    if (!l) return null;
    const p = await this.partner(l.ownerId, l.partnerId);
    return p ? { link: l, partner: p } : null;
  }

  /** What a partner sees: only their own open items and what they hold. */
  async partnerPage(token: string) {
    const hit = await this.byToken(token);
    if (!hit) return null;
    const { link, partner } = hit;
    await this.db
      .update(ipoLinks)
      .set({ lastUsedAt: new Date(this.now()) })
      .where(eq(ipoLinks.id, link.id));
    const d = await this.everything(link.ownerId);
    const [owner] = await this.db.select({ name: users.name }).from(users).where(eq(users.id, link.ownerId));
    const pos = this.positions(d).find((p) => p.partnerId === partner.id)!;
    const bidding = (a: App) => {
      const r = d.rounds.find((x) => x.id === a.roundId)!;
      const s = d.issues.find((i) => i.id === r.issueId)!.status;
      return s === 'open' || s === 'upcoming';
    };
    const items = d.apps
      .filter(
        (a) =>
          a.partnerId === partner.id &&
          !HIDDEN_FROM_PARTNER.includes(a.status as ApplicationStatus) &&
          // their "can't" or "applying myself" shows only while they could still change it
          (!['declined', 'on_own'].includes(a.status) || bidding(a)),
      )
      .map((a) => {
        const r = d.rounds.find((x) => x.id === a.roundId)!;
        const issue = d.issues.find((i) => i.id === r.issueId)!;
        const o = outcome(a, issue, partner);
        return {
          id: a.id,
          ipo: issue.name,
          closeDate: issue.closeDate,
          allotmentDate: issue.allotmentDate,
          listingDate: issue.listingDate,
          price: issue.priceMax,
          lots: a.lots,
          shares: a.lots * (issue.lotSize ?? 0),
          amount: R(a.amountMinor),
          category: a.category,
          status: a.status,
          /** Yes / Can't / Applying myself can be tapped (spec 0035 §11) */
          canAnswer: ANSWERABLE.includes(a.status as ApplicationStatus) && bidding(a),
          allottedLots: a.allottedLots,
          soldPrice: a.soldPrice,
          gain: o.gain === null ? null : R(o.gain),
          /** what was sent for it, when and to which UPI ID */
          sent: (() => {
            const e = d.entries
              .filter((x) => x.kind === 'fund' && x.partnerId === partner.id && x.roundId === a.roundId)
              .sort((x, y) => y.at.getTime() - x.at.getTime());
            return e.length
              ? {
                  amount: R(e.reduce((t, x) => t + x.amountMinor, 0)),
                  at: e[0]!.at.toISOString(),
                  upi: partner.upi,
                }
              : null;
          })(),
          yourShare: o.share === null ? null : R(o.share),
          sendBack: o.gain === null ? null : R(a.amountMinor + o.gain - (o.share ?? 0)),
        };
      });
    return {
      partner: partner.name,
      owner: (owner?.name ?? '').split(' ')[0] || 'your friend',
      holds: R(pos.cash),
      blocked: R(pos.blocked),
      inShares: R(pos.inShares),
      shareRule: partner.share,
      items,
      expiresAt: link.expiresAt.toISOString(),
    };
  }

  /** A partner says what they did; the owner gets a ping. */
  async partnerAct(token: string, appId: string, act: PartnerAction) {
    const hit = await this.byToken(token);
    if (!hit) return null;
    const { link, partner } = hit;
    const [a] = await this.db
      .select()
      .from(ipoApplications)
      .where(
        and(
          eq(ipoApplications.id, appId),
          eq(ipoApplications.partnerId, partner.id),
          eq(ipoApplications.ownerId, link.ownerId),
        ),
      );
    if (!a || a.status === 'settled') return null;
    const answer = act.action === 'yes' || act.action === 'cant' || act.action === 'own';
    if (answer) {
      const r0 = await this.round(link.ownerId, a.roundId);
      const i0 = r0 ? await this.issue(r0.issueId) : null;
      if (
        !ANSWERABLE.includes(a.status as ApplicationStatus) ||
        !i0 ||
        !['open', 'upcoming'].includes(i0.status)
      )
        throw badRequest('too_late', 'This can’t be changed now. Tell them directly.');
    }
    const u: ApplicationUpdate =
      act.action === 'yes'
        ? // money already sent for this one stays sent
          { status: a.history.some((h) => h.status === 'funded') ? 'funded' : 'planned' }
        : act.action === 'cant'
          ? { status: 'declined' }
          : act.action === 'own'
            ? { status: 'on_own' }
            : act.action === 'allotted'
              ? { status: 'allotted', allottedLots: act.lots ?? a.lots }
              : act.action === 'not_allotted'
                ? { status: 'not_allotted' }
                : act.action === 'sold'
                  ? { soldPrice: act.price ?? null, ...(act.lots ? { allottedLots: act.lots } : {}) }
                  : { status: act.action as ApplicationStatus };
    if (act.action === 'sold' && !act.price) throw badRequest('price_needed', 'Enter the price you sold at.');
    await this.updateApplication(link.ownerId, a.id, u, 'partner');
    const r = await this.round(link.ownerId, a.roundId);
    const issue = r ? await this.issue(r.issueId) : null;
    const words = {
      yes: 'will apply',
      cant: 'can’t apply this time',
      own: 'is applying for themselves this time',
      applied: 'applied',
      mandate: 'accepted the UPI mandate',
      allotted: 'got an allotment 🎉',
      not_allotted: 'was not allotted',
      sold: `sold at ₹${act.price}`,
    }[act.action];
    await this.notify.send({
      userId: link.ownerId,
      module: 'ipo',
      kind: 'pool',
      type: 'ipo.partner',
      title: `${partner.name} ${words}`,
      body: issue ? `${issue.name} · ${formatMoney(a.amountMinor)}` : '',
      url: r ? `/ipo/pool/rounds/${r.id}` : '/ipo',
      dedupeKey: `ipo:pool:${a.id}:${act.action}`,
    });
    return this.partnerPage(token);
  }
}
