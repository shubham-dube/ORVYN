import { Logger } from '@nestjs/common';
import { Hlc, type SessionResponse } from '@orvyn/contracts';
import { and, eq, sql } from 'drizzle-orm';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DB, type Db } from '../src/db/db.module';
import { AiService } from '../src/modules/ai/ai.service';
import type { FakeModel } from '../src/modules/ai/fake.model';
import { CalendarService } from '../src/modules/calendar/calendar.service';
import {
  type BankMail,
  type BankMailQuery,
  Mailbox,
  type MailboxConfig,
} from '../src/modules/connections/mailbox';
import { inboxItems } from '../src/modules/inbox/inbox.schema';
import { BillsService } from '../src/modules/money/bills.service';
import { MailCaptureService } from '../src/modules/money/mail.service';
import { moneyBills, moneyMailSeen, moneyTransactions } from '../src/modules/money/money.schema';
import { FakeGoogleCalendar } from './fake-google-calendar';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

/**
 * Money v2 on the server (spec 0027 S1): payments from alert mail in a fake Gmail and a fake IMAP mailbox, one payment
 * seen many times, bills, refunds, and that no mail body is kept, logged or sent to the AI.
 */

/** Words that only ever appear in mail bodies: none may reach the database, the logs or the AI. */
const BODY_MARK = 'QZX-BODY-7731';
const AUTH_OK = 'mx.google.com; dkim=pass header.i=@hdfcbank.net; spf=pass smtp.mailfrom=hdfcbank.net';

const now = Date.now();
const ist = (ms: number) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value]),
  );
  return {
    date: `${p.day}-${p.month}-${p.year}`,
    time: `${p.hour}:${p.minute}:${p.second}`,
    ymd: `${p.year}-${p.month}-${p.day}`,
  };
};
const todayIst = ist(now).ymd;
const plusDays = (ymd: string, n: number) =>
  new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dmy = (ymd: string) => ymd.split('-').reverse().join('-');

// ------------------------------------------------------------------ fake mailboxes

const cardSpentAt = now - 60 * 60_000;
const cardSpent = {
  from: 'HDFC Bank InstaAlerts <alerts@hdfcbank.net>',
  subject: 'Alert : Update on your HDFC Bank Credit Card',
  text:
    `Dear Customer,\n\nRs.1,499.00 spent on your HDFC Bank Credit Card ending 4321 at AMAZON PAY INDIA on ` +
    `${ist(cardSpentAt).date} ${ist(cardSpentAt).time}.\n\nIf you did not make this transaction, please call 18002586161.\n\n` +
    `Warm Regards,\nHDFC Bank\n\nNever share your OTP, CVV or PIN with anyone. ${BODY_MARK}`,
  at: new Date(now - 55 * 60_000).toISOString(),
};

/** IMAP, faked behind the Mailbox seam: one box per app password. */
class FakeMailbox extends Mailbox {
  boxes: Record<string, BankMail[]> = { 'imap-pass-1': [] };
  queries: BankMailQuery[] = [];
  async verify(_user: string, password: string, hosts: string[]) {
    if (!this.boxes[password]) throw new Error('AUTHENTICATIONFAILED');
    return hosts[0] ?? 'imap.test';
  }
  async unread() {
    return { unread: 0, items: [] };
  }
  override async bankMail(cfg: MailboxConfig, q: BankMailQuery) {
    this.queries.push(q);
    return (this.boxes[cfg.password] ?? []).filter((m) => !q.skip?.(m.id));
  }
}

const g = new FakeGoogleCalendar();
const imap = new FakeMailbox();
let h: Harness;
let me: SessionResponse;
let friend: SessionResponse;
let db: Db;
let mail: MailCaptureService;
let bills: BillsService;
let fake: FakeModel;
let cats: Record<string, string> = {};
const logs: string[] = [];
const clock = new Hlc('dev');
let n = 0;

const api = <T = any>(who: SessionResponse, method: string, path: string, body?: unknown) =>
  call<T>(h, method, path, { token: who.accessToken, body });
const push = (who: SessionResponse, entity: string, id: string, fields: Record<string, unknown>) =>
  api(who, 'POST', '/sync/push', {
    mutations: [{ mutationId: v7(), entity, entityId: id, op: 'upsert', fields, hlc: clock.tick() }],
  });
