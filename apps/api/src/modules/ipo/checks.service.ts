import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type ApplicationNoSet,
  type CheckState,
  type IpoCheckView,
  type IpoDecision,
  type IpoRoundChecks,
  maskPan,
  type PanSet,
  REGISTRAR_NAMES,
  REGISTRAR_PAGES,
  type Registrar,
  registrarOf,
} from '@orvyn/contracts';
import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import sodium from 'libsodium-wrappers';
import { badRequest, notFound } from '../../common/errors';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from '../../db/db.module';
import { AccessService } from '../access/access.service';
import { NotifyService } from '../notify/notify.service';
import { istDay } from './card-cost';
import {
  ipoApplications,
  ipoChecks,
  ipoDecisions,
  ipoIssues,
  ipoPartners,
  ipoPoolSettings,
  ipoRounds,
} from './ipo.schema';
import { IpoService } from './ipo.service';
import { PoolService } from './pool.service';
import { type Answer, ask, type Fetch, Session } from './registrars';

type Issue = typeof ipoIssues.$inferSelect;
type App = typeof ipoApplications.$inferSelect;

/** Applications that went in and whose result isn't known yet (or was ORVYN's own reading). */
const IN = ['applied', 'mandate', 'allotted', 'not_allotted'];
const EVERY = 2 * 3_600_000;
const DAY = 86_400_000;

/**
 * Allotment checks (spec 0035 §5, ADR-0027). From the allotment day at 18:00 IST, then every 2 hours until everyone's
 * result is known, ORVYN asks the IPO's registrar (then BSE) by PAN or application number for each person in a round,
 * me included, and fills in the results. PANs are sealed at rest with libsodium (IPO_PAN_KEY), shown masked, and
 * opened only to make the request: never logged, never stored in a check, never sent to the AI. A person kept "Vault
 * only" is never checked automatically.
 */
