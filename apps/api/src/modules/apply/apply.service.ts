import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  APPLY_PLATFORMS,
  type ApplyAnswerInput,
  type ApplyAnswerRequest,
  type ApplyBatchReply,
  type ApplyBatchRequest,
  type ApplyFactRequest,
  type ApplyHome,
  type ApplyLearned,
  type ApplyMailView,
  type ApplyNeed,
  type ApplyNumbers,
  type ApplyPlatform,
  type ApplyPrefs,
  type ApplyProfileView,
  type ApplyResume,
  type ApplyRow,
  type ApplySettings,
  type ApplySuggestion,
  type ApplyView,
  type FillFact,
} from '@orvyn/contracts';
import {
  asksMyself,
  answerKey,
  extractLinks,
  isPromise,
  jobKey,
  legalKind,
  mayNever,
  neverClaim,
  norm,
  platformOf,
  readProfile,
} from '@orvyn/apply';
import { Inject } from '@nestjs/common';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { badRequest, notFound } from '../../common/errors';
import { ENV, type Env } from '../../config/env';
import { AiService } from '../ai/ai.service';
import { FilesService } from '../files/files.service';
import { FillService } from '../fill/fill.service';
import type { NotifyAction } from '../notify/notify.service';
import { ApplyResolver, scopeOf } from './apply.resolver';
import { applyApplications, applyBatches, applyMails, applySettings } from './apply.schema';
import { type App, ApplyStore, type Blob, emptyBlob, logLine, type Profile } from './apply.store';
import { ApplyWork, REF } from './apply.work';

export const row = (a: App): ApplyRow => ({
  id: a.id,
  url: a.url,
  platform: a.platform,
  company: a.company,
  role: a.role,
  location: a.location,
  state: a.state,
  need: a.need,
  reason: a.reason,
  step: a.step,
  questions: a.questions,
  aiLong: a.aiLong,
  aiShort: a.aiShort,
  sendAt: a.sendAt?.toISOString() ?? null,
  sentBy: a.sentBy,
  confirmed: a.confirmed,
  submittedAt: a.submittedAt?.toISOString() ?? null,
  updatedAt: a.updatedAt.toISOString(),
  createdAt: a.createdAt.toISOString(),
  reply: a.reply,
});
type MailSeal = { subject: string; from: string; line: string; link: string | null };

