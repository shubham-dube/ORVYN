import { createHash, randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  type ApplyChangedRequest,
  type ApplyFill,
  type ApplyFilledRequest,
  type ApplyGo,
  type ApplyLastRequest,
  type ApplyNeed,
  type ApplyNext,
  type ApplyNextRequest,
  type ApplyPage,
  type ApplyPermit,
  type ApplyPlan,
  type ApplySentRequest,
  type ApplySettings,
  type ApplyStep,
  type ApplyStepRequest,
  type ApplyStopRequest,
  type ApplyWay,
} from '@orvyn/contracts';
import {
  asksNoAi,
  cut,
  isPromise,
  isoOf,
  legalKind,
  mayAuto,
  mayNever,
  norm,
  openUrl,
  postingApi,
  sameValue,
  type SendFacts,
  sendRules,
  workedYears,
} from '@orvyn/apply';
import { wallIn } from '@orvyn/today-parse';
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AppError } from '../../common/errors';
import { AiService } from '../ai/ai.service';
import { FillService } from '../fill/fill.service';
import { NotifyService } from '../notify/notify.service';
import { todaySettings } from '../today/today.schema';
import { allow, look, type Step } from './apply.pilot';
import { ApplyResolver, type Ctx, keyed } from './apply.resolver';
import { applyApplications, applySettings } from './apply.schema';
import { type App, ApplyStore, type Blob, logLine } from './apply.store';

export const REF = 'apply:';
const LEASE_MS = 3 * 60_000;
const PERMIT_MS = 2 * 60_000;
/** A page is planned for this long before the extension is told to ask again (Chrome stops a worker after 30 s). */
const ANSWER_MS = 15_000;
const MAX_READY = 5;
const MAX_ROUNDS = 6;
const APPLIED_DAYS = 60;
const lost = () =>
  new AppError(HttpStatus.CONFLICT, 'apply_lost', 'This application is not being filled here any more.');

export const pageSig = (p: ApplyPage) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        p.url.split(/[?#]/)[0],
        keyed(p.fields).map((x) => [x.key, x.f.type === 'file' ? '' : x.f.value.trim()]),
      ]),
    )
    .digest('base64url')
    .slice(0, 32);
/** These do not show their value the way it was given. */
const OWN_BOX = /^(file|checkbox)$/;
const roundSig = (p: ApplyPage) => `${p.url.split(/[?#]/)[0]}|${p.step}|${p.heads.slice(0, 2).join()}`;

/** The extension's half (spec 0036): what to do next, what goes in each field, and the one permit that lets it send. */
@Injectable()
export class ApplyWork {
  private readonly log = new Logger('apply');
  now: () => number = Date.now;
  answerMs = ANSWER_MS;
  /** Pages being thought about. Lost with the process: the extension sends the page again and it starts over. */
  private readonly plans = new Map<string, { at: number; p: Promise<unknown> }>();

  constructor(
    private readonly store: ApplyStore,
    private readonly resolver: ApplyResolver,
    private readonly fill: FillService,
    private readonly ai: AiService,
    private readonly notify: NotifyService,
  ) {}

  private get db() {
    return this.store.db;
  }

  // ------------------------------------------------------------------ clocks and limits