const gmail = (m: { from: string; subject: string; text: string; at: string; auth?: string }) => {
  const id = `g${++n}`;
  g.mail.get('asha@gmail.test')!.push({ id, threadId: `t${n}`, snippet: '', auth: AUTH_OK, ...m });
  return id;
};
const imapMail = (m: { from: string; subject: string; text: string; at: string; auth?: string }) =>
  imap.boxes['imap-pass-1']!.push({ id: `<m${++n}@bank.test>`, authResults: m.auth ?? AUTH_OK, ...m });
const txs = () => db.select().from(moneyTransactions).where(eq(moneyTransactions.ownerId, me.user.id));
const txByAmount = async (amountMinor: number) =>
  (await txs()).filter((t) => t.amountMinor === amountMinor && !t.deletedAt);
const moneyInbox = async () =>
  ((await api(me, 'GET', '/notifications')).body.items as any[]).filter((x) => x.module === 'money');

beforeAll(async () => {
  for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const)
    vi.spyOn(Logger.prototype, level).mockImplementation((...a: unknown[]) => {
      logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
    });
  await g.start();
  g.addAccount('asha@gmail.test', [
    { id: 'asha@gmail.test', summary: 'Asha', primary: true, accessRole: 'owner' },
  ]);
  g.gmail.add('asha@gmail.test');
  g.mail.set('asha@gmail.test', []);
  h = await startApp([], g.env(), [{ provide: Mailbox, useValue: imap }]);
  db = h.app.get<Db>(DB);
  mail = h.app.get(MailCaptureService);
  bills = h.app.get(BillsService);
  fake = h.app.get(AiService).model as FakeModel;
  me = (await signIn(h, OWNER)).body;
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'friend@example.test',
    entitlements: ['money'],
  });
  friend = (await signIn(h, 'friend@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
  await api(me, 'POST', '/money/setup');
  const pulled = (await api(me, 'GET', '/sync/pull?cursor=0')).body.changes as any[];
  cats = Object.fromEntries(
    pulled.filter((c) => c.entity === 'money.category').map((c) => [c.data.slug, c.entityId]),
  );
  // a Google account with Gmail added, and an IMAP mailbox
  const r = await api(me, 'POST', '/calendar/google/start?gmail=1');
  const state = new URL(r.body.url).searchParams.get('state');
  await fetch(`${h.url}/calendar/google/callback?code=code-asha@gmail.test&state=${state}`, {
    redirect: 'manual',
  });
  await h.app.get(CalendarService).drain();
  expect(
    (
      await api(me, 'POST', '/connections/mail', {
        provider: 'zoho',
        email: 'asha@zoho.test',
        password: 'imap-pass-1',
      })
    ).status,
  ).toBe(200);
});
afterAll(async () => {
  await h.close();
  await g.close();
  vi.restoreAllMocks();
});

