import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  MONEY_ACCOUNT,
  MONEY_TRANSACTION,
  type MoneySettings,
  type MoneySettingsView,
} from '@orvyn/contracts';
import {
  mailAddressOf,
  mailQueryDomains,
  type MailParse,
  mergeSighting,
  parseMail,
  type ParsedMessage,
  senderOf,
} from '@orvyn/money';
import { Queue, Worker } from 'bullmq';
import { and, eq, inArray, isNull, lt } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from '../../db/db.module';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.decorators';
import { ConnectionsService } from '../connections/connections.service';
import type { BankMail } from '../connections/mailbox';
import { SERVER_DEVICE, SyncService } from '../sync/sync.service';
import { BillsService } from './bills.service';
import { moneyAccounts, moneyCategories, moneyMailSeen, moneySettings } from './money.schema';
import { ReviewService } from './review.service';
import { findRecorded, mergeTargetOf } from './sightings';

const QUEUE = 'money-mail';
const EVERY_MS = 10 * 60_000;
/** Each run looks back this far; mails already read are skipped by their hash. */
const LOOKBACK_DAYS = 3;
const KEEP_SEEN_MS = 30 * 86_400_000;

/** A provider that says the sender's signature or server failed its check: a forged "bank" mail. */
const AUTH_FAILED = /\b(?:dkim|spf)\s*=\s*fail\b/i;

export const seenHash = (mailboxId: string, messageId: string) =>
  createHash('sha256').update(`${mailboxId}\n${messageId}`).digest('hex');

export interface MailRunResult {
  read: number;
  payments: number;
  merged: number;
  bills: number;
  ignored: number;
}

/**
 * Payments from mail (spec 0027 §A, ADR-0021). With the person's switch on, every 10 minutes (and at once when it is
 * turned on) the alert mails of known banks and payment apps from the last 3 days are read from each connected
 * mailbox, parsed by rules, and recorded once: a payment already seen by SMS or a notification gains "mail" instead
 * of being added again. Mail bodies are only held in memory while parsed: never stored, logged or sent to the AI.
 */
