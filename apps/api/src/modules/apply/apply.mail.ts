import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { APPLY_MAIL_KINDS, type ApplyCode, type ApplyMailKind, TODAY_TASK } from '@orvyn/contracts';
import {
  codeIn,
  HIRING_SENDERS,
  hostIn,
  type JobRef,
  kindOfMail,
  mainLink,
  MAIL_SUBJECTS,
  matchMail,
  norm,
  platformOf,
  saysTime,
  senderOf,
} from '@orvyn/apply';
import { Queue, Worker } from 'bullmq';
import { and, desc, eq, gte, isNotNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { notFound } from '../../common/errors';
import { ENV, type Env } from '../../config/env';
import { AccessService } from '../access/access.service';
import { AiBadAnswer, AiService } from '../ai/ai.service';
import { ConnectionsService } from '../connections/connections.service';
import type { BankMail } from '../connections/mailbox';
import { type NotifyAction, NotifyService } from '../notify/notify.service';
import { SERVER_DEVICE, SyncService } from '../sync/sync.service';
import { applyApplications, applyMails, applySettings } from './apply.schema';
import { ApplyStore, logLine } from './apply.store';
import { ApplyWork } from './apply.work';

const QUEUE = 'apply';
const EVERY_MS = 15 * 60_000;
const MAIL_REF = 'apply-mail:';
/** Mail older than this on the first look is shown, not announced. */
const NEWS_MS = 2 * 86_400_000;
const CODE_MS = 10 * 60_000;

const Read = z.object({
  hiring: z.boolean(),
  kind: z.enum(APPLY_MAIL_KINDS).catch('other'),
  company: z.string().max(200).nullish(),
  line: z.string().max(400).default(''),
  when: z.string().max(40).nullish(),
});
const SAYS: Record<ApplyMailKind, (c: string) => string> = {
  confirmation: (c) => `${c} has your application`,
  interview: (c) => `${c} invites you to an interview`,
  test: (c) => `${c} sent you a test`,
  question: (c) => `${c} asks you something`,
  offer: (c) => `${c} writes about an offer`,
  rejection: (c) => `${c} said no this time`,
  fake: () => 'Asks for money or private codes: likely a scam. Don’t reply.',
  other: (c) => `${c} wrote about your application`,
};
/** acme.co.in, not co.in: the part of a host its owner registered. */
export const baseOf = (host: string) => {
  const p = host.toLowerCase().split('.');
  const two = p.length > 2 && p.at(-1)!.length === 2 && /^(co|com|org|net|ac|gov)$/.test(p.at(-2)!);
  return p.slice(two ? -3 : -2).join('.');
};
/** Whose mail may carry a code for a form on this platform. */
const CODE_SENDERS: Record<string, string[]> = {
  greenhouse: ['greenhouse-mail.io', 'greenhouse.io'],
  lever: ['lever.co'],
  ashby: ['ashbyhq.com'],
  workable: ['workablemail.com', 'workable.com'],
  workday: ['myworkday.com', 'workday.com', 'myworkdayjobs.com'],
  smartrecruiters: ['smartrecruiters.com'],
  oracle: ['oraclecloud.com', 'oracle.com', 'taleo.net'],
  eightfold: ['eightfold.ai'],
  successfactors: ['successfactors.com', 'successfactors.eu', 'sapsf.com'],
  icims: ['icims.com'],
};

/**
 * Mail from employers (ADR-0032). Reads only; keeps what a mail is and one line of it. A mail is data: it can be shown and
 * matched, but nothing in it is ever done, opened or answered.
 */
@Injectable()
export class ApplyMail implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('apply-mail');
  private queue?: Queue;
  private worker?: Worker;
  now: () => number = Date.now;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly store: ApplyStore,
    private readonly work: ApplyWork,
    private readonly connections: ConnectionsService,
    private readonly ai: AiService,
    private readonly notify: NotifyService,
    private readonly access: AccessService,
    private readonly sync: SyncService,
  ) {}
  private get db() {
    return this.store.db;
  }

  async onModuleInit(): Promise<void> {
    if (this.env.PROCESS_ROLE === 'api') return;
    const connection = { url: this.env.REDIS_URL };
    this.queue = new Queue(QUEUE, {
      connection,
      defaultJobOptions: { removeOnComplete: 50, removeOnFail: 100 },
    });
    this.worker = new Worker(QUEUE, () => this.tick(), { connection, concurrency: 1 });
    this.worker.on('failed', (_j, e) => this.log.warn(`tick: ${e.message}`));
    await this.queue
      .upsertJobScheduler(
        'apply-tick',
        { every: EVERY_MS, startDate: new Date(Date.now() + 150_000) },
        { name: 'tick', data: {} },
      )
      .catch((e: Error) => this.log.warn(`scheduler: ${e.message}`));
  }
  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }

  async tick(): Promise<void> {
    const owners = await this.db.select({ id: applySettings.ownerId }).from(applySettings);
    for (const { id } of owners) {
      const p = await this.access.principal(id);
      if (!p?.entitlements.has('jobs')) continue;
      await this.work.sweep(id).catch((e: Error) => this.log.warn(`sweep: ${e.message}`));
      await this.evening(id).catch((e: Error) => this.log.warn(`evening: ${e.message}`));
      await this.read(id).catch((e: Error) => this.log.warn(`mail: ${e.message}`));
    }
  }

  /** "Today your rules sent 3": once, in the evening, only when they did. */
  async evening(ownerId: string): Promise<void> {
    const t = await this.work.today(ownerId);
    if (t.hour < 20) return;
    const mine = t.sent.filter((r) => r.by === 'rules');
    if (!mine.length) return;
    const first = await this.db
      .update(applySettings)
      .set({ dayTold: t.day })
      .where(and(eq(applySettings.ownerId, ownerId), sql`${applySettings.dayTold} is distinct from ${t.day}`))
      .returning({ id: applySettings.ownerId });
    if (!first.length) return;
    await this.notify.send({
      userId: ownerId,
      module: 'apply',
      kind: 'day',
      type: 'apply.day',
      title: `Sent today: ${t.sent.length}`,
      body: `${mine.length} by your rules: ${mine.map((r) => r.company || 'an employer').join(', ')}`.slice(
        0,
        300,
      ),
      url: '/apply',
      dedupeKey: `apply-day:${t.day}`,
    });
  }

  // ------------------------------------------------------------------ reading

  private async jobs(ownerId: string): Promise<JobRef[]> {
    const rows = await this.db
      .select()
      .from(applyApplications)
      .where(
        and(
          eq(applyApplications.ownerId, ownerId),
          or(isNotNull(applyApplications.submittedAt), isNotNull(applyApplications.permitAt)),
          gte(applyApplications.createdAt, new Date(this.now() - 180 * 86_400_000)),
        ),
      )
      .orderBy(desc(applyApplications.createdAt))
      .limit(500);
    return rows.map((a) => ({
      id: a.id,
      company: a.company,
      role: a.role,
      hosts: [new URL(a.url).hostname],
      at: (a.submittedAt ?? a.permitAt)!.toISOString(),
      state: a.state,
    }));
  }

  async read(ownerId: string): Promise<number> {
    const s = await this.store.settings(ownerId);
    if (!s.mail) return 0;
    const boxes = await this.connections.mailboxes(ownerId);
    if (!boxes.length) return 0;
    const known = new Set(
      (
        await this.db
          .select({ id: applyMails.messageId })
          .from(applyMails)
          .where(eq(applyMails.ownerId, ownerId))
      ).map((r) => r.id),
    );
    const jobs = await this.jobs(ownerId);
    const names = [...new Set(jobs.map((j) => norm(j.company)))].filter((n) => n.length > 3).slice(0, 25);
    let n = 0;
    for (const b of boxes) {
      const mails = await this.connections
        .bankMail(ownerId, b.id, {
          days: known.size ? 4 : 14,
          from: [...HIRING_SENDERS, ...names.map((x) => (x.includes(' ') ? `"${x}"` : x))],
          subject: MAIL_SUBJECTS,
          skip: (id) => known.has(id),
          max: 80,
        })
        .catch((e: Error) => {
          this.log.warn(`mailbox: ${e.message}`);
          return null;
        });
      for (const m of mails ?? []) {
        if (known.has(m.id)) continue;
        if (await this.one(ownerId, m, jobs)) n++;
        known.add(m.id);
      }
    }
    if (n) await this.store.tell(ownerId, null);
    return n;
  }

  private async one(ownerId: string, m: BankMail, jobs: JobRef[]): Promise<boolean> {
    const from = senderOf(m.from);
    const job = matchMail(m, jobs);
    const hiring = hostIn(from.host, HIRING_SENDERS);
    let kind = kindOfMail(m);
    if (/\bdmarc=fail\b/i.test(m.authResults) && kind !== 'confirmation') kind = 'fake'; // not from who it says
    let company = job?.company ?? '';
    let line = '';
    let when: string | null = null;
    const certain = (kind === 'confirmation' || kind === 'rejection' || kind === 'fake') && (!!job || hiring);
    if (!certain) {
      let r: z.infer<typeof Read> | null;
      try {
        r = await this.ai.complete({
          ownerId,
          task: 'apply.mail',
          system: `Sort one email for a person who applies for jobs. Answer {"hiring","kind","company","line","when"}.
hiring: true only when an employer, recruiter or hiring system writes to this person about THEIR job application or a job for them; false for
newsletters, job alerts, courses, loans, purchases and everything else.
kind: confirmation (they have the application), interview (an interview or call is offered, moved or fixed), test (an online test or
assignment to do), question (they need an answer or a document), offer, rejection, fake (asks for money, bank details or one-time codes),
other. company: the employer's name as the mail writes it. line: one plain line of what it says for the reader, under 110 characters, no links
or codes. when: the interview's start, or the test's last moment, as ISO 8601 with its offset (India: +05:30) ONLY if the mail states both the
day and the time; else null.`,
          data: [
            {
              type: 'text',
              text: `From: ${m.from}\nSent: ${m.at}\nSubject: ${m.subject}\n\n${m.text.slice(0, 7000)}`,
            },
          ],
          schema: Read,
          maxTokens: 300,
        });
      } catch (e) {
        // paused or unreachable: left unread here, looked at again next time
        if (!(e instanceof AiBadAnswer)) return false;
        r = null;
      }
      if (!r || (!r.hiring && !job)) {
        await this.keep(ownerId, m, { kind: 'other', hidden: true });
        return false;
      }
      if (!r.hiring && kind !== 'fake') kind = 'other';
      // the rules' word on a refusal or a scam stands, whatever the mail made AI say
      else if (kind !== 'fake' && kind !== 'rejection')
        kind = kind === 'offer' && r.kind !== 'offer' ? 'other' : r.kind;
      if (!company && r.company && norm(m.text + m.subject + m.from).includes(norm(r.company)))
        company = r.company;
      if (sound(r.line, m)) line = r.line.trim();
      if (r.when && !Number.isNaN(Date.parse(r.when)) && saysTime(`${m.subject}\n${m.text}`, r.when))
        when = new Date(r.when).toISOString();
    }
    const k = kind ?? 'other';
    if (k === 'other' && !job) {
      await this.keep(ownerId, m, { kind: k, hidden: true });
      return false;
    }
    const who = company || from.name || from.host;
    const text = k === 'fake' ? SAYS.fake(who) : line || SAYS[k](who);
    const link = k === 'interview' || k === 'test' ? mainLink(m.text, k) : null;
    const id = await this.keep(ownerId, m, {
      kind: k,
      company: who,
      applicationId: job?.id ?? null,
      line: text,
      link,
      when: k === 'interview' || k === 'test' ? when : null,
    });
    if (!id) return false;
    if (job) await this.onApplication(ownerId, job.id, k);
    if (this.now() - Date.parse(m.at) < NEWS_MS && !['confirmation', 'other'].includes(k))
      await this.announce(ownerId, id, k, who, text, when);
    return true;
  }

  private async keep(
    ownerId: string,
    m: BankMail,
    o: {
      kind: ApplyMailKind;
      hidden?: boolean;
      company?: string;
      applicationId?: string | null;
      line?: string;
      link?: string | null;
      when?: string | null;
    },
  ): Promise<string | null> {
    const sealed = o.hidden
      ? null
      : (await this.store.box(ownerId)).seal({
          subject: m.subject.slice(0, 300),
          from: m.from.slice(0, 200),
          line: o.line ?? '',
          link: o.link ?? null,
        });
    const [r] = await this.db
      .insert(applyMails)
      .values({
        ownerId,
        messageId: m.id,
        kind: o.kind,
        hidden: !!o.hidden,
        company: (o.company ?? '').slice(0, 200),
        applicationId: o.applicationId ?? null,
        sealed,
        whenAt: o.when ? new Date(o.when) : null,
        at: new Date(m.at),
      })
      .onConflictDoNothing({ target: [applyMails.ownerId, applyMails.messageId] })
      .returning({ id: applyMails.id });
    return r?.id ?? null;
  }

  private async onApplication(ownerId: string, id: string, kind: ApplyMailKind) {
    if (kind === 'fake') return;
    await this.store.change(ownerId, id, (app, b) => {
      const news = kind === 'confirmation' && app.reply ? app.reply : kind === 'other' ? app.reply : kind;
      // it was pressed, and now the employer says it has it
      const proves = app.permitAt && app.state === 'needs_me' && app.need === 'unconfirmed';
      if (proves) logLine(b, 'A mail from the employer confirms it');
      return {
        set: {
          reply: news,
          ...(proves
            ? {
                state: 'submitted' as const,
                need: null,
                reason: '',
                submittedAt: app.permitAt,
                sentBy: app.sentBy ?? 'me',
              }
            : {}),
          ...(proves || app.state === 'submitted' ? { confirmed: true } : {}),
        },
      };
    });
  }

  private async announce(
    ownerId: string,
    id: string,
    kind: ApplyMailKind,
    who: string,
    line: string,
    when: string | null,
  ) {
    const { tz } = await this.work.clock(ownerId);
    const at =
      when &&
      new Date(when).toLocaleString('en-IN', {
        timeZone: tz,
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      });
    const loud = !['rejection', 'fake'].includes(kind);
    await this.notify.send({
      userId: ownerId,
      module: 'apply',
      kind: 'mail',
      type: 'apply.mail',
      title:
        kind === 'fake'
          ? 'A mail that looks like a scam'
          : ((
              {
                interview: `Interview: ${who}`,
                test: `Test: ${who}`,
                offer: `Offer: ${who}`,
                question: `${who} asks you something`,
                rejection: `${who} said no`,
              } as Record<string, string>
            )[kind] ?? who),
      body: `${line}${at ? ` · ${at}` : ''}`,
      url: '/apply',
      dedupeKey: `${MAIL_REF}${id}`,
      ref: `${MAIL_REF}${id}`,
      priority: kind === 'interview' || kind === 'offer' ? 'high' : loud ? 'normal' : 'low',
      // a refusal is there to be read, not to ring
      ...(loud
        ? { actions: [{ id: 'today', label: 'Add to Today' }] }
        : { own: true, via: { push: false, email: false, whatsapp: false } }),
    });
  }

  // ------------------------------------------------------------------ mine to press

  private async row(ownerId: string, id: string) {
    const [r] = await this.db
      .select()
      .from(applyMails)
      .where(and(eq(applyMails.id, id), eq(applyMails.ownerId, ownerId)));
    if (!r || r.hidden) throw notFound();
    return r;
  }

  async seen(ownerId: string, id: string) {
    await this.row(ownerId, id);
    await this.db
      .update(applyMails)
      .set({ seen: true })
      .where(and(eq(applyMails.id, id), eq(applyMails.ownerId, ownerId)));
    await this.notify.dismissByKey(ownerId, `${MAIL_REF}${id}`);
    return { ok: true as const };
  }

  async match(ownerId: string, id: string, applicationId: string | null) {
    const r = await this.row(ownerId, id);
    if (applicationId) await this.store.read(ownerId, applicationId); // mine, or not found
    await this.db
      .update(applyMails)
      .set({ applicationId })
      .where(and(eq(applyMails.id, id), eq(applyMails.ownerId, ownerId)));
    if (applicationId) await this.onApplication(ownerId, applicationId, r.kind);
    return { ok: true as const };
  }

  async toToday(ownerId: string, id: string): Promise<{ taskId: string }> {
    const r = await this.row(ownerId, id);
    if (r.taskId) return { taskId: r.taskId };
    const p = await this.access.principal(ownerId);
    if (!p?.entitlements.has('today')) throw notFound();
    const m = (await this.store.box(ownerId)).open<{
      subject: string;
      from: string;
      line: string;
      link: string | null;
    }>(r.sealed!);
    const { tz, day } = await this.work.clock(ownerId, this.now());
    const taskId = randomUUID();
    const verb: Partial<Record<ApplyMailKind, string>> = {
      interview: 'Interview',
      test: 'Test',
      question: 'Answer',
      offer: 'Offer',
    };
    await this.sync.pushAsServer(
      { userId: ownerId, deviceId: SERVER_DEVICE, role: p.role, entitlements: p.entitlements },
      [
        {
          entity: TODAY_TASK,
          entityId: taskId,
          op: 'upsert',
          fields: {
            source: 'mail',
            tags: ['jobs'],
            title: `${verb[r.kind] ?? 'Mail'}: ${r.company}`.slice(0, 300),
            notes: [m.line, `From: ${m.from}`, m.link].filter(Boolean).join('\n'),
            dueAt: r.whenAt?.toISOString() ?? null,
            dueDate: r.whenAt ? null : day,
            timeZone: tz,
            priority: 2,
          },
        },
      ],
    );
    await this.db
      .update(applyMails)
      .set({ taskId, seen: true })
      .where(and(eq(applyMails.id, id), eq(applyMails.ownerId, ownerId)));
    await this.notify.dismissByKey(ownerId, `${MAIL_REF}${id}`);
    await this.store.tell(ownerId, null);
    return { taskId };
  }

  @OnEvent('notify.action', { async: true, promisify: true })
  async onAction(e: NotifyAction): Promise<void> {
    if (e.notification.module !== 'apply' || !e.notification.ref?.startsWith(MAIL_REF)) return;
    if (e.actionId === 'today') await this.toToday(e.ownerId, e.notification.ref.slice(MAIL_REF.length));
  }

  // ------------------------------------------------------------------ a code, while an application waits for it

  /** The newest code or link from this very site, at most ten minutes old. Never stored, never logged. */
  async code(ownerId: string, deviceId: string, id: string, host: string): Promise<ApplyCode> {
    const none = { code: null, link: null };
    const { app } = await this.store.read(ownerId, id);
    const s = await this.store.settings(ownerId);
    if (!s.mail || app.state !== 'filling' || app.leaseBy !== deviceId) return none;
    // the page that asks must be the application's own site, or a hiring platform's
    const platform = platformOf(`https://${host}/`);
    const own = baseOf(host) === baseOf(new URL(app.url).hostname);
    if (!own && platform === 'own') return none;
    const allowed = [...(CODE_SENDERS[platform] ?? []), ...(platform === 'own' ? [baseOf(host)] : [])];
    if (!allowed.length) return none;
    for (const b of await this.connections.mailboxes(ownerId)) {
      const mails = await this.connections
        .bankMail(ownerId, b.id, { days: 1, from: allowed, max: 10 })
        .catch(() => null);
      for (const m of (mails ?? []).sort((x, y) => y.at.localeCompare(x.at))) {
        if (this.now() - Date.parse(m.at) > CODE_MS || !hostIn(senderOf(m.from).host, allowed)) continue;
        if (/\bdmarc=fail\b/i.test(m.authResults)) continue;
        const r = codeIn(m, [baseOf(host), ...allowed]);
        if (r.code || r.link) return r;
      }
    }
    return none;
  }
}

/** One line may be shown only if it says nothing the mail does not: no link, and no number that is not there. */
export function sound(line: string, m: { subject: string; text: string }): boolean {
  if (!line.trim() || /https?:|www\./i.test(line)) return false;
  const has = `${m.subject} ${m.text}`;
  return (
    (line.match(/\d+/g) ?? []).every((n) => new RegExp(`(^|\\D)0*${Number(n)}(\\D|$)`).test(has)) &&
    !/\b\d{4,8}\b.{0,20}\bcode\b|\bcode\b.{0,20}\b\d{4,8}\b/i.test(line)
  );
}
