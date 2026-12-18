import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { formatMoney, MONEY_ACCOUNT, MONEY_BILL, MONEY_TRANSACTION } from '@orvyn/contracts';
import { type MailBill, merchantKey } from '@orvyn/money';
import { wallIn } from '@orvyn/today-parse';
import { Queue, Worker } from 'bullmq';
import { and, eq, gte, isNull, lte } from 'drizzle-orm';
import { v5 } from 'uuid';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from '../../db/db.module';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.decorators';
import { InboxService } from '../inbox/inbox.service';
import { type NotifyAction, NotifyService } from '../notify/notify.service';
import { SERVER_DEVICE, serverOrigin, type SyncApplied, SyncService } from '../sync/sync.service';
import { todaySettings } from '../today/today.schema';
import { moneyAccounts, moneyBills, moneyCategories, moneyTransactions } from './money.schema';

const QUEUE = 'money-bills';
const NS = '3c1e7a52-9b0d-4f6e-8a21-5d4b7c9e0f13';
const REF = 'money.bill:';
const DAY = 86_400_000;
/** A payment counts for a bill from 25 days before its due date to 5 days after. */
const BEFORE_DAYS = 25;
const AFTER_DAYS = 5;

type Bill = typeof moneyBills.$inferSelect;
type Tx = typeof moneyTransactions.$inferSelect;
type Account = typeof moneyAccounts.$inferSelect;