describe('payments from mail (spec 0027 §A)', () => {
  it('settings: off until turned on, every mailbox listed, only the person’s own', async () => {
    const s = (await api(me, 'GET', '/money/settings')).body;
    expect(s).toMatchObject({ mailCapture: false, mailExclude: [], mailLastRunAt: null });
    expect(s.mailboxes.map((b: any) => [b.label, b.provider]).sort()).toEqual([
      ['asha@gmail.test', 'gmail'],
      ['asha@zoho.test', 'zoho'],
    ]);
    expect((await api(friend, 'GET', '/money/settings')).body.mailboxes).toEqual([]);
    expect((await api(me, 'PUT', '/money/settings', { mailCapture: true, nope: 1 })).status).toBe(400);
  });

  it('AC1: a card alert in Gmail and in IMAP is one email payment, asked about; phishing is not read', async () => {
    gmail({ ...cardSpent, auth: AUTH_OK });
    imapMail(cardSpent);
    // a look-alike domain, and a real-looking sender whose signature failed
    gmail({
      ...cardSpent,
      from: 'HDFC Bank <alerts@hdfcbank-secure.net>',
      text: cardSpent.text.replace('1,499.00', '5,000.00'),
    });
    gmail({
      ...cardSpent,
      text: cardSpent.text.replace('1,499.00', '7,777.00'),
      auth: 'mx.google.com; dkim=fail header.i=@hdfcbank.net; spf=fail',
    });

    const on = await api(me, 'PUT', '/money/settings', { mailCapture: true, mailExclude: [] });
    expect(on.body.mailCapture).toBe(true);
    await mail.idle(me.user.id);

    const [t, ...more] = await txByAmount(149900);
    expect(more).toHaveLength(0);
    expect(t).toMatchObject({
      source: 'email',
      seenIn: ['email'],
      direction: 'debit',
      merchant: 'Amazon',
      reviewed: false,
      counted: true,
      categoryId: cats.shopping,
    });
    expect(await txByAmount(500000)).toHaveLength(0);
    expect(await txByAmount(777700)).toHaveLength(0);
    // ORVYN never makes an account by itself (spec 0034 §2): the payment waits with what the mail said
    expect(t!.accountId).toBeNull();
    expect(t!.accountHint).toEqual({ institution: 'HDFC', last4: '4321', kind: 'card' });
    expect(
      (await api(me, 'GET', '/sync/pull?cursor=0')).body.changes.some(
        (c: any) => c.entity === 'money.account',
      ),
    ).toBe(false);
    // "Which account?" answered with a new card: it takes the payment and its digits
    const claimed = await api(me, 'POST', '/money/accounts/claim', {
      hint: t!.accountHint,
      create: { name: 'HDFC Regalia', kind: 'card' },
    });
    expect(claimed.body).toMatchObject({ moved: 1 });
    const acct = (await api(me, 'GET', '/sync/pull?cursor=0')).body.changes.find(
      (c: any) => c.entity === 'money.account' && c.entityId === claimed.body.accountId,
    );
    expect(acct.data).toMatchObject({
      kind: 'card',
      last4: '4321',
      institution: 'HDFC',
      name: 'HDFC Regalia',
    });
    const [placed] = await txByAmount(149900);
    expect(placed).toMatchObject({ accountId: claimed.body.accountId, accountHint: null });
    // asked about like an SMS payment
    expect(
      (await moneyInbox()).find((x) => x.kind === 'review' && x.title === '₹1,499 at Amazon'),
    ).toBeTruthy();

    // Gmail was asked for the bank senders only, all tabs, read or unread
    const q = g.requests.find((r) => r.path === '/gmail/v1/users/me/messages')!.query!.q!;
    expect(q).toMatch(/^newer_than:3d from:\(.*hdfcbank\.net.* OR .*\)$/);
    expect(q).not.toMatch(/is:unread|category:/);
    expect(imap.queries[0]).toMatchObject({ days: 3, from: expect.arrayContaining(['hdfcbank.net']) });

    const s = (await api(me, 'GET', '/money/settings')).body;
    expect(s.mailLastRunAt).toBeTruthy();
    expect(s.mailLastFound).toBe(1);

    // the next run reads nothing again
    const fetched = g.requests.filter((r) => r.query?.format === 'full').length;
    expect(await mail.run(me.user.id)).toMatchObject({ read: 0 });
    expect(g.requests.filter((r) => r.query?.format === 'full').length).toBe(fetched);
  });

  it('an excluded mailbox is not read; turning the switch off forgets what was read', async () => {
    const boxes = (await api(me, 'GET', '/money/settings')).body.mailboxes as any[];
    const zoho = boxes.find((b) => b.provider === 'zoho').id;
    await api(me, 'PUT', '/money/settings', { mailCapture: true, mailExclude: [zoho] });
    const asked = imap.queries.length;
    await mail.run(me.user.id);
    expect(imap.queries.length).toBe(asked);
    await api(me, 'PUT', '/money/settings', { mailCapture: true, mailExclude: [] });

    const seen = () => db.select().from(moneyMailSeen).where(eq(moneyMailSeen.ownerId, me.user.id));
    expect((await seen()).length).toBeGreaterThan(0);
    await api(me, 'PUT', '/money/settings', { mailCapture: false, mailExclude: [] });
    expect(await seen()).toHaveLength(0);
    expect(await mail.run(me.user.id)).toBeNull();
    // back on: the mails are read again, and still one payment
    await api(me, 'PUT', '/money/settings', { mailCapture: true, mailExclude: [] });
    await mail.idle(me.user.id);
    expect(await txByAmount(149900)).toHaveLength(1);
  });
});