@Injectable()
export class MailCaptureService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('money.mail');
  private queue?: Queue;
  private worker?: Worker;
  /** one run per person at a time; a second waits for the first */
  private readonly running = new Map<string, Promise<MailRunResult | null>>();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly sync: SyncService,
    private readonly access: AccessService,
    private readonly connections: ConnectionsService,
    private readonly review: ReviewService,
    private readonly bills: BillsService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.env.PROCESS_ROLE === 'api') return;
    const connection = { url: this.env.REDIS_URL };
    this.queue = new Queue(QUEUE, {
      connection,
      defaultJobOptions: { removeOnComplete: 50, removeOnFail: 100 },
    });
    this.worker = new Worker(QUEUE, () => this.runAll(), { connection, concurrency: 1 });
    this.worker.on('failed', (j, e) => this.log.warn(`job ${j?.id} failed: ${e.message}`));
    await this.queue
      .upsertJobScheduler(
        'money-mail-tick',
        { every: EVERY_MS, startDate: new Date(Date.now() + 120_000) },
        { name: 'tick', data: {} },
      )
      .catch((e: Error) => this.log.warn(`scheduler: ${e.message}`));
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }

  // ------------------------------------------------------------------ settings

  private async row(ownerId: string) {
    const [r] = await this.db.select().from(moneySettings).where(eq(moneySettings.ownerId, ownerId));
    return r ?? null;
  }

  async settings(ownerId: string): Promise<MoneySettingsView> {
    const r = await this.row(ownerId);
    return {
      mailCapture: r?.mailCapture ?? false,
      mailExclude: r?.mailExclude ?? [],
      mailLastRunAt: r?.mailLastRunAt?.toISOString() ?? null,
      mailLastFound: r?.mailLastFound ?? null,
      mailboxes: await this.connections.mailboxes(ownerId),
    };
  }

  /**
   * Turning the switch on reads the last 3 days at once (in the background); turning it off stops reading and forgets
   * which mails were read.
   */
  async saveSettings(ownerId: string, s: MoneySettings): Promise<MoneySettingsView> {
    const before = await this.row(ownerId);
    await this.db
      .insert(moneySettings)
      .values({ ownerId, mailCapture: s.mailCapture, mailExclude: s.mailExclude })
      .onConflictDoUpdate({
        target: moneySettings.ownerId,
        set: { mailCapture: s.mailCapture, mailExclude: s.mailExclude, updatedAt: new Date() },
      });
    if (!s.mailCapture && before?.mailCapture !== false)
      await this.db.delete(moneyMailSeen).where(eq(moneyMailSeen.ownerId, ownerId));
    if (s.mailCapture && !before?.mailCapture)
      void this.run(ownerId).catch((e: Error) => this.log.warn(`first run failed: ${e.message}`));
    return this.settings(ownerId);
  }

  // ------------------------------------------------------------------ the job

  /** Everyone with the switch on and Money (the 10-minute job). */
  async runAll(): Promise<number> {
    await this.db.delete(moneyMailSeen).where(lt(moneyMailSeen.seenAt, new Date(Date.now() - KEEP_SEEN_MS)));
    const on = await this.db
      .select({ ownerId: moneySettings.ownerId })
      .from(moneySettings)
      .where(eq(moneySettings.mailCapture, true));
    let found = 0;
    for (const o of on) {
      try {
        found += (await this.run(o.ownerId))?.payments ?? 0;
      } catch (e) {
        this.log.warn(`run failed: ${(e as Error).message}`);
      }
    }
    return found;
  }

  /** Waits for a run in progress for this person, if any. */
  async idle(ownerId: string): Promise<void> {
    await this.running.get(ownerId)?.catch(() => null);
  }

  /** Read one person's mailboxes now. Null when the switch is off or Money isn't theirs. */
  run(ownerId: string): Promise<MailRunResult | null> {
    const prev = this.running.get(ownerId) ?? Promise.resolve(null);
    const next = prev.catch(() => null).then(() => this.runOnce(ownerId));
    this.running.set(ownerId, next);
    void next
      .finally(() => {
        if (this.running.get(ownerId) === next) this.running.delete(ownerId);
      })
      .catch(() => undefined);
    return next;
  }

  private async runOnce(ownerId: string): Promise<MailRunResult | null> {
    const s = await this.row(ownerId);
    if (!s?.mailCapture) return null;
    const p = await this.access.principal(ownerId);
    if (!p || p.disabled || !p.entitlements.has('money')) return null;
    const auth: AuthContext = {
      userId: ownerId,
      deviceId: SERVER_DEVICE,
      role: p.role,
      entitlements: p.entitlements,
    };
    const out: MailRunResult = { read: 0, payments: 0, merged: 0, bills: 0, ignored: 0 };
    const from = mailQueryDomains();
    for (const box of await this.connections.mailboxes(ownerId)) {
      if (s.mailExclude.includes(box.id)) continue;
      const seen = new Set(
        (
          await this.db
            .select({ hash: moneyMailSeen.hash })
            .from(moneyMailSeen)
            .where(eq(moneyMailSeen.ownerId, ownerId))
        ).map((r) => r.hash),
      );
      let mails: BankMail[] | null;
      try {
        mails = await this.connections.bankMail(ownerId, box.id, {
          days: LOOKBACK_DAYS,
          from,
          skip: (id) => seen.has(seenHash(box.id, id)),
        });
      } catch (e) {
        this.log.warn(`mailbox ${box.provider} unreadable: ${(e as Error).message}`);
        continue;
      }
      for (const mail of mails ?? []) {
        const hash = seenHash(box.id, mail.id);
        if (seen.has(hash)) continue;
        out.read++;
        try {
          const kind = await this.one(ownerId, auth, mail);
          if (kind === 'payment') out.payments++;
          else if (kind === 'merged') out.merged++;
          else if (kind === 'bill') out.bills++;
          else out.ignored++;
        } catch (e) {
          // the error never carries the body: only what went wrong, and the sender's domain
          this.log.warn(`mail from ${domainOf(mail.from)} not recorded: ${(e as Error).message}`);
          continue; // try again next run
        }
        seen.add(hash);
        await this.db.insert(moneyMailSeen).values({ ownerId, hash }).onConflictDoNothing();
      }
    }
    await this.db
      .update(moneySettings)
      .set({ mailLastRunAt: new Date(), mailLastFound: out.payments, updatedAt: new Date() })
      .where(eq(moneySettings.ownerId, ownerId));
    return out;
  }

  /** One mail: a payment (new or merged), a bill, or nothing. Logs the sender's domain and the outcome only. */
  private async one(
    ownerId: string,
    auth: AuthContext,
    mail: BankMail,
  ): Promise<'payment' | 'merged' | 'bill' | 'ignored'> {
    const domain = domainOf(mail.from);
    if (AUTH_FAILED.test(mail.authResults)) {
      this.log.log(`mail from ${domain}: ignore/auth-failed`);
      return 'ignored';
    }
    const parsed: MailParse = parseMail({
      from: mail.from,
      subject: mail.subject,
      text: mail.text,
      at: mail.at,
    });
    this.log.log(`mail from ${domain}: ${parsed.kind}${parsed.kind === 'ignore' ? `/${parsed.reason}` : ''}`);
    if (parsed.kind === 'ignore') return 'ignored';
    if (parsed.kind === 'bill') {
      return (await this.bills.fromMail(ownerId, parsed.bill)) ? 'bill' : 'ignored';
    }
    return this.payment(ownerId, auth, parsed.payment, mail.at);
  }

  private async payment(
    ownerId: string,
    auth: AuthContext,
    m: ParsedMessage & { occurredAt?: string },
    mailAt: string,
  ): Promise<'payment' | 'merged' | 'ignored'> {
    const id = crypto.randomUUID();
    const occurredAt = m.occurredAt ?? mailAt;
    // the same alert in two mailboxes (or forwarded) is one payment: without a reference, key it by what it says
    const dedupeKey = m.refNo
      ? `ref:${m.refNo}`
      : `mail:${createHash('sha256')
          .update(`${m.institution ?? ''}|${m.last4 ?? ''}|${m.direction}|${m.amountMinor}|${occurredAt}`)
          .digest('hex')
          .slice(0, 32)}`;
    const existing = await findRecorded(this.db, ownerId, {
      id,
      source: 'email',
      direction: m.direction,
      amountMinor: m.amountMinor,
      occurredAt,
      refNo: m.refNo,
      dedupeKey,
      last4: m.last4,
      merchant: m.merchant || m.rawMerchant || null,
      seenIn: ['email'],
    });
    const accountId = await this.account(ownerId, auth, m);
    const categoryId = await this.category(ownerId, m.category);
    if (existing) {
      const patch = mergeSighting(mergeTargetOf(existing), {
        source: 'email',
        seenIn: ['email'],
        refNo: m.refNo,
        dedupeKey,
        rawMerchant: m.rawMerchant,
        merchant: m.merchant,
        accountId,
        categoryId,
      });
      if (Object.keys(patch).length)
        await this.sync.pushAsServer(auth, [
          { entity: MONEY_TRANSACTION, entityId: existing.id, op: 'upsert', fields: { ...patch } },
        ]);
      await this.bills.onPayment(ownerId, existing.id);
      return 'merged';
    }
    const res = await this.sync.pushAsServer(auth, [
      {
        entity: MONEY_TRANSACTION,
        entityId: id,
        op: 'upsert',
        fields: {
          amountMinor: m.amountMinor,
          direction: m.direction,
          occurredAt,
          merchant: m.merchant,
          rawMerchant: m.rawMerchant.slice(0, 160),
          categoryId,
          accountId,
          source: 'email',
          seenIn: ['email'],
          dedupeKey,
          refNo: m.refNo,
          reviewed: false,
          // money in isn't income until the person says so (spec 0014)
          counted: m.direction === 'debit',
        },
      },
    ]);
    if (!res.applied.length) return 'ignored'; // the same reference recorded long ago
    await this.bills.onPayment(ownerId, id);
    await this.review.consider(ownerId, id);
    return 'payment';
  }

  /** The account an alert names ("HDFC ··1234", "HDFC card ··5678"), made the first time (as the phone does). */
  private async account(ownerId: string, auth: AuthContext, m: ParsedMessage): Promise<string | null> {
    if (!m.institution && !m.last4) return null;
    const kind = m.accountKind;
    const accounts = await this.db
      .select()
      .from(moneyAccounts)
      .where(
        and(
          eq(moneyAccounts.ownerId, ownerId),
          isNull(moneyAccounts.deletedAt),
          eq(moneyAccounts.kind, kind),
        ),
      );
    const found = accounts.find((a) =>
      m.last4 ? a.last4 === m.last4 : a.institution === m.institution && a.last4 === null,
    );
    if (found) return found.id;
    const id = crypto.randomUUID();
    const name = [
      m.institution ?? 'Bank',
      ...(kind === 'card' ? ['card'] : []),
      ...(m.last4 ? [`··${m.last4}`] : []),
    ].join(' ');
    await this.sync.pushAsServer(auth, [
      {
        entity: MONEY_ACCOUNT,
        entityId: id,
        op: 'upsert',
        fields: { name, kind, last4: m.last4, institution: m.institution },
      },
    ]);
    return id;
  }

  private async category(ownerId: string, slug: string | null): Promise<string | null> {
    if (!slug) return null;
    const [c] = await this.db
      .select({ id: moneyCategories.id })
      .from(moneyCategories)
      .where(
        and(
          eq(moneyCategories.ownerId, ownerId),
          inArray(moneyCategories.slug, [slug]),
          isNull(moneyCategories.deletedAt),
        ),
      );
    return c?.id ?? null;
  }
}

/** The sender's domain, for logs (never the address or anything from the body). */
function domainOf(from: string): string {
  const known = senderOf(from);
  if (known) return known.domain;
  const addr = mailAddressOf(from);
  return addr ? addr.slice(addr.lastIndexOf('@') + 1) : 'unknown';
}