/** My half of Apply (spec 0036): links in, questions answered, answers read and changed, Submit, settings, numbers. */
@Injectable()
export class ApplyService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly store: ApplyStore,
    private readonly work: ApplyWork,
    private readonly resolver: ApplyResolver,
    private readonly fill: FillService,
    private readonly files: FilesService,
    private readonly ai: AiService,
  ) {}
  private get db() {
    return this.store.db;
  }

  // ------------------------------------------------------------------ links and lists

  async batch(ownerId: string, b: ApplyBatchRequest): Promise<ApplyBatchReply> {
    const links = extractLinks(b.text, this.env.NODE_ENV !== 'production').slice(0, 300);
    if (!links.length) return { added: 0, already: 0, none: true };
    const sealed = (await this.store.box(ownerId)).seal(emptyBlob());
    const added = await this.db.transaction(async (tx) => {
      const [batch] = await tx
        .insert(applyBatches)
        .values({ ownerId, links: links.length, signIn: b.signIn })
        .returning({ id: applyBatches.id });
      const start = Date.now();
      return tx
        .insert(applyApplications)
        .values(
          links.map((url, i) => ({
            ownerId,
            batchId: batch!.id,
            url,
            key: jobKey(url),
            platform: platformOf(url),
            signIn: b.signIn,
            sealed,
            createdAt: new Date(start + i), // kept in the order pasted
          })),
        )
        .onConflictDoNothing({ target: [applyApplications.ownerId, applyApplications.key] })
        .returning({ id: applyApplications.id });
    });
    if (added.length) await this.store.tell(ownerId, null);
    return { added: added.length, already: links.length - added.length, none: false };
  }

  async home(ownerId: string): Promise<ApplyHome> {
    await this.work.sweep(ownerId);
    const [s, apps, mails, today, profile, facts, ai] = await Promise.all([
      this.store.settings(ownerId),
      this.db
        .select()
        .from(applyApplications)
        .where(eq(applyApplications.ownerId, ownerId))
        .orderBy(desc(applyApplications.createdAt))
        .limit(400),
      this.mails(ownerId, 60),
      this.work.today(ownerId),
      this.store.profile(ownerId),
      this.fill.profile(ownerId),
      this.ai.status(ownerId),
    ]);
    const [row0] = await this.db.select().from(applySettings).where(eq(applySettings.ownerId, ownerId));
    const waiting = apps.some((a) => a.state === 'queued') ? await this.work.holds(ownerId, s) : '';
    return {
      mode: s.mode,
      items: apps.map(row),
      mails,
      sentToday: today.sent.length,
      sentByRules: today.sent.filter((x) => x.by === 'rules').length,
      perDay: s.perDay,
      aiTodayUsd: await this.ai.cost(ownerId, 'apply.', today.start),
      aiCapUsd: ai.capUsd / 2,
      chromeAt: row0?.chromeAt?.toISOString() ?? null,
      waiting,
      setup: missing(profile, facts.facts),
      suggest: await this.suggest(ownerId, s),
    };
  }

  private async suggest(ownerId: string, s: ApplySettings): Promise<ApplySuggestion[]> {
    return [...(await this.work.streaks(ownerId))]
      .filter(([p, n]) => n >= s.trust && !s.auto[p as ApplyPlatform])
      .map(([p, n]) => ({
        platform: p as ApplyPlatform,
        name: APPLY_PLATFORMS[p as ApplyPlatform],
        streak: n,
      }));
  }

  async view(ownerId: string, id: string): Promise<ApplyView> {
    const { app, blob } = await this.store.read(ownerId, id);
    const s = await this.store.settings(ownerId);
    const { rules } = await this.work.rules(app, blob, s);
    const mails = (await this.mails(ownerId, 200)).filter((m) => m.applicationId === id);
    return {
      ...row(app),
      // one the page refused is asked again below, not shown as filled
      answers: Object.values(blob.answers)
        .filter((a) => a.done || !blob.open[a.key])
        .map((a) => ({
          key: a.key,
          label: a.label,
          type: a.type,
          options: a.options,
          value: a.value,
          source: a.source,
          from: a.from,
          ai: a.ai,
          long: a.long,
          refs: a.refs,
          required: a.required,
          edited: a.edited,
        })),
      open: Object.values(blob.open),
      wants: blob.job.wants,
      says: blob.says,
      rules,
      mails,
      log: blob.log,
    };
  }

  async mails(ownerId: string, limit: number): Promise<ApplyMailView[]> {
    const rows = await this.db
      .select()
      .from(applyMails)
      .where(and(eq(applyMails.ownerId, ownerId), eq(applyMails.hidden, false)))
      .orderBy(desc(applyMails.at))
      .limit(limit);
    const box = await this.store.box(ownerId);
    return rows.map((r) => {
      const m = r.sealed ? box.open<MailSeal>(r.sealed) : { subject: '', from: '', line: '', link: null };
      return {
        id: r.id,
        applicationId: r.applicationId,
        kind: r.kind,
        company: r.company,
        ...m,
        linkHost: m.link ? new URL(m.link).hostname : '',
        when: r.whenAt?.toISOString() ?? null,
        at: r.at.toISOString(),
        seen: r.seen,
        addedToToday: !!r.taskId,
      };
    });
  }

  // ------------------------------------------------------------------ acting on one

  async answer(ownerId: string, id: string, req: ApplyAnswerRequest): Promise<ApplyView> {
    const r = await this.store.change<{ q: string; a: string }[]>(ownerId, id, (app, b) => {
      if (['submitted', 'sending'].includes(app.state))
        throw badRequest('apply_sent', 'It is already being sent.');
      const learn: { q: string; a: string }[] = [];
      for (const { key, value } of req.answers) {
        const q = b.open[key];
        const v = value.trim();
        if (!q || !v) continue;
        if (q.options.length && !v.split(' | ').every((x) => q.options.includes(x)))
          throw badRequest('apply_option', `“${v.slice(0, 60)}” is not one of the choices.`);
        b.answers[key] = {
          key,
          label: q.label,
          type: q.type,
          options: q.options,
          value: v,
          source: 'you',
          from: 'You answered',
          ai: null,
          long: q.type === 'textarea',
          refs: [],
          required: true,
          edited: false,
          done: false,
          max: 0,
        };
        delete b.open[key];
        delete b.tries[key];
        const f = { label: q.label, type: q.type, options: q.options };
        // an agreement or a promise is given once, for this form only: never learned
        if (!legalKind(f) && !isPromise(f) && q.type !== 'file') learn.push({ q: q.label, a: v });
      }
      b.round = { sig: '', n: 0 };
      const left = Object.keys(b.open).length;
      logLine(b, 'You answered');
      return {
        set: {
          mySeconds: app.mySeconds + Math.round(Math.min(req.took, 900)),
          ...(left || app.state !== 'needs_me'
            ? { reason: left ? `${left} question${left > 1 ? 's' : ''} left` : app.reason }
            : { state: 'queued' as const, need: null, reason: 'Goes on in Chrome' }),
        },
        out: learn,
      };
    });
    if (req.remember)
      for (const l of r.out) await this.learn(ownerId, l.q, l.a, r.app.company, r.app.country);
    if (r.app.state === 'queued') await this.work.hush(ownerId, id);
    return this.view(ownerId, id);
  }

  /** What I said once is not asked again. The same question again replaces what was there. */
  async learn(ownerId: string, q: string, a: string, company: string, country: string) {
    const scope = scopeOf(q, a, company);
    const bank = await this.store.bank(ownerId);
    const same = bank.find(
      (x) =>
        answerKey(x.q) === answerKey(q) &&
        x.scope === scope &&
        (scope !== 'country' || x.country === country) &&
        (scope !== 'example' || norm(x.company) === norm(company)),
    );
    if (scope === 'country' && !country) return;
    await this.store.saveAnswer(ownerId, same?.id ?? null, {
      q: q.slice(0, 600),
      a: a.slice(0, 5000),
      scope,
      country: scope === 'country' ? country : '',
      company,
    });
  }

  async edit(
    ownerId: string,
    id: string,
    key: string,
    value: string,
    from = 'You changed it',
  ): Promise<ApplyView> {
    const r = await this.store.change(ownerId, id, (app, b) => {
      if (['submitted', 'sending', 'skipped'].includes(app.state))
        throw badRequest('apply_sent', 'It can’t be changed now.');
      const a = b.answers[key];
      if (!a || a.type === 'file') throw notFound();
      if (
        a.options.length &&
        a.options.length < 60 &&
        !value.split(' | ').every((x) => a.options.includes(x))
      )
        throw badRequest('apply_option', 'That is not one of the choices.');
      b.answers[key] = {
        ...a,
        value: value.trim(),
        source: 'you',
        from,
        ai: null,
        refs: [],
        edited: true,
        done: false,
      };
      delete b.tries[key];
      b.edits = [...new Set([...b.edits, key])];
      logLine(b, `You changed “${a.label.slice(0, 60)}”`);
      return {
        set: {
          changed: app.changed + (a.source === 'you' ? 0 : 1),
          // the form in the tab still has the old words: it is filled again before it can be sent
          ...(app.state === 'ready'
            ? { state: 'queued' as const, reason: 'Puts your change into the form' }
            : {}),
        },
      };
    });
    const a = r.blob.answers[key]!;
    if (!legalKind(a) && !isPromise(a) && value.trim())
      await this.learn(ownerId, a.label, value.trim(), r.app.company, r.app.country);
    return this.view(ownerId, id);
  }

  async rewrite(ownerId: string, id: string, key: string, how: 'shorter' | 'again' | 'longer' | 'write') {
    const { app, blob } = await this.store.read(ownerId, id);
    const a = blob.answers[key];
    const q = blob.open[key];
    if (!a && !q) throw notFound();
    if (blob.noAi || asksMyself((a ?? q)!.label))
      throw badRequest('apply_no_ai', 'This form asks for words without AI, so nothing is drafted.');
    if ((a ?? q)!.options.length || legalKind((a ?? q)!) || (q && !q.canWrite))
      throw badRequest('apply_not_text', 'AI does not write this one.');
    const c = await this.work.context(ownerId, app, blob);
    const says = {
      shorter: 'about half as long as before',
      longer: 'with one more concrete example',
      again: 'a different angle than before',
      write: '',
    }[how];
    const r = await this.resolver.rewrite(
      c,
      key,
      { label: (a ?? q)!.label, type: (a ?? q)!.type, max: a?.max ?? 0, value: a?.value ?? '' },
      says && a ? `${says}. Before: ${a.value.slice(0, 1500)}` : '',
    );
    // only a proposal: it goes into the form when I press Use
    return 'value' in r ? { value: r.value, refs: r.refs, why: '' } : { value: '', refs: [], why: r.why };
  }

  async submit(ownerId: string, id: string): Promise<ApplyView> {
    const s = await this.store.settings(ownerId);
    if (s.mode === 'paused') throw badRequest('apply_paused', 'Apply is paused. Turn it on first.');
    await this.store.change(ownerId, id, async (app, b) => {
      if (app.state !== 'ready') throw badRequest('apply_not_ready', 'It is not ready to be sent.');
      if (app.permitAt)
        throw badRequest('apply_spent', 'Submit was pressed once already. Press it yourself in the tab.');
      const { f } = await this.work.rules(app, b, s);
      const never = mayNever(f);
      if (never) throw badRequest('apply_cannot', `${never}. Look at the tab.`);
      logLine(b, 'You pressed Submit');
      return {
        set: {
          state: 'sending',
          sentBy: 'me',
          sendAt: new Date(this.work.now()),
          reason: '',
          leaseBy: null,
          leaseUntil: null,
        },
      };
    });
    await this.work.hush(ownerId, id);
    return this.view(ownerId, id);
  }

  async stop(ownerId: string, id: string): Promise<ApplyView> {
    await this.store.change(ownerId, id, (app, b) => {
      const free = { leaseBy: null, leaseUntil: null, sendAt: null };
      if (app.permitAt && app.state === 'sending')
        throw badRequest('apply_too_late', 'Submit is being pressed right now. Look at the tab.');
      if (app.state === 'sending') {
        logLine(b, 'You pressed Stop');
        return { set: { ...free, state: 'ready', sentBy: null, reason: 'You stopped it' } };
      }
      if (['filling', 'queued'].includes(app.state)) {
        logLine(b, 'You pressed Stop');
        return { set: { ...free, state: 'needs_me', need: 'stuck', reason: 'You stopped it' } };
      }
      return {};
    });
    await this.work.hush(ownerId, id);
    return this.view(ownerId, id);
  }

  /** "Go on": I did what it needed, or its tab must be opened again. */
  async resume(ownerId: string, id: string): Promise<ApplyView> {
    await this.store.change(ownerId, id, (app, b) => {
      if (!['needs_me', 'skipped', 'ready'].includes(app.state)) return {};
      if (app.permitAt)
        // pressed once: whatever happened, ORVYN does not press it again
        return {
          set: {
            state: 'ready',
            need: null,
            reason: 'Submit was pressed once already: press it yourself in the tab',
          },
        };
      b.round = { sig: '', n: 0 };
      b.tries = {};
      b.open = {};
      logLine(b, 'You pressed Go on');
      return {
        set: { state: 'queued', need: null, reason: 'Goes on in Chrome', leaseBy: null, leaseUntil: null },
      };
    });
    await this.work.hush(ownerId, id);
    return this.view(ownerId, id);
  }

  async skip(ownerId: string, id: string): Promise<ApplyView> {
    await this.store.change(ownerId, id, (app, b) => {
      if (app.state === 'submitted' || (app.state === 'sending' && app.permitAt))
        throw badRequest('apply_sent', 'It was already sent.');
      logLine(b, 'You skipped it');
      return {
        set: {
          state: 'skipped',
          need: null,
          reason: 'You skipped it',
          leaseBy: null,
          leaseUntil: null,
          sendAt: null,
        },
      };
    });
    await this.work.hush(ownerId, id);
    return this.view(ownerId, id);
  }

  /** I say it went through (I sent it in the tab, or the site did not confirm and I looked). */
  async markSent(ownerId: string, id: string): Promise<ApplyView> {
    await this.store.change(ownerId, id, (app, b) => {
      if (app.state === 'submitted') return {};
      logLine(b, 'You said it was sent');
      return {
        set: {
          state: 'submitted',
          need: null,
          reason: '',
          confirmed: true,
          submittedAt: new Date(this.work.now()),
          sentBy: app.permitAt ? (app.sentBy ?? 'me') : 'me',
          leaseBy: null,
          leaseUntil: null,
          sendAt: null,
        },
      };
    });
    await this.work.hush(ownerId, id);
    return this.view(ownerId, id);
  }

  async remove(ownerId: string, id: string) {
    const r = await this.db
      .delete(applyApplications)
      .where(and(eq(applyApplications.id, id), eq(applyApplications.ownerId, ownerId)))
      .returning({ id: applyApplications.id });
    if (!r.length) throw notFound();
    await this.work.hush(ownerId, id);
    await this.store.tell(ownerId, id);
    return { ok: true as const };
  }

  @OnEvent('notify.action', { async: true, promisify: true })
  async onAction(e: NotifyAction): Promise<void> {
    if (e.notification.module !== 'apply' || !e.notification.ref?.startsWith(REF)) return;
    if (e.actionId === 'stop') await this.stop(e.ownerId, e.notification.ref.slice(REF.length));
  }

  // ------------------------------------------------------------------ settings

  settings(ownerId: string) {
    return this.store.settings(ownerId);
  }

  /** In force from the next page. Paused takes hold at once: what is being filled or about to be sent stops. */
  async saveSettings(ownerId: string, patch: Partial<ApplySettings>): Promise<ApplySettings> {
    const s = await this.store.saveSettings(ownerId, patch);
    if (s.mode === 'paused') {
      const free = { leaseBy: null, leaseUntil: null, sendAt: null };
      const mine = eq(applyApplications.ownerId, ownerId);
      await this.db
        .update(applyApplications)
        .set({ ...free, state: 'queued', reason: 'Paused' })
        .where(and(mine, eq(applyApplications.state, 'filling')));
      const rows = await this.db
        .select({ id: applyApplications.id })
        .from(applyApplications)
        .where(and(mine, eq(applyApplications.state, 'sending')));
      for (const { id } of rows)
        await this.store.change(ownerId, id, (app) =>
          app.state === 'sending' && !app.permitAt
            ? { set: { ...free, state: 'ready', sentBy: null, reason: 'You paused Apply' } }
            : {},
        );
    } else if (s.mode === 'review') {
      const rows = await this.db
        .select({ id: applyApplications.id })
        .from(applyApplications)
        .where(
          and(
            eq(applyApplications.ownerId, ownerId),
            eq(applyApplications.state, 'sending'),
            eq(applyApplications.sentBy, 'rules'),
          ),
        );
      for (const { id } of rows)
        await this.store.change(ownerId, id, (app) =>
          app.state === 'sending' && app.sentBy === 'rules' && !app.permitAt
            ? {
                set: {
                  state: 'ready',
                  sentBy: null,
                  sendAt: null,
                  leaseBy: null,
                  leaseUntil: null,
                  reason: 'You turned on Review',
                },
              }
            : {},
        );
    }
    await this.store.tell(ownerId, null);
    return s;
  }

  // ------------------------------------------------------------------ what it knows about me

  async profile(ownerId: string): Promise<ApplyProfileView> {
    const [p, fill] = await Promise.all([this.store.profile(ownerId), this.fill.profile(ownerId)]);
    const sections = this.store.sections(p);
    return {
      md: p.md && {
        name: p.md.name,
        at: p.md.at,
        chars: p.md.text.length,
        facts: p.mdKeys.length,
        sections: sections.length,
        careful: sections.filter((s) => s.careful).length,
      },
      draft: p.draft && { name: p.draft.name, changes: p.draft.changes, gone: p.draft.gone },
      clashes: p.clashes,
      facts: fill.facts.map((f) => ({ key: f.key, label: f.label, value: f.value })),
      never: p.never,
      prefs: p.prefs,
      resumes: p.resumes,
      missing: missing(p, fill.facts),
    };
  }

  /** Reads an uploaded .md by rules; nothing changes until I say yes to what it shows. */
  async upload(ownerId: string, name: string, text: string): Promise<ApplyProfileView> {
    const read = readProfile(text);
    if (!read.sections.length) throw badRequest('apply_md_empty', 'There is nothing to read in this file.');
    const now = new Map((await this.fill.profile(ownerId)).facts.map((f) => [f.key, f]));
    await this.store.changeProfile(ownerId, (p) => {
      const facts: FillFact[] = read.facts.map((f) => {
        const said = p.settled[f.key];
        const among = read.clashes.find((c) => c.key === f.key)?.values;
        return {
          key: f.key,
          label: f.label,
          group: f.group,
          value: said && among?.includes(said) ? said : f.value,
        };
      });
      p.draft = {
        name: name.slice(0, 200),
        text,
        facts,
        changes: facts
          .filter((f) => now.get(f.key)?.value !== f.value)
          .map((f) => ({ key: f.key, label: f.label, from: now.get(f.key)?.value ?? null, to: f.value })),
        gone: p.mdKeys
          .filter((k) => !facts.some((f) => f.key === k) && now.has(k))
          .map((k) => ({ key: k, label: now.get(k)!.label })),
        clashes: read.clashes.filter((c) => !c.values.includes(p.settled[c.key] ?? '')),
        never: neverClaim(read.sections),
        employers: read.employers,
      };
    });
    return this.profile(ownerId);
  }

  async confirm(ownerId: string, yes: boolean): Promise<ApplyProfileView> {
    const d = await this.store.changeProfile(ownerId, (p) => {
      const d = p.draft;
      p.draft = null;
      if (!d || !yes) return null;
      p.md = { name: d.name, at: new Date().toISOString(), text: d.text };
      p.mdKeys = d.facts.map((f) => f.key);
      p.clashes = d.clashes;
      p.never = d.never;
      p.employers = d.employers;
      return d;
    });
    if (d) {
      const now = await this.fill.profile(ownerId);
      const gone = new Set(d.gone.map((g) => g.key));
      await this.fill.save(ownerId, {
        ...now,
        facts: [...now.facts.filter((f) => !gone.has(f.key)), ...d.facts],
      });
    }
    return this.profile(ownerId);
  }

  async fact(ownerId: string, f: ApplyFactRequest): Promise<ApplyProfileView> {
    const now = await this.fill.profile(ownerId);
    const old = now.facts.find((x) => x.key === f.key);
    const rest = now.facts.filter((x) => x.key !== f.key);
    await this.fill.save(ownerId, {
      ...now,
      facts: f.value
        ? [...rest, { key: f.key, label: f.label, value: f.value, group: old?.group ?? 'other' }]
        : rest,
    });
    return this.profile(ownerId);
  }

  /** The file says two things; this one is true. */
  async settle(ownerId: string, key: string, value: string): Promise<ApplyProfileView> {
    const label = await this.store.changeProfile(ownerId, (p) => {
      const c = p.clashes.find((x) => x.key === key);
      if (!c || !c.values.includes(value)) throw notFound();
      p.clashes = p.clashes.filter((x) => x.key !== key);
      p.settled[key] = value;
      return c.label;
    });
    return this.fact(ownerId, { key, label, value });
  }

  async prefs(ownerId: string, prefs: ApplyPrefs): Promise<ApplyProfileView> {
    await this.store.changeProfile(ownerId, (p) => void (p.prefs = prefs));
    return this.profile(ownerId);
  }

  async resumeFile(ownerId: string, r: ApplyResume): Promise<ApplyProfileView> {
    const f = await this.files.read(ownerId, r.fileId); // mine, or not found
    if (!/pdf|word|officedocument/i.test(f.mime))
      throw badRequest('apply_resume_type', 'A resume must be a PDF or a Word file.');
    await this.store.changeProfile(ownerId, (p) => {
      p.resumes = [...p.resumes.filter((x) => x.fileId !== r.fileId), { ...r, name: r.name || f.name }].slice(
        -12,
      );
    });
    return this.profile(ownerId);
  }

  async removeResume(ownerId: string, fileId: string): Promise<ApplyProfileView> {
    const had = await this.store.changeProfile(ownerId, (p) => {
      const had = p.resumes.some((x) => x.fileId === fileId);
      p.resumes = p.resumes.filter((x) => x.fileId !== fileId);
      return had;
    });
    if (had) await this.files.remove(ownerId, fileId);
    return this.profile(ownerId);
  }

  async answers(ownerId: string): Promise<ApplyLearned[]> {
    return this.store.bank(ownerId);
  }
  async saveAnswer(ownerId: string, id: string | null, a: ApplyAnswerInput) {
    if (a.scope === 'country' && !a.country)
      throw badRequest('apply_country', 'Say which country it is for.');
    const old = id ? (await this.store.bank(ownerId)).find((x) => x.id === id) : null;
    await this.store.saveAnswer(ownerId, id, { ...a, company: old?.company ?? '' });
    return this.answers(ownerId);
  }
  async removeAnswer(ownerId: string, id: string) {
    await this.store.removeAnswer(ownerId, id);
    return this.answers(ownerId);
  }

  // ------------------------------------------------------------------ measuring

  async numbers(ownerId: string, days: number): Promise<ApplyNumbers> {
    const since = new Date(this.work.now() - days * 86_400_000);
    const s = await this.store.settings(ownerId);
    const [apps, streaks] = await Promise.all([
      this.db
        .select()
        .from(applyApplications)
        .where(and(eq(applyApplications.ownerId, ownerId), gte(applyApplications.createdAt, since))),
      this.work.streaks(ownerId),
    ]);
    const sent = apps.filter((a) => a.state === 'submitted');
    const replied = (a: App) => !!a.reply && !['confirmation', 'fake', 'other'].includes(a.reply);
    const mails = await this.db
      .select({ app: applyMails.applicationId })
      .from(applyMails)
      .where(
        and(
          eq(applyMails.ownerId, ownerId),
          inArray(applyMails.kind, ['interview', 'test']),
          eq(applyMails.hidden, false),
          gte(applyMails.at, since),
        ),
      );
    const stops = new Map<ApplyNeed, number>();
    for (const a of apps) for (const n of a.stops) stops.set(n, (stops.get(n) ?? 0) + 1);
    const cents = (n: number) => Math.round(n * 10_000) / 10_000;
    const sites = [...new Set(apps.map((a) => a.platform))].map((platform) => {
      const of = apps.filter((a) => a.platform === platform);
      const reached = of.filter((a) => ['ready', 'sending', 'submitted'].includes(a.state));
      return {
        platform,
        name: APPLY_PLATFORMS[platform],
        links: of.length,
        alone: reached.length
          ? Math.round(
              (100 * reached.filter((a) => !a.stops.length).length) / of.filter((a) => a.startedAt).length,
            )
          : 0,
        questions: of.reduce((n, a) => n + a.asked, 0),
        changed: of.reduce((n, a) => n + a.changed, 0),
        replies: of.filter(replied).length,
        aiUsd: cents(of.reduce((n, a) => n + a.aiUsd, 0)),
        streak: streaks.get(platform) ?? 0,
        auto: s.auto[platform] === true,
      };
    });
    return {
      days,
      links: apps.length,
      sent: sent.length,
      byRules: sent.filter((a) => a.sentBy === 'rules').length,
      replies: apps.filter(replied).length,
      interviews: new Set(mails.map((m) => m.app ?? '')).size,
      aiUsd: cents(apps.reduce((n, a) => n + a.aiUsd, 0)),
      mySeconds: sent.length ? Math.round(sent.reduce((n, a) => n + a.mySeconds, 0) / sent.length) : 0,
      bySite: sites.sort((a, b) => b.links - a.links),
      stops: [...stops].map(([need, n]) => ({ need, n })).sort((a, b) => b.n - a.n),
      suggest: await this.suggest(ownerId, s),
    };
  }
}

/** What a first run still lacks, in plain words. */
export function missing(p: Profile, facts: FillFact[]): string[] {
  const has = (k: string) => facts.some((f) => f.key === k && f.value);
  return [
    ...(p.md ? [] : [p.draft ? 'Say yes to what was read from your file' : 'Upload your master .md']),
    ...(p.resumes.length ? [] : ['Upload a resume']),
    ...(has('email') && (has('full_name') || has('first_name')) ? [] : ['Your name and email']),
    ...(p.prefs.workCountries.length ? [] : ['Say where you may work without sponsorship']),
  ];
}
export type { Blob };