const addDays = (ymd: string, n: number) =>
  new Date(Date.parse(`${ymd}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const dayKey = (id: string, d: string) => `money:bill:${id}:${d}`;
const shortDate = (ymd: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(`${ymd}T00:00:00Z`),
  );

/** Words of a title worth comparing with a payee ("Airtel bill" → airtel). */
const wordsOf = (s: string) =>
  merchantKey(s)
    .split(' ')
    .filter((w) => w.length >= 4 && !['bill', 'card', 'credit', 'payment', 'statement', 'bank'].includes(w));

/**
 * Bills (spec 0027 §C): from alert mail, from an inbox item, or typed. A matching payment marks one paid (and links
 * it); a bill still due is reminded 3 days and 1 day before its due date (and the day after "Remind tomorrow").
 */
@Injectable()
export class BillsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('money.bills');
  private queue?: Queue;
  private worker?: Worker;
  now: () => number = Date.now;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly sync: SyncService,
    private readonly access: AccessService,
    private readonly notify: NotifyService,
    private readonly inbox: InboxService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.env.PROCESS_ROLE === 'api') return;
    const connection = { url: this.env.REDIS_URL };
    this.queue = new Queue(QUEUE, {
      connection,
      defaultJobOptions: { removeOnComplete: 50, removeOnFail: 100 },
    });
    this.worker = new Worker(QUEUE, () => this.remindAll(), { connection, concurrency: 1 });
    this.worker.on('failed', (j, e) => this.log.warn(`job ${j?.id} failed: ${e.message}`));
    // hourly: each person's reminders go out on their own day, from 9 am their time
    await this.queue
      .upsertJobScheduler('money-bills-tick', { every: 3_600_000 }, { name: 'tick', data: {} })
      .catch((e: Error) => this.log.warn(`scheduler: ${e.message}`));
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }

  // ------------------------------------------------------------------ writing

  private async auth(ownerId: string): Promise<AuthContext | null> {
    const p = await this.access.principal(ownerId);
    if (!p || p.disabled || !p.entitlements.has('money')) return null;
    return { userId: ownerId, deviceId: SERVER_DEVICE, role: p.role, entitlements: p.entitlements };
  }

  private async write(ownerId: string, id: string, fields: Record<string, unknown>) {
    const a = await this.auth(ownerId);
    if (!a) return false;
    const r = await this.sync.pushAsServer(a, [{ entity: MONEY_BILL, entityId: id, op: 'upsert', fields }]);
    return r.applied.length > 0;
  }

  async bill(ownerId: string, id: string): Promise<Bill | null> {
    const [b] = await this.db
      .select()
      .from(moneyBills)
      .where(and(eq(moneyBills.id, id), eq(moneyBills.ownerId, ownerId), isNull(moneyBills.deletedAt)));
    return b ?? null;
  }

  /** The person's card account a statement is for (by institution and last digits), made the first time. */
  async cardAccount(ownerId: string, institution: string, last4: string | undefined): Promise<string | null> {
    if (!last4) return null;
    const [found] = await this.db
      .select({ id: moneyAccounts.id })
      .from(moneyAccounts)
      .where(
        and(
          eq(moneyAccounts.ownerId, ownerId),
          isNull(moneyAccounts.deletedAt),
          eq(moneyAccounts.kind, 'card'),
          eq(moneyAccounts.last4, last4),
        ),
      );
    if (found) return found.id;
    const a = await this.auth(ownerId);
    if (!a) return null;
    const id = crypto.randomUUID();
    await this.sync.pushAsServer(a, [
      {
        entity: MONEY_ACCOUNT,
        entityId: id,
        op: 'upsert',
        fields: { name: `${institution} card ··${last4}`, kind: 'card', last4, institution },
      },
    ]);
    return id;
  }

  /**
   * A statement or bill read from mail. One bill per statement (its institution, card, due date and amount), however
   * many mailboxes it arrived in. Returns the bill id.
   */
  async fromMail(ownerId: string, b: MailBill): Promise<string | null> {
    const ref = `mail:${createHash('sha256')
      .update(`${b.institution}|${b.last4 ?? ''}|${b.dueDate}|${b.amountMinor}`)
      .digest('hex')
      .slice(0, 32)}`;
    const id = v5(`${ownerId}|${ref}`, NS);
    if (await this.bill(ownerId, id)) return id;
    const accountId = /card/i.test(b.title) ? await this.cardAccount(ownerId, b.institution, b.last4) : null;
    const ok = await this.write(ownerId, id, {
      title: b.last4 ? `${b.title} ··${b.last4}` : b.title,
      amountMinor: b.amountMinor,
      minDueMinor: b.minDueMinor ?? null,
      dueDate: b.dueDate,
      accountId,
      source: 'email',
      ref,
      status: 'due',
    });
    if (!ok) return null;
    await this.paidAlready(ownerId, id);
    return id;
  }

  /** "Add to Money" on a bill in the smart inbox (spec 0017 B4). Idempotent: the same item is one bill. */
  async fromInbox(
    ownerId: string,
    itemId: string,
  ): Promise<{ id: string; created: boolean } | 'not-found' | 'not-a-bill'> {
    const item = await this.inbox.item(ownerId, itemId);
    if (!item) return 'not-found';
    if (item.category !== 'bill' || !item.amountMinor || !item.dueDate) return 'not-a-bill';
    const id = v5(`${ownerId}|inbox:${itemId}`, NS);
    if (await this.bill(ownerId, id)) return { id, created: false };
    const who = (item.fromName || item.subject || 'Bill').slice(0, 110);
    const ok = await this.write(ownerId, id, {
      title: /\bbill\b/i.test(who) ? who : `${who} bill`,
      amountMinor: item.amountMinor,
      dueDate: item.dueDate,
      source: 'inbox',
      ref: `inbox:${itemId}`,
      status: 'due',
    });
    if (!ok) return 'not-found';
    await this.paidAlready(ownerId, id);
    return { id, created: true };
  }

  // ------------------------------------------------------------------ paid

  /** Does this payment pay this bill? (spec 0027 §C) */
  private pays(b: Bill, t: Tx, card: Account | null, refundsCat: string | null): boolean {
    if (t.deletedAt || b.status !== 'due' || t.refundOf) return false;
    if (refundsCat && t.categoryId === refundsCat) return false; // money back is not a payment
    if (t.amountMinor < (b.minDueMinor ?? b.amountMinor)) return false;
    const day = t.occurredAt.toISOString().slice(0, 10);
    if (day < addDays(b.dueDate, -BEFORE_DAYS) || day > addDays(b.dueDate, AFTER_DAYS)) return false;
    if (card) {
      // a card bill: money received on the card, or a payment from elsewhere that names the card
      if (t.direction === 'credit') return t.accountId === card.id;
      if (t.accountId === card.id) return false; // spending on the card itself
      if (t.toAccountId === card.id) return true;
      const text = `${t.merchant} ${t.rawMerchant}`;
      return (
        (!!card.last4 && text.includes(card.last4)) ||
        (/\bcard\b|credit/i.test(text) &&
          !!card.institution &&
          merchantKey(text).includes(merchantKey(card.institution)))
      );
    }
    if (t.direction !== 'debit') return false;
    const words = wordsOf(b.title);
    const payee = merchantKey(`${t.merchant} ${t.rawMerchant}`);
    return words.some((w) => payee.includes(w));
  }

  private async markPaid(ownerId: string, b: Bill, txId: string) {
    await this.write(ownerId, b.id, { status: 'paid', paidTxId: txId });
    for (const d of ['3', '1', 'r']) await this.notify.dismissByKey(ownerId, dayKey(b.id, d));
  }

  private async account(ownerId: string, id: string | null): Promise<Account | null> {
    if (!id) return null;
    const [a] = await this.db
      .select()
      .from(moneyAccounts)
      .where(and(eq(moneyAccounts.id, id), eq(moneyAccounts.ownerId, ownerId)));
    return a ?? null;
  }

  /** A new payment: is it what pays one of the person's bills? Returns the bill it paid. */
  async onPayment(ownerId: string, txId: string): Promise<string | null> {
    const [t] = await this.db
      .select()
      .from(moneyTransactions)
      .where(and(eq(moneyTransactions.id, txId), eq(moneyTransactions.ownerId, ownerId)));
    if (!t || t.deletedAt) return null;
    const day = t.occurredAt.toISOString().slice(0, 10);
    const due = await this.db
      .select()
      .from(moneyBills)
      .where(
        and(
          eq(moneyBills.ownerId, ownerId),
          isNull(moneyBills.deletedAt),
          eq(moneyBills.status, 'due'),
          gte(moneyBills.dueDate, addDays(day, -AFTER_DAYS)),
          lte(moneyBills.dueDate, addDays(day, BEFORE_DAYS)),
        ),
      );
    // a payment pays at most one bill: the one due soonest
    for (const b of due.sort((x, y) => x.dueDate.localeCompare(y.dueDate))) {
      if ((await this.paidBy(ownerId, t.id)) !== null) return null;
      if (this.pays(b, t, await this.account(ownerId, b.accountId), await this.refundsCat(ownerId))) {
        await this.markPaid(ownerId, b, t.id);
        return b.id;
      }
    }
    return null;
  }

  private async refundsCat(ownerId: string): Promise<string | null> {
    const [c] = await this.db
      .select({ id: moneyCategories.id })
      .from(moneyCategories)
      .where(
        and(
          eq(moneyCategories.ownerId, ownerId),
          eq(moneyCategories.slug, 'refunds'),
          isNull(moneyCategories.deletedAt),
        ),
      );
    return c?.id ?? null;
  }

  private async paidBy(ownerId: string, txId: string): Promise<string | null> {
    const [b] = await this.db
      .select({ id: moneyBills.id })
      .from(moneyBills)
      .where(
        and(eq(moneyBills.ownerId, ownerId), eq(moneyBills.paidTxId, txId), isNull(moneyBills.deletedAt)),
      );
    return b?.id ?? null;
  }

  /** A bill read after its payment: look among payments already recorded. */
  private async paidAlready(ownerId: string, billId: string): Promise<void> {
    const b = await this.bill(ownerId, billId);
    if (!b || b.status !== 'due') return;
    const card = await this.account(ownerId, b.accountId);
    const txs = await this.db
      .select()
      .from(moneyTransactions)
      .where(
        and(
          eq(moneyTransactions.ownerId, ownerId),
          isNull(moneyTransactions.deletedAt),
          gte(
            moneyTransactions.occurredAt,
            new Date(Date.parse(`${b.dueDate}T00:00:00Z`) - BEFORE_DAYS * DAY),
          ),
          lte(
            moneyTransactions.occurredAt,
            new Date(Date.parse(`${b.dueDate}T23:59:59Z`) + AFTER_DAYS * DAY),
          ),
        ),
      );
    const refunds = await this.refundsCat(ownerId);
    for (const t of txs.sort((x, y) => y.occurredAt.getTime() - x.occurredAt.getTime()))
      if (this.pays(b, t, card, refunds) && (await this.paidBy(ownerId, t.id)) === null) {
        await this.markPaid(ownerId, b, t.id);
        return;
      }
  }

  @OnEvent('sync.applied', { async: true, promisify: true })
  async onSync(e: SyncApplied): Promise<void> {
    // the server's own capture calls onPayment itself
    if (e.entity !== MONEY_TRANSACTION || e.op !== 'upsert' || serverOrigin.getStore()) return;
    try {
      await this.onPayment(e.ownerId, e.entityId);
    } catch (err) {
      this.log.warn(`bill match failed: ${(err as Error).message}`);
    }
  }

  // ------------------------------------------------------------------ reminders

  private async tz(ownerId: string) {
    const [s] = await this.db
      .select({ tz: todaySettings.timeZone })
      .from(todaySettings)
      .where(eq(todaySettings.ownerId, ownerId));
    return s?.tz ?? 'Asia/Kolkata';
  }

  /** Reminders for everyone's bills (the hourly job). Returns how many were sent. */
  async remindAll(): Promise<number> {
    const owners = await this.db
      .selectDistinct({ ownerId: moneyBills.ownerId })
      .from(moneyBills)
      .where(and(isNull(moneyBills.deletedAt), eq(moneyBills.status, 'due')));
    let n = 0;
    for (const o of owners) {
      try {
        n += await this.remind(o.ownerId);
      } catch (e) {
        this.log.warn(`reminders failed: ${(e as Error).message}`);
      }
    }
    return n;
  }

  /** 3 days and 1 day before the due date (and on a "Remind tomorrow" day), from 9 am the person's time. */
  async remind(ownerId: string, opts: { anyHour?: boolean } = {}): Promise<number> {
    if (!(await this.auth(ownerId))) return 0;
    const tz = await this.tz(ownerId);
    const w = wallIn(new Date(this.now()), tz);
    if (!opts.anyHour && w.h < 9) return 0;
    const today = `${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
    const bills = await this.db
      .select()
      .from(moneyBills)
      .where(
        and(eq(moneyBills.ownerId, ownerId), isNull(moneyBills.deletedAt), eq(moneyBills.status, 'due')),
      );
    let sent = 0;
    for (const b of bills) {
      const d = b.dueDate === addDays(today, 3) ? '3' : b.dueDate === addDays(today, 1) ? '1' : null;
      const again = b.remindOn === today;
      if (!d && !again) continue;
      const key = dayKey(b.id, d ?? `r${today}`);
      if (await this.notify.hasKey(ownerId, key)) continue;
      const money = formatMoney(b.amountMinor, b.currency);
      const min = b.minDueMinor ? ` (minimum ${formatMoney(b.minDueMinor, b.currency)})` : '';
      await this.notify.send({
        userId: ownerId,
        module: 'money',
        kind: 'bill',
        type: 'money.bill',
        title: `${b.title} · ${money} due ${d === '1' ? 'tomorrow' : shortDate(b.dueDate)}`,
        body: `Due ${shortDate(b.dueDate)}${min}. Marked paid on its own when the payment arrives.`,
        url: '/money',
        ref: `${REF}${b.id}`,
        dedupeKey: key,
        actions: [
          { id: 'bill.paid', label: 'Mark paid' },
          { id: 'bill.tomorrow', label: 'Remind tomorrow' },
        ],
      });
      sent++;
    }
    return sent;
  }

  /** "Mark paid" by hand (a notification's button, or Home's). False when the bill isn't the person's. */
  async paidByHand(ownerId: string, billId: string): Promise<boolean> {
    const b = await this.bill(ownerId, billId);
    if (!b) return false;
    if (b.status === 'paid') return true;
    const ok = await this.write(ownerId, b.id, { status: 'paid' });
    for (const d of ['3', '1', 'r']) await this.notify.dismissByKey(ownerId, dayKey(b.id, d));
    return ok;
  }

  /** "Remind tomorrow": the reminder comes again tomorrow (from 9 am). Returns tomorrow's date, or null. */
  async remindTomorrow(ownerId: string, billId: string): Promise<string | null> {
    const b = await this.bill(ownerId, billId);
    if (!b) return null;
    const tz = await this.tz(ownerId);
    const w = wallIn(new Date(this.now()), tz);
    const today = `${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
    const on = addDays(today, 1);
    await this.db
      .update(moneyBills)
      .set({ remindOn: on })
      .where(and(eq(moneyBills.id, b.id), eq(moneyBills.ownerId, ownerId)));
    return on;
  }

  @OnEvent('notify.action', { async: true, promisify: true })
  async onAction(e: NotifyAction): Promise<void> {
    if (e.notification.module !== 'money' || !e.notification.ref?.startsWith(REF)) return;
    const b = await this.bill(e.ownerId, e.notification.ref.slice(REF.length));
    if (!b) return;
    if (e.actionId === 'bill.paid') {
      await this.write(e.ownerId, b.id, { status: 'paid' });
      return; // pressing an action clears the notification
    }
    if (e.actionId === 'bill.tomorrow') await this.remindTomorrow(e.ownerId, b.id);
  }
}