describe('one payment, many sightings (spec 0027 §B, AC2)', () => {
  it('SMS, then mail, then the app notification: one row seen three ways', async () => {
    const id = v7();
    const at = now - 20 * 60_000;
    await push(me, 'money.transaction', id, {
      amountMinor: 24000,
      direction: 'debit',
      occurredAt: new Date(at).toISOString(),
      merchant: 'Swiggy',
      rawMerchant: 'SWIGGY',
      source: 'sms',
      dedupeKey: 'ref:634512345678',
      refNo: '634512345678',
      reviewed: false,
    });
    gmail({
      from: '"HDFC Bank InstaAlerts" <alerts@hdfcbank.net>',
      subject: 'You have done a UPI txn. Check details!',
      text: `Dear Customer,\nRs.240.00 has been debited from account **9876 to VPA swiggy.upi@axisbank SWIGGY on ${ist(at).date.replace(/-20(\d\d)$/, '-$1')}. Your UPI transaction reference number is 634512345678.\nWarm Regards,\nHDFC Bank ${BODY_MARK}`,
      at: new Date(at + 60_000).toISOString(),
    });
    expect(await mail.run(me.user.id)).toMatchObject({ merged: 1, payments: 0 });
    const note = v7();
    const r = await push(me, 'money.transaction', note, {
      amountMinor: 24000,
      direction: 'debit',
      occurredAt: new Date(at + 5_000).toISOString(),
      merchant: 'Swiggy',
      source: 'notification',
      dedupeKey: 'ref:634512345678',
      refNo: '634512345678',
      reviewed: false,
    });
    expect(r.body.rejected).toEqual([
      { mutationId: expect.any(String), reason: 'duplicate', existingId: id },
    ]);
    const rows = await txByAmount(24000);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.seenIn.sort()).toEqual(['email', 'notification', 'sms']);
    // the mail named an account the person hasn't added: kept as a hint, never made
    expect(rows[0]!.accountId).toBeNull();
    expect(rows[0]!.accountHint).toEqual({ institution: 'HDFC', last4: '9876', kind: 'bank' });
  });

  it('mail first, then the SMS and the notification from the phone (no reference): still one row', async () => {
    const at = now - 40 * 60_000;
    imapMail({
      from: 'HDFC Bank <alerts@hdfcbank.net>',
      subject: 'Alert : Update on your HDFC Bank Credit Card',
      text: `Dear Card Member,\nThank you for using your HDFC Bank Credit Card ending 4321 for Rs 3,250.00 at DMART AVENUE SUPERMARTS on ${ist(at).date} ${ist(at).time}.\nRegards,\nHDFC Bank ${BODY_MARK}`,
      at: new Date(at + 60_000).toISOString(),
    });
    expect(await mail.run(me.user.id)).toMatchObject({ payments: 1 });
    const [row] = await txByAmount(325000);
    for (const [source, gap] of [
      ['sms', 90_000],
      ['notification', 30_000],
    ] as const) {
      const r = await push(me, 'money.transaction', v7(), {
        amountMinor: 325000,
        direction: 'debit',
        occurredAt: new Date(at + gap).toISOString(),
        merchant: 'DMart',
        source,
        accountId: row!.accountId,
        reviewed: false,
      });
      expect(r.body.rejected[0]).toMatchObject({ reason: 'duplicate', existingId: row!.id });
    }
    const rows = await txByAmount(325000);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.seenIn.sort()).toEqual(['email', 'notification', 'sms']);
  });

  it('two payments with different references are never merged', async () => {
    const at = now - 10 * 60_000;
    await push(me, 'money.transaction', v7(), {
      amountMinor: 50000,
      direction: 'debit',
      occurredAt: new Date(at).toISOString(),
      merchant: 'Zepto',
      source: 'sms',
      dedupeKey: 'ref:111111111111',
      refNo: '111111111111',
      reviewed: false,
    });
    const r = await push(me, 'money.transaction', v7(), {
      amountMinor: 50000,
      direction: 'debit',
      occurredAt: new Date(at + 60_000).toISOString(),
      merchant: 'Zepto',
      source: 'notification',
      dedupeKey: 'ref:222222222222',
      refNo: '222222222222',
      reviewed: false,
    });
    expect(r.body.rejected).toEqual([]);
    expect(await txByAmount(50000)).toHaveLength(2);
  });

  it('a recurring rent and its bank alert are one row (either comes first)', async () => {
    // the bank SMS came first: the schedule's add joins it
    const sms = v7();
    await push(me, 'money.transaction', sms, {
      amountMinor: 2_500_000,
      direction: 'debit',
      occurredAt: new Date(now - 2 * 3_600_000).toISOString(),
      merchant: 'Rent',
      source: 'sms',
      reviewed: false,
    });
    await push(me, 'money.recurring', v7(), {
      title: 'Rent',
      merchant: 'Rent',
      amountMinor: 2_500_000,
      rrule: `FREQ=MONTHLY;BYMONTHDAY=${Number(todayIst.slice(8))}`,
      startDate: todayIst,
      timeZone: 'Asia/Kolkata',
      categoryId: cats.rent,
    });
    const rent = await txByAmount(2_500_000);
    expect(rent).toHaveLength(1);
    expect(rent[0]).toMatchObject({ id: sms, categoryId: cats.rent });
    expect(rent[0]!.seenIn.sort()).toEqual(['recurring', 'sms']);

    // the schedule added it first: the SMS for it is the same payment
    await push(me, 'money.recurring', v7(), {
      title: 'Gym membership',
      merchant: 'Cult Gym',
      amountMinor: 150_000,
      rrule: `FREQ=MONTHLY;BYMONTHDAY=${Number(todayIst.slice(8))}`,
      startDate: todayIst,
      timeZone: 'Asia/Kolkata',
    });
    const [added] = await txByAmount(150_000);
    expect(added).toMatchObject({ source: 'recurring' });
    const r = await push(me, 'money.transaction', v7(), {
      amountMinor: 150_000,
      direction: 'debit',
      occurredAt: new Date(now - 3_600_000).toISOString(),
      merchant: 'CULT GYM',
      source: 'sms',
      reviewed: false,
    });
    expect(r.body.rejected[0]).toMatchObject({ reason: 'duplicate', existingId: added!.id });
    expect((await txByAmount(150_000))[0]!.seenIn.sort()).toEqual(['recurring', 'sms']);
  });

  it('typed entries keep their own rows, and a refundOf must be the person’s', async () => {
    const theirs = v7();
    await push(friend, 'money.transaction', theirs, {
      amountMinor: 999,
      occurredAt: new Date().toISOString(),
      source: 'manual',
    });
    const r = await push(me, 'money.transaction', v7(), {
      amountMinor: 999,
      direction: 'credit',
      occurredAt: new Date().toISOString(),
      refundOf: theirs,
    });
    expect(r.body.rejected[0].reason).toBe('unknown payment');
  });
});

