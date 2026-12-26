import { Hlc, type SessionResponse, type StatementRead } from '@orvyn/contracts';
import ExcelJS from 'exceljs';
import { and, eq, isNull } from 'drizzle-orm';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db } from '../src/db/db.module';
import { AiService } from '../src/modules/ai/ai.service';
import { FakeModel } from '../src/modules/ai/fake.model';
import { users } from '../src/modules/auth/auth.schema';
import {
  moneyCategories,
  moneyImportRows,
  moneyPoints,
  moneyTransactions,
} from '../src/modules/money/money.schema';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

/**
 * Money v3 step 4 (spec 0034 §7, ADR-0024): statements read on the server in memory, proved, matched one to one,
 * brought in on the person's word, and undone. Made-up banks, names, numbers and amounts only.
 */

/** A small text PDF: each cell drawn where it is asked, in Helvetica. */
function makePdf(pages: { x: number; y: number; text: string }[][]): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const objs: string[] = [];
  const pageIds = pages.map((_, i) => 4 + i * 2);
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  pages.forEach((cells, i) => {
    const stream = cells.map((c) => `BT /F1 9 Tf 1 0 0 1 ${c.x} ${c.y} Tm (${esc(c.text)}) Tj ET`).join('\n');
    objs[pageIds[i]!] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[i]! + 1} 0 R >>`;
    objs[pageIds[i]! + 1] =
      `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`;
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(out, 'latin1');
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** A bank statement as a PDF: the header, then one line per row, the header again on a new page every 4 rows. */
function bankPdf(
  rows: [string, string, string, string, string][],
  opts: { opening: string; closing: string },
) {
  const head = (y: number) => [
    { x: 40, y, text: 'Date' },
    { x: 110, y, text: 'Narration' },
    { x: 330, y, text: 'Withdrawal' },
    { x: 420, y, text: 'Deposit' },
    { x: 500, y, text: 'Balance' },
  ];
  const pages: { x: number; y: number; text: string }[][] = [];
  let page = [
    { x: 40, y: 800, text: 'Federal Bank' },
    { x: 40, y: 785, text: 'Account No: XXXXXXXX4417' },
    { x: 40, y: 770, text: `Opening Balance : ${opts.opening}` },
    ...head(740),
  ];
  let y = 720;
  rows.forEach((r, i) => {
    if (i && i % 4 === 0) {
      pages.push(page);
      page = head(740);
      y = 720;
    }
    const xs = [40, 110, 345, 425, 500];
    r.forEach((t, k) => t && page.push({ x: xs[k]!, y, text: t }));
    y -= 18;
  });
  page.push({ x: 40, y: y - 10, text: `Closing Balance : ${opts.closing}` });
  pages.push(page);
  return makePdf(pages);
}

let h: Harness;
let db: Db;
let me: SessionResponse;
let friend: SessionResponse;
const clock = new Hlc('dev');
const api = <T = any>(who: SessionResponse, method: string, path: string, body?: unknown) =>
  call<T>(h, method, path, { token: who.accessToken, body });
const push = (who: SessionResponse, entity: string, id: string, fields: Record<string, unknown>) =>
  api(who, 'POST', '/sync/push', {
    mutations: [{ mutationId: v7(), entity, entityId: id, op: 'upsert', fields, hlc: clock.tick() }],
  });
const make = async (who: SessionResponse, entity: string, fields: Record<string, unknown>) => {
  const id = v7();
  const r = await push(who, entity, id, fields);
  expect(r.body.rejected, entity).toEqual([]);
  return id;
};
/** the file's bytes as the body, as the apps send it */
const send = async (who: SessionResponse, bytes: Buffer, name: string, type: string, password?: string) => {
  const res = await h.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: 'POST',
      url: '/money/statements',
      headers: {
        authorization: `Bearer ${who.accessToken}`,
        'content-type': type,
        'x-file-name': encodeURIComponent(name),
        ...(password ? { 'x-statement-password': password } : {}),
      },
      payload: bytes,
    });
  return { status: res.statusCode, body: res.json() as StatementRead };
};
const live = (ownerId: string) =>
  db
    .select()
    .from(moneyTransactions)
    .where(and(eq(moneyTransactions.ownerId, ownerId), isNull(moneyTransactions.deletedAt)));

const DEC = bankPdf(
  [
    ['01/12/2026', 'UPI-CAFE NILGIRI-432112345678', '240.00', '', '9,760.00'],
    ['02/12/2026', 'NEFT CR-ACME SALARY', '', '50,000.00', '59,760.00'],
    ['03/12/2026', 'ATM CASH WDL MG ROAD', '2,000.00', '', '57,760.00'],
    ['04/12/2026', 'UPI-METRO CARD-metro@ybl', '50.00', '', '57,710.00'],
    ['05/12/2026', 'UPI-METRO CARD-metro@ybl', '50.00', '', '57,660.00'],
  ],
  { opening: '10,000.00', closing: '57,660.00' },
);

beforeAll(async () => {
  h = await startApp();
  db = h.app.get<Db>(DB);
  me = (await signIn(h, OWNER)).body;
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'friend4@example.test',
    entitlements: ['money'],
  });
  friend = (await signIn(h, 'friend4@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
});
afterAll(async () => {
  await h.close();
});

describe('statements (spec 0034 §7)', () => {
  let bank: string;
  let cash: string;
  let sms: string;
  let lunch: string;
  let first: StatementRead;

  it('a PDF is read in memory: its account found, the sum proved, rows matched and suggested', async () => {
    bank = await make(me, 'money.account', {
      name: 'Federal Savings',
      kind: 'bank',
      institution: 'Federal',
      last4: '4417',
    });
    cash = await make(me, 'money.account', { name: 'Cash', kind: 'cash' });
    // the bank SMS saw the coffee, with its UPI number
    sms = await make(me, 'money.transaction', {
      accountId: bank,
      amountMinor: 24000,
      direction: 'debit',
      occurredAt: '2026-12-01T08:00:00.000Z',
      merchant: 'Cafe Nilgiri',
      source: 'sms',
      refNo: '432112345678',
    });
    // typed by hand, on the bank account by mistake
    lunch = await make(me, 'money.transaction', {
      accountId: bank,
      amountMinor: 18000,
      direction: 'debit',
      occurredAt: '2026-12-03T07:00:00.000Z',
      merchant: 'Lunch',
      source: 'manual',
    });
    const r = await send(me, DEC, 'federal-dec.pdf', 'application/pdf');
    expect(r.status).toBe(200);
    first = r.body;
    expect(first).toMatchObject({
      same: false,
      kind: 'bank',
      institution: 'Federal',
      last4: '4417',
      accountId: bank,
      from: '2026-12-01',
      to: '2026-12-05',
      proof: { ok: true },
      missing: [lunch],
    });
    expect(first.rows.map((x) => [x.match.kind, x.suggestion.kind, x.group])).toEqual([
      ['same', 'spend', 'here'],
      ['new', 'came-in', 'income'],
      ['new', 'atm', 'moved'],
      ['new', 'spend', 'spend'],
      ['new', 'spend', 'spend'],
    ]);
    // nothing but the import's own record changed
    expect(await live(me.user.id)).toHaveLength(2);
    // long numbers never kept
    const kept = await db.select().from(moneyImportRows).where(eq(moneyImportRows.importId, first.importId));
    expect(JSON.stringify(kept)).not.toContain('XXXXXXXX4417');
  });

  it('brought in: new rows added, the coffee joined, the lunch moved to Cash, balances kept as statement figures', async () => {
    const r = await api(me, 'POST', `/money/statements/${first.importId}/bring-in`, {
      accountId: bank,
      answers: { '4': { kind: 'leave' } },
      missing: { [lunch]: 'cash' },
    });
    expect(r.status).toBe(200);
    // the shop nobody knows comes in "to check" (spec 0037 §3)
    expect(r.body).toEqual({ added: 3, joined: 1, toCheck: 1, points: 5 });
    const txs = await live(me.user.id);
    const coffee = txs.find((t) => t.id === sms)!;
    expect(coffee.seenIn).toEqual(['sms', 'statement']);
    expect(coffee.fingerprint).toBe(`${bank}|2026-12-01|24000|debit|976000`);
    const atm = txs.find((t) => t.rawMerchant.startsWith('ATM'))!;
    expect(atm).toMatchObject({ transfer: true, counted: false, toAccountId: cash, source: 'statement' });
    expect(txs.find((t) => t.id === lunch)!.accountId).toBe(cash);
    const pts = await db.select().from(moneyPoints).where(eq(moneyPoints.ownerId, me.user.id));
    expect(pts.filter((p) => p.source === 'statement')).toHaveLength(5);
    const again = await api(me, 'POST', `/money/statements/${first.importId}/bring-in`, { accountId: bank });
    expect(again.status).toBe(400);
  });

  it('the very same file again: nothing new in it; an overlapping one adds only what is new', async () => {
    const same = await send(me, DEC, 'federal-dec-copy.pdf', 'application/pdf');
    expect(same.body.same).toBe(true);
    expect(same.body.importId).toBe(first.importId);
    const overlap = bankPdf(
      [
        ['04/12/2026', 'UPI-METRO CARD-metro@ybl', '50.00', '', '57,710.00'],
        ['05/12/2026', 'UPI-METRO CARD-metro@ybl', '50.00', '', '57,660.00'],
        ['06/12/2026', 'UPI-ZEPHYR MART', '1,000.00', '', '56,660.00'],
      ],
      { opening: '57,760.00', closing: '56,660.00' },
    );
    const r = await send(me, overlap, 'federal-week.pdf', 'application/pdf');
    expect(r.status).toBe(200);
    // the 4th was brought in, the 5th was left out last time: it is new
    expect(r.body.rows.map((x) => x.match.kind)).toEqual(['same', 'new', 'new']);
    const before = (await live(me.user.id)).length;
    const b = await api(me, 'POST', `/money/statements/${r.body.importId}/bring-in`, { accountId: bank });
    expect(b.body).toMatchObject({ added: 2, joined: 1 });
    expect(await live(me.user.id)).toHaveLength(before + 2);

    // undo takes the whole import back
    const u = await api(me, 'POST', `/money/statements/${r.body.importId}/undo`);
    expect(u.body).toEqual({ undone: true, blockedBy: null });
    expect(await live(me.user.id)).toHaveLength(before);
  });

  it('undo is refused, by name, when a payment it added was changed since', async () => {
    const atm = (await live(me.user.id)).find((t) => t.rawMerchant.startsWith('ATM'))!;
    await db
      .update(moneyTransactions)
      .set({ note: 'for the plumber', updatedAt: new Date(Date.now() + 120_000) })
      .where(eq(moneyTransactions.id, atm.id));
    const u = await api(me, 'POST', `/money/statements/${first.importId}/undo`);
    expect(u.body.undone).toBe(false);
    expect(u.body.blockedBy).toContain('₹2,000');
    await db
      .update(moneyTransactions)
      .set({ updatedAt: atm.updatedAt })
      .where(eq(moneyTransactions.id, atm.id));
    const ok = await api(me, 'POST', `/money/statements/${first.importId}/undo`);
    expect(ok.body.undone).toBe(true);
    const txs = await live(me.user.id);
    expect(txs.map((t) => t.id).sort()).toEqual([sms, lunch].sort());
    expect(txs.find((t) => t.id === sms)!.seenIn).toEqual(['sms']);
    expect(txs.find((t) => t.id === lunch)!.accountId).toBe(bank);
  });

  it('Excel and CSV come through the same path; a scanned picture and junk are refused plainly', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Statement');
    ws.addRow(['Txn Date', 'Description', 'Debit', 'Credit', 'Balance']);
    ws.addRow([new Date(Date.UTC(2026, 11, 7)), 'UPI-ASHA', 100, null, 900]);
    ws.addRow([new Date(Date.UTC(2026, 11, 8)), 'NEFT ACME', null, 500, 1400]);
    const xlsx = Buffer.from(await wb.xlsx.writeBuffer());
    const x = await send(me, xlsx, 'statement.xlsx', 'application/octet-stream');
    expect(x.status).toBe(200);
    expect(x.body.rows.map((r) => [r.date, r.direction, r.amountMinor])).toEqual([
      ['2026-12-07', 'debit', 10000],
      ['2026-12-08', 'credit', 50000],
    ]);
    const csv = Buffer.from(
      'Date,Narration,Withdrawal,Deposit,Balance\n09/12/2026,UPI-BOOKS,300.00,,1100.00\n',
    );
    const c = await send(me, csv, 'statement.csv', 'text/csv');
    expect(c.body.rows[0]).toMatchObject({ date: '2026-12-09', amountMinor: 30000, direction: 'debit' });
    const scanned = await send(me, makePdf([[]]), 'scan.pdf', 'application/pdf');
    expect(scanned.status).toBe(400);
    expect((scanned.body as never as { error: { code: string } }).error.code).toBe('scanned');
    const junk = await send(me, Buffer.from('hello there'), 'notes.txt', 'text/plain');
    expect((junk.body as never as { error: { code: string } }).error.code).toBe('no_rows');
  });

  it('a person’s statements and payments are theirs alone', async () => {
    const r = await send(me, DEC, 'federal-dec.pdf', 'application/pdf');
    const theirs = await api(friend, 'POST', `/money/statements/${r.body.importId}/bring-in`, {
      accountId: bank,
    });
    expect(theirs.status).toBe(404);
    expect((await api(friend, 'POST', `/money/statements/${r.body.importId}/undo`)).status).toBe(404);
    // the friend's own statement never sees my payments, and can't join one by naming it
    const fb = await make(friend, 'money.account', {
      name: 'Federal',
      kind: 'bank',
      institution: 'Federal',
      last4: '4417',
    });
    const f = await send(friend, DEC, 'federal-dec.pdf', 'application/pdf');
    expect(f.body.accountId).toBe(fb);
    expect(f.body.rows.every((x) => x.match.kind === 'new')).toBe(true);
    const b = await api(friend, 'POST', `/money/statements/${f.body.importId}/bring-in`, {
      accountId: fb,
      answers: { '0': { kind: 'join', txId: sms } },
    });
    expect(b.body.joined).toBe(0);
    const coffee = (await live(me.user.id)).find((t) => t.id === sms)!;
    expect(coffee.seenIn).toEqual(['sms']);
    expect(
      (await api(friend, 'POST', `/money/statements/${f.body.importId}/account`, { accountId: bank })).status,
    ).toBe(404);
  });
});

/** Spec 0037: an import cleans what the bank printed, says what each payment was, and counts only spending. */
describe('an import that tidies (spec 0037)', () => {
  const HEAD = 'Tran Date,CHQNO,PARTICULARS,DR,CR,BAL,SOL';
  const raw = (rows: string[]) =>
    Buffer.from(
      `Name :- ASHA RANI VERMA\nStatement of Axis Account No :- 921010012348826\nIFSC Code : UTIB0001234\n\n${HEAD}\n${rows.join('\n')}\n`,
    );
  let asha: SessionResponse;
  let axis: string;
  let fake: FakeModel;
  const cat = async (slug: string) => {
    const all = await db.select().from(moneyCategories).where(eq(moneyCategories.ownerId, asha.user.id));
    return all.find((c) => c.slug === slug)!.id;
  };
  const kinds = (r: StatementRead) => r.rows.map((x) => [x.payee, x.suggestion.kind, x.suggestion.category]);

  beforeAll(async () => {
    const inv = await api(me, 'POST', '/admin/invites', {
      email: 'asha@example.test',
      entitlements: ['money'],
    });
    asha = (await signIn(h, 'asha@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
    await db.update(users).set({ name: 'Asha Verma' }).where(eq(users.id, asha.user.id));
    await api(asha, 'POST', '/money/setup', {});
    axis = await make(asha, 'money.account', {
      name: 'Axis',
      kind: 'bank',
      institution: 'Axis',
      last4: '8826',
    });
    await make(asha, 'money.account', { name: 'SBI', kind: 'bank', institution: 'SBI', last4: '9911' });
    fake = h.app.get(AiService).model as FakeModel;
  });

  let first: StatementRead;
  it('names are cleaned, people and own transfers told apart, and the AI asked only about unknown shops', async () => {
    fake.calls.length = 0;
    fake.handlers['money.tidy'] = (text) => ({
      rows: text.split('\n').map((line, i) => ({
        i,
        name: /kuber/i.test(line) ? 'Kuber Store' : 'Zz Nonsense',
        kind: 'spend',
        category: /kuber/i.test(line) ? 'Groceries' : 'No Such Category',
        sure: true,
      })),
    });
    const r = await send(
      asha,
      raw([
        '01-12-2026,,UPI/P2M/432112345601/kuber store and /Sent u/YES BANK LIMITED YBS,35.00,,9965.00,1',
        '02-12-2026,,UPI/P2A/432112345602/RAVI KUMAR /Sent u/HDFC BANK,500.00,,9465.00,1',
        '03-12-2026,,IMPS/P2A/432112345603//X559911/STATE BANKOFINDIA/,1000.00,,8465.00,1',
        '04-12-2026,,UPI/P2A/432112345604/ASHA RANI/HDFC/Sent fro/,,2000.00,10465.00,1',
        '05-12-2026,,UPI/P2M/432112345605/ORBIT NINE /Paid v/AXIS BANK,70.00,,10395.00,1',
        '06-12-2026,,UPI/P2A/432112345606/RAVI KUM/HDFC/back/,,100.00,10495.00,1',
        '07-12-2026,,NEFT/HDFCH01234567890/ACME PVT LTD/HDFC BANK/0001Salary Dec 2026,,5000.00,15495.00,1',
      ]),
      '921010012348826.csv',
      'text/csv',
    );
    expect(r.status).toBe(200);
    first = r.body;
    expect(first).toMatchObject({ institution: 'Axis', last4: '8826', accountId: axis, proof: { ok: true } });
    expect(kinds(first).slice(0, 6)).toEqual([
      ['Kuber Store', 'spend', 'groceries'],
      ['Ravi Kumar', 'person', 'transfers'],
      ['SBI ··9911', 'transfer', 'transfers'],
      ['Asha Rani', 'transfer', 'transfers'],
      ['Orbit Nine', 'spend', null],
      ['Ravi Kumar', 'person', 'transfers'],
    ]);
    expect(first.rows[6]!.suggestion).toMatchObject({ kind: 'came-in', category: 'salary' });
    const sent = fake.calls.filter((c) => c.task === 'money.tidy');
    expect(sent).toHaveLength(1);
    // shops' names only: no figure, no reference, nobody's name
    expect(sent[0]!.text.replace(/^\d+:/gm, '')).not.toMatch(/\d/);
    expect(sent[0]!.text).not.toMatch(/ravi|asha/i);
  });

  it('brought in clean: only spending and income count, transfers stay but never count, the unknown is to check', async () => {
    fake.calls.length = 0;
    const look = await api<StatementRead>(asha, 'POST', `/money/statements/${first.importId}/account`, {
      accountId: axis,
    });
    expect(look.body.last4).toBe('8826');
    expect(kinds(look.body)).toEqual(kinds(first)); // what was seen is what comes in
    const b = await api(asha, 'POST', `/money/statements/${first.importId}/bring-in`, { accountId: axis });
    expect(b.body).toMatchObject({ added: 7, toCheck: 1 });
    expect(fake.calls).toHaveLength(0);
    const by = new Map((await live(asha.user.id)).map((t) => [`${t.merchant}|${t.direction}`, t]));
    const groceries = await cat('groceries');
    const moves = await cat('transfers');
    expect(by.get('Kuber Store|debit')).toMatchObject({
      counted: true,
      transfer: false,
      reviewed: true,
      categoryId: groceries,
    });
    expect(by.get('Ravi Kumar|debit')).toMatchObject({
      counted: false,
      transfer: false,
      reviewed: true,
      categoryId: moves,
    });
    expect(by.get('SBI ··9911|debit')).toMatchObject({ counted: false, transfer: true });
    expect(by.get('Asha Rani|credit')).toMatchObject({ counted: false, transfer: true });
    expect(by.get('Orbit Nine|debit')).toMatchObject({ counted: true, reviewed: false, categoryId: null });
  });

  it('next time it files the same names the way the person did, without the AI', async () => {
    const orbit = (await live(asha.user.id)).find((t) => t.merchant === 'Orbit Nine')!;
    await push(asha, 'money.transaction', orbit.id, { categoryId: await cat('food'), reviewed: true });
    expect(
      (await api(asha, 'POST', '/money/rules', { merchant: 'Kuber Store', action: 'person', always: true }))
        .status,
    ).toBe(204);
    fake.calls.length = 0;
    const r = await send(
      asha,
      raw([
        '08-12-2026,,UPI/P2M/432112345611/ORBIT NINE /Paid v/AXIS BANK,90.00,,15405.00,1',
        '09-12-2026,,UPI/P2M/432112345612/Kuber store /Sent u/YES BANK LIMITED YBS,20.00,,15385.00,1',
      ]),
      'axis.csv',
      'text/csv',
    );
    expect(r.body.rows.map((x) => [x.payee, x.suggestion.kind, x.suggestion.by])).toEqual([
      ['Orbit Nine', 'spend', 'you'],
      ['Kuber Store', 'person', 'you'],
    ]);
    expect(fake.calls).toHaveLength(0);
  });

  it('answers: a category for one, “doesn’t count” for another; a joined payment gets what it was missing, and undo takes it off', async () => {
    const seen = await make(asha, 'money.transaction', {
      accountId: axis,
      amountMinor: 50000,
      direction: 'debit',
      occurredAt: '2026-12-12T08:00:00.000Z',
      merchant: '',
      reviewed: false,
      source: 'sms',
      refNo: '432112345621',
    });
    const r = await send(
      asha,
      raw([
        '12-12-2026,,UPI/P2A/432112345621/MEERA NAIR /Sent u/HDFC BANK,500.00,,900.00,1',
        '13-12-2026,,UPI/P2A/432112345622/TEA UNCLE /Sent u/HDFC BANK,30.00,,870.00,1',
        '14-12-2026,,UPI/P2M/432112345623/SWIGGY /Sent u/HDFC BANK,200.00,,670.00,1',
      ]),
      'axis2.csv',
      'text/csv',
    );
    expect(r.body.rows[0]!.match.kind).toBe('same');
    const food = await cat('food');
    const b = await api(asha, 'POST', `/money/statements/${r.body.importId}/bring-in`, {
      accountId: axis,
      answers: { '1': { kind: 'spend', categoryId: food }, '2': { kind: 'person' } },
    });
    expect(b.body).toMatchObject({ added: 2, joined: 1, toCheck: 0 });
    const txs = await live(asha.user.id);
    expect(txs.find((t) => t.id === seen)).toMatchObject({
      merchant: 'Meera Nair',
      counted: false,
      transfer: false,
    });
    expect(txs.find((t) => t.merchant === 'Tea Uncle')).toMatchObject({ counted: true, categoryId: food });
    expect(txs.find((t) => t.merchant === 'Swiggy')).toMatchObject({ counted: false, transfer: false });
    expect((await api(asha, 'POST', `/money/statements/${r.body.importId}/undo`)).body.undone).toBe(true);
    expect((await live(asha.user.id)).find((t) => t.id === seen)).toMatchObject({
      merchant: '',
      counted: true,
      categoryId: null,
    });
  });

  it('headings the rules don’t know: the AI says which column is which, from masked lines', async () => {
    fake.calls.length = 0;
    fake.handlers['money.columns'] = () => ({ header: 0, date: 0, desc: 1, debit: 2, credit: 3, balance: 4 });
    const r = await send(
      asha,
      Buffer.from('Fecha,Concepto,Cargo,Abono,Saldo\n15-12-2026,UPI-NILA STORES-nila@ybl,40.00,,600.00\n'),
      'export.csv',
      'text/csv',
    );
    expect(r.status).toBe(200);
    expect(r.body.rows[0]).toMatchObject({ date: '2026-12-15', amountMinor: 4000, direction: 'debit' });
    const text = fake.calls.find((c) => c.task === 'money.columns')!.text;
    expect(text).toContain('Concepto');
    expect(text).not.toMatch(/nila|40\.00/i);
  });

  it('the AI failing changes nothing but the unknown names; another account of the same bank is asked about', async () => {
    fake.handlers['money.tidy'] = () => {
      throw new Error('down');
    };
    const other = Buffer.from(
      `Statement of Axis Account No :- 921010012347755\n\n${HEAD}\n16-12-2026,,UPI/P2M/432112345631/BLUE KITE /Paid v/AXIS BANK,70.00,,500.00,1\n`,
    );
    const r = await send(asha, other, 'other.csv', 'text/csv');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ last4: '7755', accountId: null, choices: [axis] });
    expect(r.body.rows[0]).toMatchObject({ payee: 'Blue Kite', suggestion: { by: 'none', sure: false } });
  });
});