@Injectable()
export class ChecksService {
  private readonly log = new Logger('ipo.checks');
  private key: Uint8Array | null = null;
  now: () => number = Date.now;
  /** how registrars are reached; tests put fake registrars here */
  http: Fetch = fetch;
  gap = 1200;
  private running = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly ipo: IpoService,
    private readonly pool: PoolService,
    private readonly notify: NotifyService,
    private readonly access: AccessService,
  ) {
    const before = ipo.afterTick;
    ipo.afterTick = async (today, hhmm) => {
      await before(today, hhmm);
      await this.due(today, hhmm).catch((e: Error) => this.log.warn(`due: ${e.message}`));
    };
  }

  // ---------------------------------------------------------------- PANs, sealed

  private async k(): Promise<Uint8Array> {
    if (this.key) return this.key;
    await sodium.ready;
    if (!this.env.IPO_PAN_KEY && this.env.NODE_ENV === 'production')
      throw badRequest('pan_key', 'PANs can’t be kept on this server yet.');
    const raw = this.env.IPO_PAN_KEY
      ? sodium.from_base64(this.env.IPO_PAN_KEY, sodium.base64_variants.ORIGINAL)
      : sodium.crypto_generichash(sodium.crypto_secretbox_KEYBYTES, 'orvyn-dev-ipo-pan-key');
    if (raw.length !== sodium.crypto_secretbox_KEYBYTES)
      throw new Error('IPO_PAN_KEY must be 32 bytes (base64)');
    this.key = raw;
    return raw;
  }

  private async seal(pan: string): Promise<string> {
    const key = await this.k();
    const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
    return `v1.${sodium.to_base64(nonce)}.${sodium.to_base64(sodium.crypto_secretbox_easy(sodium.from_string(pan), nonce, key))}`;
  }

  private async open(sealed: string | null): Promise<string | null> {
    if (!sealed) return null;
    try {
      const key = await this.k();
      const [v, n, b] = sealed.split('.');
      if (v !== 'v1' || !n || !b) return null;
      return sodium.to_string(
        sodium.crypto_secretbox_open_easy(sodium.from_base64(b), sodium.from_base64(n), key),
      );
    } catch {
      return null;
    }
  }

  private async panFields(b: PanSet) {
    const set: { panEnc?: string | null; panMask?: string | null; panVaultOnly?: boolean } = {};
    if (b.vaultOnly !== undefined) set.panVaultOnly = b.vaultOnly;
    // Vault only: nothing of the PAN is kept here
    if (b.vaultOnly) {
      set.panEnc = null;
      set.panMask = null;
    } else if (b.pan !== undefined) {
      set.panEnc = b.pan ? await this.seal(b.pan) : null;
      set.panMask = b.pan ? maskPan(b.pan) : null;
    }
    return set;
  }

  async setPartnerPan(ownerId: string, partnerId: string, b: PanSet) {
    const [p] = await this.db
      .update(ipoPartners)
      .set(await this.panFields(b))
      .where(and(eq(ipoPartners.id, partnerId), eq(ipoPartners.ownerId, ownerId)))
      .returning({ id: ipoPartners.id, pan: ipoPartners.panMask, panVaultOnly: ipoPartners.panVaultOnly });
    if (!p) throw notFound();
    return p;
  }

  async setMyPan(ownerId: string, b: PanSet) {
    const set = await this.panFields(b);
    const [s] = await this.db
      .insert(ipoPoolSettings)
      .values({ ownerId, ...set })
      .onConflictDoUpdate({ target: ipoPoolSettings.ownerId, set })
      .returning({ pan: ipoPoolSettings.panMask, panVaultOnly: ipoPoolSettings.panVaultOnly });
    return s!;
  }

  async myPan(ownerId: string) {
    const [s] = await this.db
      .select({ pan: ipoPoolSettings.panMask, panVaultOnly: ipoPoolSettings.panVaultOnly })
      .from(ipoPoolSettings)
      .where(eq(ipoPoolSettings.ownerId, ownerId));
    return s ?? { pan: null, panVaultOnly: false };
  }

  async setApplicationNo(ownerId: string, appId: string, b: ApplicationNoSet) {
    const [a] = await this.db
      .update(ipoApplications)
      .set({ applicationNo: b.applicationNo })
      .where(and(eq(ipoApplications.id, appId), eq(ipoApplications.ownerId, ownerId)))
      .returning({ id: ipoApplications.id, applicationNo: ipoApplications.applicationNo });
    if (!a) throw notFound();
    return a;
  }

  // ---------------------------------------------------------------- when

  /** The registrar: the one set on the issue, else the one its details name. */
  registrar(issue: Issue): Registrar | null {
    return (issue.registrar as Registrar | null) ?? registrarOf(issue.details?.registrar?.name);
  }

  /** The allotment day at 18:00 IST, when checks start. */
  startsAt(issue: Issue): string | null {
    return issue.allotmentDate ? new Date(`${issue.allotmentDate}T18:00:00+05:30`).toISOString() : null;
  }

  /** Every 30 minutes: rounds whose allotment evening has come, with results still unknown, asked at most every 2 h. */
  async due(today: string, hhmm: string): Promise<number> {
    if (this.env.IPO_CHECKS === 'off' || this.running) return 0;
    this.running = true;
    try {
      const from = new Date(Date.parse(today) - 7 * DAY).toISOString().slice(0, 10);
      const issues = (
        await this.db
          .select()
          .from(ipoIssues)
          .where(and(gte(ipoIssues.allotmentDate, from), lte(ipoIssues.allotmentDate, today)))
      ).filter((i) => i.allotmentDate! < today || hhmm >= '18:00');
      let runs = 0;
      for (const issue of issues) {
        const rounds = await this.db.select().from(ipoRounds).where(eq(ipoRounds.issueId, issue.id));
        const owners = new Set(rounds.map((r) => r.ownerId));
        // my own application counts even without a round
        for (const d of await this.db
          .select()
          .from(ipoDecisions)
          .where(and(eq(ipoDecisions.issueId, issue.id), eq(ipoDecisions.decision, 'applied'))))
          owners.add(d.ownerId);
        for (const ownerId of owners) {
          const p = await this.access.principal(ownerId);
          if (!p || p.disabled || !p.entitlements.has('ipo')) continue;
          const pending = await this.pending(ownerId, issue);
          if (!(await this.askable(ownerId, pending)) && !(await this.meAskable(ownerId, issue))) continue;
          const last = await this.lastRun(ownerId, issue.id);
          if (last && this.now() - last.getTime() < EVERY) continue;
          await this.runIssue(ownerId, issue, today).catch((e: Error) =>
            this.log.warn(`issue ${issue.id}: ${e.message}`),
          );
          runs++;
        }
      }
      return runs;
    } finally {
      this.running = false;
    }
  }

  private async pending(ownerId: string, issue: Issue): Promise<App[]> {
    const [round] = await this.db
      .select()
      .from(ipoRounds)
      .where(and(eq(ipoRounds.ownerId, ownerId), eq(ipoRounds.issueId, issue.id)));
    if (!round) return [];
    const apps = await this.db
      .select()
      .from(ipoApplications)
      .where(and(eq(ipoApplications.roundId, round.id), inArray(ipoApplications.status, IN)));
    return apps.filter((a) => !this.settled(a, issue));
  }

  /**
   * Known for good: the registrar answered with a result, said it has no such application on a day after the allotment
   * day (on the day itself it may still be loading), or someone set the result by hand.
   */
  private settled(a: App, issue: Issue) {
    const r = a.registrarResult;
    if (r?.state === 'found') return true;
    if (r?.state === 'not_found' && this.final(r.at, issue)) return true;
    const last = a.history.at(-1);
    return (a.status === 'allotted' || a.status === 'not_allotted') && last?.by !== 'auto';
  }

  private async mePending(ownerId: string, issue: Issue) {
    const [d] = await this.db
      .select()
      .from(ipoDecisions)
      .where(and(eq(ipoDecisions.ownerId, ownerId), eq(ipoDecisions.issueId, issue.id)));
    if (d?.decision !== 'applied') return false;
    const last = await this.lastMine(ownerId, issue.id);
    if (!last) return true;
    if (last.state === 'found') return false;
    return !(last.state === 'not_found' && this.final(last.createdAt.toISOString(), issue));
  }

  private final(at: string | null, issue: Issue) {
    return !!at && !!issue.allotmentDate && istDay(at) > issue.allotmentDate;
  }

  /** Someone ORVYN can ask about: a PAN it holds (not Vault only) or an application number. */
  private async askable(ownerId: string, apps: App[]) {
    if (!apps.length) return false;
    if (apps.some((a) => a.applicationNo)) return true;
    const ps = await this.db
      .select({ panEnc: ipoPartners.panEnc, panVaultOnly: ipoPartners.panVaultOnly })
      .from(ipoPartners)
      .where(
        and(
          eq(ipoPartners.ownerId, ownerId),
          inArray(
            ipoPartners.id,
            apps.map((a) => a.partnerId),
          ),
        ),
      );
    return ps.some((p) => p.panEnc && !p.panVaultOnly);
  }

  private async meAskable(ownerId: string, issue: Issue) {
    if (!(await this.mePending(ownerId, issue))) return false;
    const [st] = await this.db.select().from(ipoPoolSettings).where(eq(ipoPoolSettings.ownerId, ownerId));
    return !!st?.panEnc && !st.panVaultOnly;
  }

  private async lastRun(ownerId: string, issueId: string): Promise<Date | null> {
    const rows = await this.db
      .select({ at: ipoChecks.createdAt })
      .from(ipoChecks)
      .where(and(eq(ipoChecks.ownerId, ownerId), eq(ipoChecks.issueId, issueId)));
    return rows.reduce<Date | null>((m, r) => (!m || r.at > m ? r.at : m), null);
  }

  private async lastMine(ownerId: string, issueId: string) {
    const rows = await this.db
      .select()
      .from(ipoChecks)
      .where(and(eq(ipoChecks.ownerId, ownerId), eq(ipoChecks.issueId, issueId)));
    const mine = rows.filter((r) => r.applicationId === null).sort((a, b) => +b.createdAt - +a.createdAt);
    return mine[0] ?? null;
  }

  // ---------------------------------------------------------------- run

  /** Check now, from the round page ("Check allotment"). Works before the evening too: the registrar decides. */
  async runRound(ownerId: string, roundId: string) {
    const [round] = await this.db
      .select()
      .from(ipoRounds)
      .where(and(eq(ipoRounds.id, roundId), eq(ipoRounds.ownerId, ownerId)));
    if (!round) throw notFound();
    const [issue] = await this.db.select().from(ipoIssues).where(eq(ipoIssues.id, round.issueId));
    await this.runIssue(ownerId, issue!, istDay(new Date(this.now()).toISOString()));
    return this.roundChecks(ownerId, roundId);
  }

  private view(a: Answer, source: IpoCheckView['source'], at: Date): IpoCheckView {
    const state: CheckState =
      a.kind === 'found'
        ? 'found'
        : a.kind === 'not_found'
          ? 'not_found'
          : a.kind === 'unreadable'
            ? 'needs_you'
            : a.kind === 'failed'
              ? 'failed'
              : 'waiting';
    return {
      state,
      by: a.kind === 'found' || a.kind === 'not_found' ? a.by : null,
      source,
      appliedShares: a.kind === 'found' ? a.applied : null,
      allottedShares: a.kind === 'found' ? a.allotted : null,
      at: at.toISOString(),
    };
  }

  private async runIssue(ownerId: string, issue: Issue, today: string) {
    const registrar = this.registrar(issue);
    const s = new Session(this.http, this.gap);
    const at = new Date(this.now());
    const news: { name: string; lots: number }[] = [];
    // BSE shows 0 allotted while bids are still being counted: a 0 from BSE counts only after the allotment day
    const trust = (r: { answer: Answer; source: string | null }): Answer =>
      r.source === 'bse' &&
      r.answer.kind === 'found' &&
      r.answer.allotted === 0 &&
      (!issue.allotmentDate || today <= issue.allotmentDate)
        ? { kind: 'not_listed' }
        : r.answer;
    const lotsOf = (shares: number, fallback: number) =>
      issue.lotSize ? Math.floor(shares / issue.lotSize) : shares > 0 ? fallback : 0;

    const apps = await this.pending(ownerId, issue);
    const partners = apps.length
      ? await this.db
          .select()
          .from(ipoPartners)
          .where(
            and(
              eq(ipoPartners.ownerId, ownerId),
              inArray(
                ipoPartners.id,
                apps.map((a) => a.partnerId),
              ),
            ),
          )
      : [];
    for (const a of apps) {
      const p = partners.find((x) => x.id === a.partnerId);
      let v: IpoCheckView;
      if (p?.panVaultOnly && !a.applicationNo)
        v = { ...this.view({ kind: 'not_listed' }, null, at), state: 'vault_only' };
      else {
        const pan = p?.panVaultOnly ? null : await this.open(p?.panEnc ?? null);
        if (!pan && !a.applicationNo) v = { ...this.view({ kind: 'not_listed' }, null, at), state: 'no_id' };
        else {
          const r = await ask(s, registrar, { pan, applicationNo: a.applicationNo, company: issue.name });
          v = this.view(trust(r), r.source, at);
        }
      }
      await this.db.insert(ipoChecks).values({
        ownerId,
        issueId: issue.id,
        applicationId: a.id,
        by: v.by,
        source: v.source,
        state: v.state,
        appliedShares: v.appliedShares,
        allottedShares: v.allottedShares,
        createdAt: at,
      });
      await this.db
        .update(ipoApplications)
        .set({ registrarResult: v, checkedAt: at })
        .where(eq(ipoApplications.id, a.id));
      if (v.state === 'found') {
        const lots = lotsOf(v.allottedShares ?? 0, a.lots);
        if (a.status !== (lots > 0 ? 'allotted' : 'not_allotted') || a.allottedLots !== lots)
          await this.pool.updateApplication(ownerId, a.id, { allottedLots: lots }, 'auto');
        news.push({ name: p?.name ?? 'Someone', lots });
      }
    }

    // me
    if (await this.mePending(ownerId, issue)) {
      const [st] = await this.db.select().from(ipoPoolSettings).where(eq(ipoPoolSettings.ownerId, ownerId));
      const pan = st?.panVaultOnly ? null : await this.open(st?.panEnc ?? null);
      let v: IpoCheckView;
      if (!pan)
        v = {
          ...this.view({ kind: 'not_listed' }, null, at),
          state: st?.panVaultOnly ? 'vault_only' : 'no_id',
        };
      else {
        const r = await ask(s, registrar, { pan, applicationNo: null, company: issue.name });
        v = this.view(trust(r), r.source, at);
      }
      await this.db.insert(ipoChecks).values({
        ownerId,
        issueId: issue.id,
        applicationId: null,
        by: v.by,
        source: v.source,
        state: v.state,
        appliedShares: v.appliedShares,
        allottedShares: v.allottedShares,
        createdAt: at,
      });
      if (v.state === 'found') {
        const lots = lotsOf(v.allottedShares ?? 0, 1);
        const want: IpoDecision = lots > 0 ? 'allotted' : 'not_allotted';
        await this.ipo.decide(ownerId, issue.id, want);
        news.push({ name: 'You', lots });
      }
    }

    if (news.length) {
      const got = news.filter((n) => n.lots > 0);
      const [round] = await this.db
        .select()
        .from(ipoRounds)
        .where(and(eq(ipoRounds.ownerId, ownerId), eq(ipoRounds.issueId, issue.id)));
      await this.notify.send({
        userId: ownerId,
        module: 'ipo',
        kind: 'pool',
        type: 'ipo.allotment',
        title: got.length
          ? `${issue.name}: ${got.length} of ${news.length} allotted 🎉`
          : `${issue.name}: none allotted this time`,
        body: got.length
          ? got
              .map((n) => `${n.name} ${n.lots} lot${n.lots === 1 ? '' : 's'}`)
              .join(', ')
              .slice(0, 300)
          : `${news.length} checked with ${registrar ? REGISTRAR_NAMES[registrar] : 'the registrar'}.`,
        url: round ? `/ipo/pool/rounds/${round.id}` : `/ipo/${issue.id}`,
        ref: `ipo.allotment:${issue.id}`,
        dedupeKey: `ipo:allotment:${issue.id}:${at.toISOString()}`,
      });
    }
    return news.length;
  }

  // ---------------------------------------------------------------- the round page

  async roundChecks(ownerId: string, roundId: string): Promise<IpoRoundChecks> {
    const [round] = await this.db
      .select()
      .from(ipoRounds)
      .where(and(eq(ipoRounds.id, roundId), eq(ipoRounds.ownerId, ownerId)));
    if (!round) throw notFound();
    const [issue] = await this.db.select().from(ipoIssues).where(eq(ipoIssues.id, round.issueId));
    const registrar = this.registrar(issue!);
    const last = await this.lastRun(ownerId, issue!.id);
    const mine = await this.lastMine(ownerId, issue!.id);
    const me = await this.myPan(ownerId);
    return {
      registrar,
      registrarName: registrar ? REGISTRAR_NAMES[registrar] : (issue!.details?.registrar?.name ?? null),
      statusPage: issue!.details?.registrar?.statusPage ?? (registrar ? REGISTRAR_PAGES[registrar] : null),
      startsAt: this.startsAt(issue!),
      lastRunAt: last?.toISOString() ?? null,
      me: {
        pan: me.pan,
        check: mine
          ? {
              state: mine.state,
              by: mine.by ?? null,
              source: (mine.source as IpoCheckView['source']) ?? null,
              appliedShares: mine.appliedShares,
              allottedShares: mine.allottedShares,
              at: mine.createdAt.toISOString(),
            }
          : null,
      },
    };
  }
}