describe('bills (spec 0027 §C, AC4)', () => {
  it('a card statement mail becomes a bill; the payment received on the card marks it paid', async () => {
    const due = plusDays(todayIst, 5);
    gmail({
      from: 'HDFC Bank Credit Cards <emailstatements.cards@hdfcbank.net>',
      subject: 'Your HDFC Bank Credit Card Statement',
      text: `Dear Card Member,\nYour statement for HDFC Bank Credit Card ending 4321 has been generated.\nTotal Amount Due: Rs. 18,450.00\nMinimum Amount Due: Rs. 920.00\nPayment Due Date: ${dmy(due)}\nPlease pay on time. ${BODY_MARK}`,
      at: new Date(now - 30 * 60_000).toISOString(),
    });
    // the same statement in the other mailbox is the same bill
    imapMail({
      from: 'HDFC Bank Credit Cards <emailstatements.cards@hdfcbank.net>',
      subject: 'Your HDFC Bank Credit Card Statement',
      text: `Dear Card Member,\nYour statement for HDFC Bank Credit Card ending 4321 has been generated.\nTotal Amount Due: Rs. 18,450.00\nMinimum Amount Due: Rs. 920.00\nPayment Due Date: ${dmy(due)}\nPlease pay on time.`,
      at: new Date(now - 30 * 60_000).toISOString(),
    });
    expect(await mail.run(me.user.id)).toMatchObject({ bills: 2, payments: 0 });
    const mine = () => db.select().from(moneyBills).where(eq(moneyBills.ownerId, me.user.id));
    const [bill, ...more] = await mine();
    expect(more).toHaveLength(0);
    const [card] = await txByAmount(149900);
    expect(bill).toMatchObject({
      title: 'HDFC card bill ··4321',
      amountMinor: 1_845_000,
      minDueMinor: 92_000,
      dueDate: due,
      source: 'email',
      status: 'due',
      accountId: card!.accountId,
    });
    expect(bill!.ref).toMatch(/^mail:[0-9a-f]{32}$/);
    // it's in Upcoming
    const ins = (await api(me, 'GET', '/money/insights')).body;
    expect(ins.upcoming).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'bill', id: bill!.id, date: due })]),
    );

    gmail({
      from: 'HDFC Bank Credit Cards <alerts@hdfcbank.net>',
      subject: 'Payment received on your Credit Card',
      text: `Dear Card Member,\nPayment of Rs 18,450.00 has been received towards your HDFC Bank Credit Card ending 4321 on ${ist(now).date}. Thank you.`,
      at: new Date(now - 5 * 60_000).toISOString(),
    });
    await mail.run(me.user.id);
    const [paid] = await mine();
    const [payment] = await txByAmount(1_845_000);
    expect(paid).toMatchObject({ status: 'paid', paidTxId: payment!.id });
  });

  it('reminders 3 days and 1 day before; Remind tomorrow and Mark paid work from the notification', async () => {
    const id = v7();
    await push(me, 'money.bill', id, {
      title: 'Airtel broadband bill',
      amountMinor: 99_900,
      dueDate: plusDays(todayIst, 3),
      source: 'manual',
    });
    expect(await bills.remind(me.user.id, { anyHour: true })).toBe(1);
    expect(await bills.remind(me.user.id, { anyHour: true })).toBe(0); // once
    const n1 = (await moneyInbox()).find((x) => x.kind === 'bill' && x.title.startsWith('Airtel'));
    expect(n1.actions.map((a: any) => a.id)).toEqual(['bill.paid', 'bill.tomorrow']);
    await api(me, 'POST', `/notifications/${n1.id}/actions/bill.tomorrow`, {});
    const [b] = await db.select().from(moneyBills).where(eq(moneyBills.id, id));
    expect(b!.remindOn).toBe(plusDays(todayIst, 1));
    await api(me, 'POST', `/notifications/${n1.id}/actions/bill.paid`, {}).catch(() => undefined);
    // the dismissed one can still be acted on from the inbox history; Mark paid files it
    const [after] = await db.select().from(moneyBills).where(eq(moneyBills.id, id));
    expect(after!.status).toBe('paid');
  });

  it('a bill in the smart inbox is added once; someone else’s item is not found', async () => {
    const [item] = await db
      .insert(inboxItems)
      .values({
        ownerId: me.user.id,
        connectionId: 'c1',
        externalId: 'x1',
        account: 'asha@zoho.test',
        provider: 'zoho',
        fromName: 'BESCOM',
        subject: 'Electricity bill',
        category: 'bill',
        amountMinor: 184_000,
        dueDate: plusDays(todayIst, 9),
      })
      .returning();
    const first = await api(me, 'POST', `/money/bills/from-inbox/${item!.id}`);
    expect(first.body).toMatchObject({ created: true });
    expect((await api(me, 'POST', `/money/bills/from-inbox/${item!.id}`)).body).toEqual({
      id: first.body.id,
      created: false,
    });
    const [b] = await db.select().from(moneyBills).where(eq(moneyBills.id, first.body.id));
    expect(b).toMatchObject({ title: 'BESCOM bill', source: 'inbox', amountMinor: 184_000 });
    expect((await api(friend, 'POST', `/money/bills/from-inbox/${item!.id}`)).status).toBe(404);
    const [news] = await db
      .insert(inboxItems)
      .values({
        ownerId: me.user.id,
        connectionId: 'c1',
        externalId: 'x2',
        account: 'a',
        provider: 'zoho',
        category: 'update',
      })
      .returning();
    expect((await api(me, 'POST', `/money/bills/from-inbox/${news!.id}`)).status).toBe(400);

    // a debit naming the biller marks it paid
    const pay = v7();
    await push(me, 'money.transaction', pay, {
      amountMinor: 184_000,
      direction: 'debit',
      occurredAt: new Date().toISOString(),
      merchant: 'BESCOM',
      source: 'manual',
    });
    const [paid] = await db.select().from(moneyBills).where(eq(moneyBills.id, first.body.id));
    expect(paid).toMatchObject({ status: 'paid', paidTxId: pay });
  });

  it('a bill’s card and payment must be the person’s own', async () => {
    const [card] = await txByAmount(149900);
    const r = await push(friend, 'money.bill', v7(), {
      title: 'Not mine',
      amountMinor: 100,
      dueDate: todayIst,
      accountId: card!.accountId,
    });
    expect(r.body.rejected[0].reason).toBe('unknown account');
    const pulled = (await api(friend, 'GET', '/sync/pull?cursor=0')).body.changes as any[];
    expect(pulled.some((c) => c.entity === 'money.bill')).toBe(false);
  });
});