  async clock(ownerId: string, ms = this.now()) {
    const [s] = await this.db
      .select({ tz: todaySettings.timeZone })
      .from(todaySettings)
      .where(eq(todaySettings.ownerId, ownerId));
    const tz = s?.tz ?? 'Asia/Kolkata';
    const w = wallIn(new Date(ms), tz);
    const day = `${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
    return { tz, hour: w.h, day, start: new Date(ms - ((w.h * 60 + w.mi) * 60_000 + (ms % 60_000))) };
  }

  async today(ownerId: string) {
    const c = await this.clock(ownerId);
    const rows = await this.db
      .select({ company: applyApplications.company, by: applyApplications.sentBy })
      .from(applyApplications)
      .where(
        and(
          eq(applyApplications.ownerId, ownerId),
          eq(applyApplications.state, 'submitted'),
          gte(applyApplications.submittedAt, c.start),
        ),
      );
    return { ...c, sent: rows };
  }

  /** Sent by me and unchanged, one after another, newest first, on this platform. */
  async streaks(ownerId: string): Promise<Map<string, number>> {
    const rows = await this.db
      .select({
        platform: applyApplications.platform,
        changed: applyApplications.changed,
        by: applyApplications.sentBy,
      })
      .from(applyApplications)
      .where(and(eq(applyApplications.ownerId, ownerId), eq(applyApplications.state, 'submitted')))
      .orderBy(desc(applyApplications.submittedAt))
      .limit(500);
    const out = new Map<string, number>();
    const over = new Set<string>();
    for (const r of rows) {
      if (over.has(r.platform) || r.by !== 'me') continue;
      if (r.changed) over.add(r.platform);
      else out.set(r.platform, (out.get(r.platform) ?? 0) + 1);
    }
    return out;
  }

  private async sendFacts(app: App, blob: Blob): Promise<SendFacts> {
    const t = await this.today(app.ownerId);
    const answers = Object.values(blob.answers);
    const open = Object.values(blob.open);
    return {
      platform: app.platform,
      empty: open.length,
      errors: 0,
      sourceless: answers.filter((a) => a.source === 'page' && a.required).length,
      legal: open.some((q) => q.legal),
      promise: blob.noAi || Object.values(blob.answers).some((a) => isPromise(a)),
      duplicate: blob.duplicate,
      certain: !!blob.last?.submit,
      guess: !!blob.last?.guess,
      aiShort: answers.filter((a) => a.ai && !(a.ai === 'wrote' && a.long)).length,
      aiLong: answers.filter((a) => a.ai === 'wrote' && a.long).length,
      streak: (await this.streaks(app.ownerId)).get(app.platform) ?? 0,
      sentToday: t.sent.length,
      sentToCompany: app.company ? t.sent.filter((r) => norm(r.company) === norm(app.company)).length : 0,
      hour: t.hour,
    };
  }
  async rules(app: App, blob: Blob, s: ApplySettings) {
    const f = await this.sendFacts(app, blob);
    return { f, rules: sendRules(f, s) };
  }

  // ------------------------------------------------------------------ telling me

  async needs(app: App) {
    const who = app.company || new URL(app.url).hostname;
    await this.notify.send({
      userId: app.ownerId,
      module: 'apply',
      kind: 'needs',
      type: 'apply.needs',
      title: `${who} needs you`,
      body: `${app.role ? `${app.role}: ` : ''}${app.reason}`,
      url: `/apply/${app.id}`,
      dedupeKey: `${REF}${app.id}`,
      ref: `${REF}${app.id}`,
    });
  }
  hush(ownerId: string, id: string) {
    return this.notify.dismissByKey(ownerId, `${REF}${id}`);
  }

  /** Puts right what a stopped Chrome left behind: nothing is "filling" for ever, and nothing is ever sent twice. */
  async sweep(ownerId: string) {
    const now = new Date(this.now());
    const stale = await this.db
      .select({ id: applyApplications.id })
      .from(applyApplications)
      .where(
        and(
          eq(applyApplications.ownerId, ownerId),
          inArray(applyApplications.state, ['filling', 'sending']),
          lt(applyApplications.leaseUntil, now),
        ),
      );
    for (const { id } of stale) {
      const r = await this.store.change<boolean>(ownerId, id, (app, blob) => {
        if (!app.leaseUntil || app.leaseUntil >= now) return {};
        if (app.permitAt) {
          logLine(blob, 'Chrome stopped while it was being sent');
          return {
            set: {
              state: 'needs_me',
              need: 'unconfirmed',
              reason: UNSURE,
              leaseBy: null,
              leaseUntil: null,
              stops: [...app.stops, 'unconfirmed'],
            },
            out: true,
          };
        }
        if (app.state === 'sending') return { set: { leaseBy: null, leaseUntil: null } };
        return {
          set: {
            state: 'queued',
            reason: 'Chrome stopped; it goes on when Chrome is open',
            leaseBy: null,
            leaseUntil: null,
          },
        };
      });
      if (r.out) await this.needs(r.app);
    }
  }

  // ------------------------------------------------------------------ what to do next

  async next(ownerId: string, deviceId: string, req: ApplyNextRequest): Promise<ApplyNext> {
    const now = new Date(this.now());
    const s = await this.store.settings(ownerId);
    await this.db
      .insert(applySettings)
      .values({ ownerId, data: s, chromeAt: now })
      .onConflictDoUpdate({ target: applySettings.ownerId, set: { chromeAt: now } });
    await this.sweep(ownerId);
    const watch = req.open.length
      ? await this.db
          .select({ id: applyApplications.id, state: applyApplications.state, need: applyApplications.need })
          .from(applyApplications)
          .where(
            and(
              eq(applyApplications.ownerId, ownerId),
              inArray(applyApplications.id, req.open),
              inArray(applyApplications.state, ['needs_me', 'ready', 'submitted', 'skipped']),
            ),
          )
      : [];
    if (s.mode === 'paused') return { mode: s.mode, work: null, watch, again: 60 };
    const app = await this.take(ownerId, deviceId, req, s);
    const soon = await this.db
      .select({ at: applyApplications.sendAt })
      .from(applyApplications)
      .where(and(eq(applyApplications.ownerId, ownerId), eq(applyApplications.state, 'sending')))
      .orderBy(asc(applyApplications.sendAt))
      .limit(1);
    const again = soon[0]?.at
      ? Math.min(60, Math.max(1, Math.ceil((soon[0].at.getTime() - now.getTime()) / 1000)))
      : 60;
    if (!app) return { mode: s.mode, work: null, watch, again };
    const { blob } = await this.store.read(ownerId, app.id);
    const facts = (await this.fill.profile(ownerId)).facts;
    return {
      mode: s.mode,
      watch,
      again,
      work: {
        id: app.id,
        url: openUrl(app.url),
        link: app.url,
        platform: app.platform,
        state: app.state,
        signIn: app.signIn,
        makeAccounts: s.accounts === 'make',
        email: facts.find((f) => f.key === 'email')?.value ?? '',
        spent: !!app.permitAt,
        sendAt: app.sendAt?.toISOString() ?? null,
        edits: blob.edits.flatMap((k) => {
          const a = blob.answers[k];
          return a ? [{ label: a.label, type: a.type, value: a.value }] : [];
        }),
      },
    };
  }

  private async take(
    ownerId: string,
    deviceId: string,
    req: ApplyNextRequest,
    s: ApplySettings,
  ): Promise<App | null> {
    const now = new Date(this.now());
    const mine = and(eq(applyApplications.ownerId, ownerId));
    // 1. one whose time to be sent has come
    const due = await this.db
      .select()
      .from(applyApplications)
      .where(
        and(
          mine,
          eq(applyApplications.state, 'sending'),
          lt(applyApplications.sendAt, new Date(now.getTime() + 500)),
          or(
            isNull(applyApplications.leaseUntil),
            lt(applyApplications.leaseUntil, now),
            eq(applyApplications.leaseBy, deviceId),
          ),
        ),
      )
      .orderBy(asc(applyApplications.sendAt))
      .limit(1);
    if (due[0]) return this.lease(due[0], deviceId, {});
    // 2. the one this Chrome was in the middle of; another Chrome's is left alone
    const [busy] = await this.db
      .select()
      .from(applyApplications)
      .where(and(mine, eq(applyApplications.state, 'filling')))
      .limit(1);
    if (busy) return busy.leaseBy === deviceId ? this.lease(busy, deviceId, {}) : null;
    // 3. waiting ones: those whose tab is open first, then by age
    const queued = await this.db
      .select()
      .from(applyApplications)
      .where(and(mine, eq(applyApplications.state, 'queued')))
      .orderBy(asc(applyApplications.createdAt))
      .limit(300);
    if (!queued.length) return null;
    const open = new Set(req.open);
    const going = queued
      .filter((q) => open.has(q.id) || q.startedAt)
      .sort((x, y) => Number(open.has(y.id)) - Number(open.has(x.id)))[0];
    if (going) return this.lease(going, deviceId, { startedAt: going.startedAt ?? now });
    if (await this.holds(ownerId, s)) return null;
    let pick = queued[0]!;
    if (pick.platform === 'linkedin' && !(await this.linkedinOk(ownerId, s))) {
      const other = queued.find((q) => q.platform !== 'linkedin');
      if (!other) return null;
      pick = other;
    }
    return this.lease(pick, deviceId, { startedAt: now });
  }

  /** Within my daily number, and LinkedIn has shown no warning today. */
  private async linkedinOk(ownerId: string, s: ApplySettings): Promise<boolean> {
    if ((await this.linkedinToday(ownerId)) >= s.linkedinPerDay) return false;
    const { start } = await this.clock(ownerId);
    const [w] = await this.db
      .select({ id: applyApplications.id })
      .from(applyApplications)
      .where(
        and(
          eq(applyApplications.ownerId, ownerId),
          eq(applyApplications.platform, 'linkedin'),
          gte(applyApplications.startedAt, start),
          sql`${applyApplications.stops} ? 'warning'`,
        ),
      )
      .limit(1);
    return !w;
  }

  async linkedinToday(ownerId: string): Promise<number> {
    const { start } = await this.clock(ownerId);
    const [n] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(applyApplications)
      .where(
        and(
          eq(applyApplications.ownerId, ownerId),
          eq(applyApplications.platform, 'linkedin'),
          gte(applyApplications.startedAt, start),
        ),
      );
    return n?.n ?? 0;
  }

  /** Why no new link is started, in plain words; '' = nothing holds it. */
  async holds(ownerId: string, s: ApplySettings): Promise<string> {
    if (s.mode === 'paused') return 'Apply is paused';
    const p = await this.store.profile(ownerId);
    if (!p.md || !p.resumes.length) return 'It starts once your profile and a resume are in';
    const [n] = await this.db
      .select({
        ready: sql<number>`count(*) filter (where ${applyApplications.state} = 'ready')::int`,
        stuck: sql<number>`count(*) filter (where ${applyApplications.state} = 'needs_me')::int`,
      })
      .from(applyApplications)
      .where(eq(applyApplications.ownerId, ownerId));
    if ((n?.ready ?? 0) >= MAX_READY)
      return `${n!.ready} wait for your Submit; sites sign you out of tabs that wait long, so the next link starts after you send or skip one`;
    if (s.whenStuck === 'wait' && n?.stuck)
      return 'It waits for your answer before the next link (your setting)';
    return '';
  }

  private async lease(app: App, deviceId: string, set: Partial<App>): Promise<App | null> {
    const now = new Date(this.now());
    const [r] = await this.db
      .update(applyApplications)
      .set({
        ...set,
        ...(app.state === 'sending' ? {} : { state: 'filling' as const, need: null, reason: '' }),
        leaseBy: deviceId,
        leaseUntil: new Date(now.getTime() + LEASE_MS),
        updatedAt: now,
      })
      .where(
        and(
          eq(applyApplications.id, app.id),
          eq(applyApplications.ownerId, app.ownerId),
          eq(applyApplications.state, app.state),
          or(
            isNull(applyApplications.leaseUntil),
            lt(applyApplications.leaseUntil, now),
            eq(applyApplications.leaseBy, deviceId),
          ),
        ),
      )
      .returning();
    if (r) await this.store.tell(app.ownerId, app.id);
    return r ?? null;
  }

  private held(app: App, deviceId: string, states: App['state'][] = ['filling']) {
    if (!states.includes(app.state) || app.leaseBy !== deviceId) throw lost();
  }
  private until = () => new Date(this.now() + LEASE_MS);

  // ------------------------------------------------------------------ a page: what goes where

  async page(ownerId: string, deviceId: string, id: string, page: ApplyPage): Promise<ApplyPlan> {
    const { app } = await this.store.read(ownerId, id);
    this.held(app, deviceId);
    await this.db
      .update(applyApplications)
      .set({ leaseUntil: this.until() })
      .where(and(eq(applyApplications.id, id), eq(applyApplications.ownerId, ownerId)));
    return this.think(`${id}|${page.kind}|${pageSig(page)}`, () => this.plan(ownerId, deviceId, id, page));
  }

  /** Chrome cannot wait long for one answer: it is told to ask again, and the thinking goes on meanwhile. */
  private async think<T extends { pending: boolean }>(key: string, start: () => Promise<T>) {
    for (const [k, v] of this.plans) if (this.now() - v.at > 5 * 60_000) this.plans.delete(k);
    let run = this.plans.get(key) as { at: number; p: Promise<T> } | undefined;
    if (!run) {
      run = { at: this.now(), p: start() };
      run.p.catch(() => undefined);
      this.plans.set(key, run);
    }
    let timer: NodeJS.Timeout | undefined;
    try {
      const r = await Promise.race([
        run.p,
        new Promise<{ pending: true }>(
          (ok) => (timer = setTimeout(() => ok({ pending: true }), this.answerMs)),
        ),
      ]);
      if (!r.pending) this.plans.delete(key);
      return r as T;
    } catch (e) {
      this.plans.delete(key);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  async context(ownerId: string, app: App, blob: Blob): Promise<Ctx> {
    const [settings, profile, fill, bank, clock, sent] = await Promise.all([
      this.store.settings(ownerId),
      this.store.profile(ownerId),
      this.fill.profile(ownerId),
      this.store.bank(ownerId),
      this.clock(ownerId),
      this.db
        .selectDistinct({ company: applyApplications.company })
        .from(applyApplications)
        .where(
          and(
            eq(applyApplications.ownerId, ownerId),
            eq(applyApplications.state, 'submitted'),
            ne(applyApplications.id, app.id),
          ),
        )
        .limit(500),
    ]);
    const fact = (k: string) => fill.facts.find((f) => f.key === k)?.value ?? '';
    const sections = this.store.sections(profile);
    const years = workedYears(sections, clock.day);
    const notice = /immediate|\bnow\b|\b0 days/i.test(profile.prefs.notice)
      ? 0
      : /(\d+)\s*(day|week|month)/i.exec(profile.prefs.notice || fact('notice_period'));
    return {
      ownerId,
      app,
      blob,
      settings,
      profile,
      sections,
      facts: fill.facts,
      bank,
      life: {
        home: isoOf(fact('country')) || isoOf(fact('nationality')),
        lands: profile.prefs.workCountries,
        job: { country: app.country, company: app.company },
        born: fact('date_of_birth'),
        grown: years !== null || !!fact('graduation_year') || !!fact('highest_degree'),
        years,
        applied: sent.map((x) => x.company).filter(Boolean),
        employers: profile.employers,
        name: fact('full_name') || [fact('first_name'), fact('last_name')].filter(Boolean).join(' '),
        notice:
          typeof notice === 'number'
            ? notice
            : notice
              ? Number(notice[1]) * { d: 1, w: 7, m: 30 }[notice[2]![0]!.toLowerCase() as 'd' | 'w' | 'm']
              : null,
        today: clock.day,
      },
    };
  }

  private async plan(ownerId: string, deviceId: string, id: string, page: ApplyPage): Promise<ApplyPlan> {
    const from = new Date();
    // 1. the job itself, read once
    const posting = page.kind === 'form' ? await this.posting(ownerId, id, page.url) : '';
    let { app, blob } = await this.store.change(
      ownerId,
      id,
      (a, b) => {
        this.held(a, deviceId);
        if (!b.job.read && page.text && !b.job.text.includes(page.text.slice(0, 400)))
          b.job.text = `${b.job.text}\n\n${page.text}`.trim().slice(0, 24_000);
        if (posting && !b.job.read) b.job.text = `${posting}\n\n${b.job.text}`.slice(0, 24_000);
        if (/^(form|job)$/.test(page.kind) && (asksNoAi(page.text) || page.fields.some((f) => isPromise(f))))
          b.noAi = true;
        const sig = roundSig(page);
        if (page.fields.length) b.round = { sig, n: b.round.sig === sig ? b.round.n + 1 : 1 };
        return { set: { step: page.step.slice(0, 80) || a.step } };
      },
      true,
    );
    let c = await this.context(ownerId, app, blob);
    if (!blob.job.read && (page.kind === 'form' || blob.job.text.length > 1500)) {
      const j = await this.resolver.job(c, page.title);
      const guess = guessJob(page, app);
      const company = j?.company.trim() || app.company || guess.company;
      const role = j?.role.trim() || app.role || guess.role;
      const twice = await this.applied(ownerId, id, company, role);
      const titles = new Map(c.sections.map((s) => [s.id, s.title]));
      ({ app, blob } = await this.store.change(ownerId, id, (_a, b) => {
        b.job.read = true;
        b.duplicate = twice;
        b.job.wants = (j?.needs ?? []).map((n) => ({
          need: n.need,
          have: (n.section && titles.get(n.section)) || null,
        }));
        logLine(b, `Read the job: ${role || 'no title found'}${company ? ` at ${company}` : ''}`);
        return {
          set: {
            company: company.slice(0, 200),
            role: role.slice(0, 200),
            location: (j?.location ?? '').slice(0, 200),
            country: /^[A-Za-z]{2}$/.test(j?.country ?? '')
              ? j!.country!.toUpperCase().replace('UK', 'GB')
              : '',
          },
        };
      }));
      c = { ...c, app, blob };
    }
    // 2. each field
    const r = await this.resolver.resolve(c, page.fields);
    const cost = await this.ai.cost(ownerId, 'apply.', from);
    const on = new Map(keyed(page.fields).map((x) => [x.key, x.f]));
    const fills: ApplyFill[] = [];
    await this.store.change(ownerId, id, (a, b) => {
      this.held(a, deviceId);
      for (const [k, ans] of Object.entries(r.answers)) {
        // what I said meanwhile wins
        if (b.answers[k]?.source !== 'you') b.answers[k] = ans;
        const use = b.answers[k]!;
        const f = on.get(k)!;
        delete b.open[k];
        const shown = f.value;
        if (use.source === 'page' || (shown && sameValue(f, shown, use.value)) || (use.file && shown)) {
          use.done = true;
          continue;
        }
        fills.push({
          id: f.id,
          key: k,
          label: f.label,
          value: use.value,
          ...(use.hint ? { hint: use.hint } : {}),
          ...(use.also ? { also: use.also } : {}),
          ...(f.type === 'multi' ? { values: use.value.split(' | ') } : {}),
          ...(use.decline ? { decline: true } : {}),
          ...(use.file ? { file: use.file } : {}),
        });
      }
      for (const [k, q] of Object.entries(r.open)) if (!b.answers[k]?.value) b.open[k] = q;
      for (const k of r.look) fills.push({ id: on.get(k)!.id, key: k, label: on.get(k)!.label, value: '' });
      return { set: { aiUsd: a.aiUsd + cost } };
    });
    for (const u of new Set(r.usedBank)) await this.store.used(ownerId, u);
    return { pending: false, stop: null, fills };
  }

  /** A bare Greenhouse form: its public posting, so the answers follow the job. Only the job's number is sent. */
  private async posting(ownerId: string, id: string, url: string): Promise<string> {
    const api = postingApi(url);
    if (!api || (await this.store.read(ownerId, id)).blob.job.read) return '';
    try {
      const r = await fetch(api, { signal: AbortSignal.timeout(8000), redirect: 'error' });
      if (!r.ok) return '';
      const j = z
        .object({
          title: z.string().default(''),
          company_name: z.string().nullish(),
          location: z.object({ name: z.string().nullish() }).nullish(),
          content: z.string().default(''),
        })
        .parse(await r.json());
      const plain = j.content
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&(amp;)?(nbsp|#160);/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&rsquo;/g, "'")
        .replace(/\s+/g, ' ');
      return `${j.title}${j.company_name ? ` at ${j.company_name}` : ''}\nLocation: ${j.location?.name ?? 'not said'}\n${plain}`.slice(
        0,
        16_000,
      );
    } catch {
      return '';
    }
  }

  private async applied(ownerId: string, id: string, company: string, role: string): Promise<string | null> {
    if (!company || !role) return null;
    const rows = await this.db
      .select({
        company: applyApplications.company,
        role: applyApplications.role,
        at: applyApplications.submittedAt,
      })
      .from(applyApplications)
      .where(
        and(
          eq(applyApplications.ownerId, ownerId),
          ne(applyApplications.id, id),
          eq(applyApplications.state, 'submitted'),
          gte(applyApplications.submittedAt, new Date(this.now() - APPLIED_DAYS * 86_400_000)),
        ),
      );
    const hit = rows.find((r) => norm(r.company) === norm(company) && norm(r.role) === norm(role));
    return hit ? `You applied for this role at ${company} on ${hit.at!.toISOString().slice(0, 10)}` : null;
  }

  /** What the page took. Decides: again, a question for me, or Next. */
  async filled(ownerId: string, deviceId: string, id: string, req: ApplyFilledRequest): Promise<ApplyGo> {
    const r = await this.store.change<ApplyGo & { ask: boolean }>(ownerId, id, (app, b) => {
      this.held(app, deviceId);
      for (const x of req.results) {
        if (x.options.length) b.options[x.key] = x.options.slice(0, 400);
        const a = b.answers[x.key];
        if (!a) continue;
        if (x.ok) {
          a.done = true;
          if (x.value && (a.decline || a.options.length || b.options[x.key])) a.value = x.value;
        } else {
          b.tries[x.key] = (b.tries[x.key] ?? 0) + 1;
          a.done = false;
          logLine(b, `“${cut(a.label, 60)}”: ${x.why || 'the page did not take it'}`);
        }
      }
      const on = keyed(req.page.fields);
      const here = new Map(on.map((x) => [x.key, x.f]));
      // a question the page no longer has, or that is answered there, is no question
      for (const k of Object.keys(b.open)) if (!here.get(k) || here.get(k)!.value) delete b.open[k];
      let more = false;
      const pilot: NonNullable<ApplyGo['pilot']> = [];
      const looked = new Set(req.results.map((x) => x.key));
      for (const { key, f } of on) {
        if (!f.required && !f.value && looked.has(key) && b.answers[key]?.value && !OWN_BOX.test(f.type)) {
          // the page let it go again: once more, then it is empty, and I am not told it is filled
          const a = b.answers[key];
          if (a.done) b.tries[key] = (b.tries[key] ?? 0) + 1;
          a.done = false;
          if (b.round.n < MAX_ROUNDS && b.tries[key]! < 2) more = true;
          else {
            delete b.answers[key];
            logLine(b, `“${cut(a.label, 60)}” stays empty: the page did not keep “${cut(a.value, 60)}”`);
          }
          continue;
        }
        if (!f.required || f.value || b.open[key]) continue;
        const a = b.answers[key];
        // some pages take a file and draw a new, empty box
        if (a?.done && f.type === 'file') continue;
        // the pilot saw it on the page, though the hand cannot read it there
        if (a?.done && b.piloted?.includes(key)) continue;
        const tried = b.tries[key] ?? 0;
        if (b.round.n < MAX_ROUNDS && tried < 2 && (!a?.done || !looked.has(key))) {
          more = true;
          continue;
        }
        // the page would not take it from the hand: once by looking, with mouse and keyboard
        if (a?.value && !a.file && !b.piloted?.includes(key) && pilot.length < 6) {
          b.piloted = [...(b.piloted ?? []), key];
          pilot.push({ key, label: f.label, value: a.value });
          continue;
        }
        const legal = legalKind(f);
        b.open[key] = {
          key,
          label: f.label,
          type: f.type,
          options: (f.options.length ? f.options : (b.options[key] ?? [])).slice(0, 200),
          why: a?.value ? `The page did not take “${a.value.slice(0, 80)}”` : 'It is still empty',
          legal,
          canWrite: false,
        };
      }
      if (more) return { set: { leaseUntil: this.until() }, out: { go: false, more: true, ask: false } };
      if (pilot.length)
        return { set: { leaseUntil: this.until() }, out: { go: false, more: true, pilot, ask: false } };
      const open = Object.values(b.open);
      if (!open.length)
        return { set: { leaseUntil: this.until() }, out: { go: true, more: false, ask: false } };
      const need: ApplyNeed = open.some((q) => isPromise(q))
        ? 'promise'
        : open.every((q) => q.legal)
          ? 'legal'
          : 'question';
      const reason = open.length === 1 ? `“${cut(open[0]!.label, 120)}”` : `${open.length} questions`;
      logLine(b, `Asked you: ${open.map((q) => cut(q.label, 60)).join(' · ')}`);
      return {
        set: {
          state: 'needs_me',
          need,
          reason,
          asked: app.asked + open.length,
          stops: [...app.stops, need],
          leaseBy: null,
          leaseUntil: null,
        },
        out: { go: false, more: false, ask: true },
      };
    });
    if (r.out.ask) await this.needs(r.app);
    return { go: r.out.go, more: r.out.more, ...(r.out.pilot ? { pilot: r.out.pilot } : {}) };
  }

  /** The last page is reached: ready for me, or counting down to be sent by my rules. */
  async last(
    ownerId: string,
    deviceId: string,
    id: string,
    req: ApplyLastRequest,
  ): Promise<{ state: App['state'] }> {
    const s = await this.store.settings(ownerId);
    const errors = req.page.fields.filter((f) => f.invalid).length;
    const empty = keyed(req.page.fields).filter((x) => x.f.required && !x.f.value);
    const r = await this.store.change<{ auto: boolean; rules: string }>(ownerId, id, async (app, b) => {
      this.held(app, deviceId);
      b.last = { sig: pageSig(req.page), submit: req.submit, guess: req.guess };
      b.edits = [];
      const said = b.approved;
      b.approved = null;
      const missing = empty.filter((x) => !(x.f.type === 'file' && b.answers[x.key]?.done));
      const { rules } = await this.rules(app, b, s);
      // I (or my rules) said Submit already and the site refused it: what it marked is put right, so it goes again
      const again = !!said && s.mode !== 'paused' && !!req.submit;
      const auto = !errors && !missing.length && !app.permitAt && (again || mayAuto(rules, s));
      const by = again ? said : ('rules' as const);
      logLine(
        b,
        auto
          ? again
            ? `The site’s complaint is put right; it is sent again in ${s.waitSec} s`
            : `Every rule passed; it is sent in ${s.waitSec} s`
          : 'Ready: it waits for your Submit',
      );
      return {
        set: {
          state: auto ? 'sending' : 'ready',
          need: null,
          reason:
            errors || missing.length
              ? 'Look at the tab: the site marks something on the last page'
              : app.permitAt
                ? 'Submit was pressed once already: press it yourself in the tab'
                : '',
          sentBy: auto ? by : null,
          sendAt: auto ? new Date(this.now() + s.waitSec * 1000) : null,
          leaseBy: null,
          leaseUntil: null,
        },
        out: {
          auto,
          rules: rules
            .filter((x) => !x.ok)
            .map((x) => x.text)
            .join(' · '),
        },
      };
    });
    const { app } = r;
    const type = r.out.auto ? 'apply.sending' : 'apply.ready';
    const who = `${app.role || 'Application'}${app.company ? ` at ${app.company}` : ''}`;
    await this.notify.send({
      userId: ownerId,
      module: 'apply',
      kind: r.out.auto ? 'sending' : 'ready',
      type,
      title: r.out.auto ? `Sending in ${s.waitSec} s: ${who}` : `Ready: ${who}`,
      body: r.out.auto
        ? 'Every rule passed. Press Stop to keep it.'
        : r.out.rules || 'Everything is filled. Read it and press Submit.',
      url: `/apply/${id}`,
      dedupeKey: `${REF}${id}`,
      ref: `${REF}${id}`,
      ...(r.out.auto ? { priority: 'high' as const, actions: [{ id: 'stop', label: 'Stop' }] } : {}),
    });
    return { state: app.state };
  }

  // ------------------------------------------------------------------ the one way to send

  async permit(ownerId: string, deviceId: string, id: string, page: ApplyPage): Promise<ApplyPermit> {
    const s = await this.store.settings(ownerId);
    const now = this.now();
    const sig = pageSig(page);
    const r = await this.store.change<ApplyPermit>(ownerId, id, async (app, b) => {
      this.held(app, deviceId, ['sending']);
      const back = (reason: string, set: Partial<App> = {}) => {
        logLine(b, `Not sent: ${reason}`);
        return {
          set: {
            state: 'ready' as const,
            reason,
            sendAt: null,
            sentBy: null,
            leaseBy: null,
            leaseUntil: null,
            ...set,
          },
          out: { permit: null, reason } as ApplyPermit,
        };
      };
      if (app.permitAt) return back('Submit was pressed once already: press it yourself in the tab');
      if (s.mode === 'paused') return back('Apply is paused');
      if (!app.sendAt || app.sendAt.getTime() > now + 500)
        return { out: { permit: null, reason: 'It is not time yet' } };
      const { f, rules } = await this.rules(app, b, s);
      const never = mayNever(f);
      if (never) return back(never);
      if (app.sentBy === 'rules' && !mayAuto(rules, s))
        return back(rules.find((x) => !x.ok)?.text ?? 'You changed the mode');
      if (!b.last || b.last.sig !== sig)
        return back('The page changed since it was read: look at it and press Submit again');
      logLine(b, 'Submit is pressed');
      return {
        set: { permitAt: new Date(now), leaseUntil: new Date(now + PERMIT_MS) },
        out: { permit: randomUUID(), until: new Date(now + PERMIT_MS).toISOString() },
      };
    });
    return r.out;
  }

  async sent(ownerId: string, id: string, req: ApplySentRequest): Promise<{ ok: true }> {
    const r = await this.store.change<'done' | 'unsure' | 'back' | ''>(ownerId, id, (app, b) => {
      if (app.state === 'submitted') {
        if (req.confirmed && !app.confirmed) return { set: { confirmed: true }, out: '' };
        return { out: '' };
      }
      const free = { leaseBy: null, leaseUntil: null, sendAt: null };
      if (!req.byMe && !app.permitAt) throw lost();
      if (!req.pressed) {
        logLine(b, `Submit was not pressed: ${req.says || 'the page had changed'}`);
        return {
          set: {
            ...free,
            state: 'ready',
            permitAt: null,
            sentBy: null,
            reason: req.says || 'The page changed before Submit',
          },
          out: 'back',
        };
      }
      b.says = req.says;
      // still the form, with what is wrong shown on it: it was not taken, so nothing can be sent twice
      if (!req.confirmed && req.refused && (b.refused ?? 0) < 2) {
        b.refused = (b.refused ?? 0) + 1;
        b.approved = app.sentBy ?? 'me';
        b.round = { sig: '', n: 0 };
        logLine(b, `The site did not take it: ${req.says || 'it marks something'}. It is put right`);
        return {
          set: {
            ...free,
            state: 'queued',
            need: null,
            permitAt: null,
            reason: 'Putting right what the site marked',
          },
          out: '',
        };
      }
      if (!req.confirmed) {
        logLine(b, 'Submit was pressed; the site did not confirm');
        return {
          set: {
            ...free,
            state: 'needs_me',
            need: 'unconfirmed',
            reason: UNSURE,
            stops: [...app.stops, 'unconfirmed'],
          },
          out: 'unsure',
        };
      }
      b.open = {};
      logLine(b, req.byMe ? 'You sent it' : 'Sent; the site confirmed it');
      return {
        set: {
          ...free,
          state: 'submitted',
          need: null,
          reason: '',
          confirmed: true,
          submittedAt: new Date(this.now()),
          sentBy: req.byMe ? 'me' : (app.sentBy ?? 'me'),
        },
        out: 'done',
      };
    });
    if (r.out === 'done') await this.hush(ownerId, id);
    if (r.out === 'unsure') await this.needs(r.app);
    return { ok: true };
  }

  async stop(ownerId: string, deviceId: string, id: string, req: ApplyStopRequest): Promise<{ ok: true }> {
    const r = await this.store.change(ownerId, id, (app, b) => {
      // a waiting tab that was closed is told by the Chrome that had it, without a lease
      if (!(req.need === 'tab' && ['ready', 'needs_me'].includes(app.state)))
        this.held(app, deviceId, ['filling', 'sending']);
      logLine(b, req.reason);
      const free = { leaseBy: null, leaseUntil: null, sendAt: null };
      if (req.skipped) return { set: { ...free, state: 'skipped', need: null, reason: req.reason } };
      const open = Object.values(b.open);
      const asks = open.length > 0 && ['stuck', 'unknown'].includes(req.need ?? 'stuck');
      const need =
        app.permitAt && app.state === 'sending' ? 'unconfirmed' : asks ? 'question' : (req.need ?? 'stuck');
      return {
        set: {
          ...free,
          state: 'needs_me',
          need,
          reason:
            need === 'unconfirmed'
              ? UNSURE
              : asks
                ? open.length === 1
                  ? `“${cut(open[0]!.label, 120)}”`
                  : `${open.length} questions`
                : req.reason,
          stops: [...app.stops, need],
        },
      };
    });
    if (r.app.state === 'needs_me' && req.need !== 'tab') await this.needs(r.app);
    return { ok: true };
  }

  /** I typed in the waiting tab myself: what I changed is mine, and is learned like any answer. */
  async changed(
    ownerId: string,
    id: string,
    req: ApplyChangedRequest,
  ): Promise<{ label: string; value: string; company: string; country: string }[]> {
    const r = await this.store.change<{ label: string; value: string }[]>(ownerId, id, (app, b) => {
      if (!['ready', 'needs_me'].includes(app.state)) return { out: [] };
      const out: { label: string; value: string }[] = [];
      let fixed = 0;
      for (const { key, f } of keyed(req.page.fields)) {
        if (!f.value || f.type === 'file') continue;
        const a = b.answers[key];
        if (a?.done && sameValue(f, f.value, a.value)) continue;
        const q = b.open[key];
        if (!a && !q) continue;
        if (a?.done) fixed++;
        b.answers[key] = {
          key,
          label: f.label,
          type: f.type,
          options: a?.options ?? q?.options ?? [],
          value: f.value,
          source: 'you',
          from: 'You typed it in the tab',
          ai: null,
          long: a?.long ?? false,
          refs: [],
          required: f.required,
          edited: !!a?.done,
          done: true,
          max: f.max,
        };
        delete b.open[key];
        if (!legalKind(f) && !isPromise(f)) out.push({ label: f.label, value: f.value });
      }
      if (b.last) b.last.sig = pageSig(req.page);
      // I answered everything it asked, in the tab itself: it goes on
      const on =
        app.state === 'needs_me' &&
        ['question', 'legal', 'promise'].includes(app.need ?? '') &&
        !Object.keys(b.open).length;
      if (on) b.round = { sig: '', n: 0 };
      return {
        set: {
          changed: app.changed + fixed,
          ...(on ? { state: 'queued' as const, need: null, reason: 'Goes on in Chrome' } : {}),
        },
        out,
      };
    });
    return r.out.map((x) => ({ ...x, company: r.app.company, country: r.app.country }));
  }

  // ------------------------------------------------------------------ a page nobody wrote a rule for

  /** One look at the page, one step (the pilot). */
  async step(ownerId: string, deviceId: string, id: string, req: ApplyStepRequest): Promise<ApplyStep> {
    const { app } = await this.store.read(ownerId, id);
    this.held(app, deviceId, ['filling', 'sending']);
    if (app.state === 'filling')
      await this.db
        .update(applyApplications)
        .set({ leaseUntil: this.until() })
        .where(and(eq(applyApplications.id, id), eq(applyApplications.ownerId, ownerId)));
    return this.think(`${id}|step|${req.turn}`, () => this.pilot(ownerId, app, req));
  }
  private async pilot(ownerId: string, app: App, req: ApplyStepRequest): Promise<ApplyStep> {
    const from = new Date();
    const { blob } = await this.store.read(ownerId, app.id);
    const c = await this.context(ownerId, app, blob);
    let r: Step;
    try {
      // a busy model is asked once more: giving up costs far more than a second look
      const l = await look(this.ai, ownerId, req, app).catch((e: Error) => {
        if (/^Ai(Paused|Off)$/.test(e.constructor.name)) throw e;
        this.log.warn(`pilot, again: ${e.name} ${e.message.slice(0, 200)}`);
        return look(this.ai, ownerId, req, app);
      });
      r = await allow(l, req, c.settings, async (question, type, options) => {
        const f = {
          id: 'pilot',
          label: question.slice(0, 600),
          type,
          widget: type === 'text' ? 'text' : 'native',
          options,
          required: true,
          invalid: false,
          max: 0,
          value: '',
        };
        const got = await this.resolver.resolve(c, [f]);
        const [key, a] = Object.entries(got.answers)[0] ?? [];
        if (!key || !a?.value || a.file) {
          // told apart from being stuck: this one waits for my answer
          if (Object.keys(got.open).length)
            await this.store.change(ownerId, app.id, (_x, b) => {
              Object.assign(b.open, got.open);
              return {};
            });
          return null;
        }
        await this.store.change(ownerId, app.id, (_x, b) => {
          b.answers[key] = { ...a, done: true };
          b.piloted = [...new Set([...(b.piloted ?? []), key])];
          delete b.open[key];
          return {};
        });
        return a.value;
      });
      if (l.see && !['wait', 'scroll'].includes(r.act))
        await this.store.change(ownerId, app.id, (_x, b) => {
          const did =
            r.act === 'press' || r.act === 'type' || r.act === 'send'
              ? `${r.act} “${cut(req.things.find((t) => t.n === (r as { n: number }).n)?.text ?? '', 50)}”`
              : r.act === 'no'
                ? `not done: ${r.why}`
                : r.act;
          logLine(b, `Looked at the page (${cut(l.see, 120)}): ${did}`);
          return {};
        });
    } catch (e) {
      if (e instanceof AppError) throw e;
      this.log.warn(`pilot: ${(e as Error).name} ${(e as Error).message.slice(0, 200)}`);
      r = { pending: false, act: 'stuck', why: 'AI could not look at the page just now' };
    }
    const cost = await this.ai.cost(ownerId, 'apply.', from);
    if (cost) await this.store.change(ownerId, app.id, (a) => ({ set: { aiUsd: a.aiUsd + cost } }));
    return r;
  }

  async way(ownerId: string, deviceId: string, id: string, page: ApplyPage): Promise<ApplyWay> {
    const { app } = await this.store.read(ownerId, id);
    this.held(app, deviceId);
    const ok = page.buttons.filter((b) => b.text && !NEVER_PRESS.test(b.text));
    if (!ok.length) return { n: null };
    try {
      const r = await this.ai.complete({
        ownerId,
        task: 'apply.way',
        system: `A person wants to apply for the job on this web page and the program that helps does not know the page. Pick the ONE button or
link that opens the application form or goes to its next step. If none clearly does, or the page asks for something only the person can
do, answer null. Answer {"n": number or null}.`,
        data: [
          {
            type: 'text',
            text: `TITLE: ${page.title}\nHEADINGS: ${page.heads.join(' | ')}\nBUTTONS\n${ok.map((b) => `${b.n}: ${b.text}`).join('\n')}\n\nPAGE\n${page.text.slice(0, 3000)}`,
          },
        ],
        schema: z.object({ n: z.number().int().nullable() }),
        maxTokens: 60,
      });
      return { n: ok.some((b) => b.n === r.n) ? r.n : null };
    } catch {
      return { n: null };
    }
  }
}

const UNSURE = 'Submit was pressed, but the site did not say it has it. Look at the tab: did it go through?';
/** Words that could send, buy, delete or sign out: never AI's to press. */
const NEVER_PRESS =
  /submit|send|finish|complete|confirm|pay|buy|purchase|order|subscribe|delete|remove|withdraw|sign ?out|log ?out|agree|accept|allow|cancel|discard|share|refer|save (this )?job/i;

/** Company and title from the address and the page's title, when AI could not read them. */
export function guessJob(
  page: ApplyPage,
  app: Pick<App, 'url' | 'platform'>,
): { company: string; role: string } {
  const nice = (s: string) =>
    decodeURIComponent(s)
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim();
  let company = '';
  try {
    const u = new URL(app.url);
    const first = u.pathname.split('/').filter(Boolean)[0] ?? '';
    if (
      ['greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters'].includes(app.platform) &&
      first &&
      first !== 'embed'
    )
      company = nice(first);
    else if (app.platform === 'workday') company = nice(u.hostname.split('.')[0]!);
    else if (app.platform === 'own')
      company = nice(u.hostname.replace(/^(www|careers?|jobs?)\./, '').split('.')[0]!);
  } catch {
    // no address to read
  }
  const title = page.title.replace(/^(job application for|apply (for|to))\s+/i, '');
  const role =
    page.heads.find((h) =>
      /engineer|developer|intern|manager|analyst|designer|scientist|lead|architect|associate|consultant/i.test(
        h,
      ),
    ) ??
    title.split(/ at | \| | - | – /)[0] ??
    '';
  return { company, role: role.trim().slice(0, 160) };
}