describe('refunds (spec 0027 §D)', () => {
  it('a reversal by mail is offered as a refund of the earlier payment; Yes links it', async () => {
    const orig = v7();
    await push(me, 'money.transaction', orig, {
      amountMinor: 120_000,
      direction: 'debit',
      occurredAt: new Date(now - 4 * 86_400_000).toISOString(),
      merchant: 'Flipkart',
      categoryId: cats.shopping,
      source: 'manual',
    });
    gmail({
      from: 'HDFC Bank InstaAlerts <alerts@hdfcbank.net>',
      subject: 'Reversal on your HDFC Bank Credit Card',
      text: `Dear Card Member,\nReversal of Rs 1,200.00 for transaction at FLIPKART has been credited to your HDFC Bank Credit Card ending 4321 on ${ist(now).date}.\nWarm Regards,\nHDFC Bank`,
      at: new Date(now - 2 * 60_000).toISOString(),
    });
    await mail.run(me.user.id);
    const [credit] = (await txByAmount(120_000)).filter((t) => t.direction === 'credit');
    expect(credit).toMatchObject({ source: 'email', counted: false, reviewed: false });
    const q = (await moneyInbox()).find((x) => x.title.startsWith('Refund from Flipkart for ₹1,200'));
    expect(q.actions).toEqual([
      { id: `refund.${orig}`, label: 'Yes' },
      { id: 'refund.no', label: 'No' },
    ]);
    await api(me, 'POST', `/notifications/${q.id}/actions/refund.${orig}`, {});
    const [linked] = await db.select().from(moneyTransactions).where(eq(moneyTransactions.id, credit!.id));
    expect(linked).toMatchObject({
      refundOf: orig,
      counted: true,
      reviewed: true,
      categoryId: cats.shopping,
    });
  });
});

describe('the glance and insights', () => {
  it('glance counts what is to check and shows where each payment was seen', async () => {
    const gl = (await api(me, 'GET', '/money/glance')).body;
    expect(gl.toCheck).toBe(gl.toReview);
    expect(gl.toCheck).toBeGreaterThan(0);
    expect(gl.recent.every((r: any) => Array.isArray(r.seenIn) && r.seenIn.length > 0)).toBe(true);
    const ins = (await api(me, 'GET', '/money/insights')).body;
    expect(ins).toHaveProperty('pace');
    expect(Array.isArray(ins.upcoming)).toBe(true);
    // the other person sees none of it
    expect(
      (await api(friend, 'GET', '/money/glance')).body.recent.some((r: any) => r.amountMinor !== 999),
    ).toBe(false);
  });
});

describe('privacy (AC3)', () => {
  it('no mail body in the database, the logs or AI calls', async () => {
    const tables = (await db.execute(
      sql`select tablename from pg_tables where schemaname = 'public'`,
    )) as unknown as { tablename: string }[];
    for (const { tablename } of tables) {
      const rows = await db.execute(sql.raw(`select row_to_json(t)::text as j from "${tablename}" t`));
      expect(JSON.stringify(rows), tablename).not.toContain(BODY_MARK);
      expect(JSON.stringify(rows), tablename).not.toContain('Never share your OTP');
    }
    expect(logs.join('\n')).not.toContain(BODY_MARK);
    expect(logs.some((l) => /mail from hdfcbank\.net: payment/.test(l))).toBe(true);
    expect(logs.some((l) => /mail from hdfcbank\.net: ignore\/auth-failed/.test(l))).toBe(true);
    expect(JSON.stringify(fake.calls)).not.toContain(BODY_MARK);
    expect(fake.calls.some((c: any) => JSON.stringify(c).includes('AMAZON PAY'))).toBe(false);
    // only hashes of what was read are kept
    const seen = await db
      .select()
      .from(moneyMailSeen)
      .where(and(eq(moneyMailSeen.ownerId, me.user.id)));
    expect(seen.every((s) => /^[0-9a-f]{64}$/.test(s.hash))).toBe(true);
  });
});
