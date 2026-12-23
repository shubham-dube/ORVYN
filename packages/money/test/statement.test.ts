import { describe, expect, it } from 'vitest';
import {
  fingerprints,
  groupOf,
  type HeldPayment,
  linesOf,
  matchStatement,
  prove,
  readPdfLines,
  readTable,
  statementAmount,
  suggestRow,
  type TextItem,
} from '../src/statement';

/** Statements (spec 0034 §7, §13). Made-up banks, names, numbers and amounts only. */

const BANK: string[][] = [
  ['Federal Bank', '', '', '', ''],
  ['Account No: XXXXXXXX4417', '', '', '', ''],
  ['Statement period: 01/12/2026 to 05/12/2026', '', '', '', ''],
  ['Date', 'Narration', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
  ['', 'Opening Balance', '', '', '10,000.00'],
  ['01/12/26', 'UPI-CAFE NILGIRI-nilgiri@okaxis-432112345678-UPI', '240.00', '', '9,760.00'],
  ['02/12/26', 'NEFT CR-ACME SALARY', '', '50,000.00', '59,760.00'],
  ['03/12/26', 'ATM CASH WDL MG ROAD', '2,000.00', '', '57,760.00'],
  ['04/12/26', 'CREDIT CARD PAYMENT XX9911', '7,500.00', '', '50,260.00'],
  ['04/12/26', 'UPI-METRO CARD-metro@ybl-', '50.00', '', '50,210.00'],
  ['', 'cont. recharge', '', '', ''],
  ['05/12/26', 'UPI-METRO CARD-metro@ybl-', '50.00', '', '50,160.00'],
  ['', 'Closing Balance', '', '', '50,160.00'],
];

describe('reading a statement (spec 0034 §7)', () => {
  it('reads amounts as statements print them', () => {
    expect(statementAmount('1,23,456.78')).toEqual({ minor: 12345678, dr: null });
    expect(statementAmount('(2,000.00)')).toEqual({ minor: -200000, dr: true });
    expect(statementAmount('2,000.00 Dr')).toEqual({ minor: 200000, dr: true });
    expect(statementAmount('₹ 500 Cr')).toEqual({ minor: 50000, dr: false });
    expect(statementAmount('')).toBeNull();
    expect(statementAmount('UPI')).toBeNull();
  });

  it('a bank table: the account, the dates, opening and closing, every row, a description run onto the next line', () => {
    const s = readTable(BANK);
    expect(s).toMatchObject({
      kind: 'bank',
      institution: 'Federal',
      last4: '4417',
      from: '2026-12-01',
      to: '2026-12-05',
      openingMinor: 1000000,
      closingMinor: 5016000,
      skipped: 0,
    });
    expect(s.rows).toHaveLength(6);
    expect(s.rows[0]).toMatchObject({
      n: 0,
      date: '2026-12-01',
      payee: 'Cafe Nilgiri',
      amountMinor: 24000,
      direction: 'debit',
      balanceMinor: 976000,
      ref: '432112345678',
      refType: 'upi',
    });
    expect(s.rows[1]).toMatchObject({ direction: 'credit', amountMinor: 5000000 });
    expect(s.rows[4]!.description).toBe('UPI-METRO CARD-metro@ybl- cont. recharge');
    expect(prove(s)).toEqual({ ok: true, brokenAt: null, text: 'Opening + rows = closing.' });
  });

  it('newest first is turned round, and a broken running balance is found', () => {
    const [head, ...rest] = BANK.slice(3);
    const flipped = [head!, ...rest.filter((r) => r[0]).reverse()];
    const s = readTable(flipped);
    expect(s.rows.map((r) => r.date)).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-04',
      '2026-12-05',
    ]);
    const bad = readTable(
      BANK.map((r) => (r[1] === 'ATM CASH WDL MG ROAD' ? [...r.slice(0, 4), '57,000.00'] : r)),
    );
    expect(prove(bad)).toMatchObject({ ok: false, brokenAt: 2 });
  });

  it('one amount column with Dr/Cr in words, bracketed negatives, and a card statement', () => {
    const bank = readTable([
      ['Txn Date', 'Value Date', 'Description', 'Amount', 'Dr/Cr', 'Balance'],
      ['01-Dec-2026', '01-Dec-2026', 'Interest', '12.00', 'CR', '1,012.00'],
      ['02-Dec-2026', '02-Dec-2026', 'SMS charges', '(15.00)', '', '997.00'],
    ]);
    expect(bank.rows.map((r) => [r.direction, r.amountMinor])).toEqual([
      ['credit', 1200],
      ['debit', 1500],
    ]);
    const card = readTable(
      [
        ['Date', 'Transaction Details', 'Amount (Rs.)'],
        ['03/12/2026', 'ZEPHYR MART BENGALURU', '1,200.00'],
        ['04/12/2026', 'PAYMENT RECEIVED - THANK YOU', '5,000.00 Cr'],
        ['04/12/2026', 'FINANCE CHARGES', '310.00'],
      ],
      'Yarra Bank Credit Card Statement\nCard No: 4567 XXXX XXXX 9911\nPrevious Balance 6,000.00\nTotal Amount Due 2,510.00',
    );
    expect(card).toMatchObject({ kind: 'card', last4: '9911', openingMinor: 600000, closingMinor: 251000 });
    expect(card.rows.map((r) => r.direction)).toEqual(['debit', 'credit', 'debit']);
    expect(prove(card).ok).toBe(true);
    expect(suggestRow(card.rows[1]!, 'card').kind).toBe('card-bill');
    expect(suggestRow(card.rows[2]!, 'card')).toMatchObject({ kind: 'cost' });
  });

  it('a PDF: lines put under the header’s columns, the header again on page 2', () => {
    const t = (page: number, y: number, x: number, text: string, w = text.length * 5): TextItem => ({
      page,
      x,
      y,
      w,
      text,
    });
    const header = (page: number, y: number) => [
      t(page, y, 40, 'Date'),
      t(page, y, 110, 'Narration'),
      t(page, y, 330, 'Withdrawal'),
      t(page, y, 420, 'Deposit'),
      t(page, y, 500, 'Balance'),
    ];
    const items = [
      t(1, 800, 40, 'Quill Bank'),
      t(1, 785, 40, 'A/c No. 50100XXXX1234'),
      t(1, 770, 40, 'Opening Balance : 1,000.00'),
      ...header(1, 740),
      t(1, 720, 40, '01/12/2026'),
      t(1, 720, 110, 'UPI-ASHA'),
      // one cell drawn as two runs that touch
      t(1, 720, 150, '-PAYMENT', 40),
      t(1, 720, 345, '100.00'),
      t(1, 720, 500, '900.00'),
      ...header(2, 740),
      t(2, 720, 40, '02/12/2026'),
      t(2, 720, 110, 'NEFT ACME'),
      t(2, 720, 425, '500.00'),
      t(2, 720, 500, '1,400.00'),
      t(2, 700, 40, 'Closing Balance : 1,400.00'),
    ];
    const s = readPdfLines(linesOf(items));
    expect(s).toMatchObject({ institution: null, last4: '1234', openingMinor: 100000, closingMinor: 140000 });
    expect(s.rows.map((r) => [r.date, r.description, r.direction, r.amountMinor, r.balanceMinor])).toEqual([
      ['2026-12-01', 'UPI-ASHA-PAYMENT', 'debit', 10000, 90000],
      ['2026-12-02', 'NEFT ACME', 'credit', 50000, 140000],
    ]);
    expect(prove(s).ok).toBe(true);
  });
});

describe('matching, one to one (spec 0034 §7)', () => {
  const s = readTable(BANK);
  const prints = fingerprints(s);
  it('fingerprints carry the running balance; without one, equal rows on a day are numbered', () => {
    expect(prints[0]).toBe('2026-12-01|24000|debit|976000');
    const card = readTable(
      [
        ['Date', 'Details', 'Amount'],
        ['03/12/2026', 'COFFEE', '120.00'],
        ['03/12/2026', 'COFFEE', '120.00'],
      ],
      'Credit Card Statement',
    );
    expect(fingerprints(card)).toEqual(['2026-12-03|12000|debit|#1', '2026-12-03|12000|debit|#2']);
  });

  it('the same reference, close and only choice, more than one, and what the bank doesn’t have', () => {
    const held: HeldPayment[] = [
      // the SMS saw the coffee with its UPI number, a day late
      { id: 'sms-cafe', day: '2026-12-02', amountMinor: 24000, direction: 'debit', ref: '432112345678' },
      // salary seen by mail on the day after
      { id: 'mail-salary', day: '2026-12-03', amountMinor: 5000000, direction: 'credit' },
      // two equal metro top-ups, two rows: they pair in order
      { id: 'm1', day: '2026-12-04', amountMinor: 5000, direction: 'debit' },
      { id: 'm2', day: '2026-12-05', amountMinor: 5000, direction: 'debit' },
      // the ATM: two candidates for one row
      { id: 'atm-a', day: '2026-12-03', amountMinor: 200000, direction: 'debit' },
      { id: 'atm-b', day: '2026-12-04', amountMinor: 200000, direction: 'debit' },
      // typed by hand, not on the statement
      { id: 'cash-lunch', day: '2026-12-03', amountMinor: 18000, direction: 'debit' },
      // outside the statement's dates: not asked about
      { id: 'old', day: '2026-11-20', amountMinor: 999, direction: 'debit' },
    ];
    const { matches, missing } = matchStatement(s, held);
    expect(matches[0]).toEqual({ kind: 'same', txId: 'sms-cafe', why: 'The same reference number' });
    expect(matches[1]).toEqual({ kind: 'likely', txId: 'mail-salary', why: 'Same amount, 1 day apart' });
    expect(matches[2]).toMatchObject({ kind: 'unsure', txIds: ['atm-a', 'atm-b'] });
    expect(matches[3]).toEqual({ kind: 'new' });
    // equal rows on different days: each takes its own
    expect(matches[4]).toMatchObject({ kind: 'likely', txId: 'm1' });
    expect(matches[5]).toMatchObject({ kind: 'likely', txId: 'm2' });
    expect(missing).toEqual(['cash-lunch']);
  });

  it('two equal payments on the day: the one with the row’s name is it', () => {
    const held: HeldPayment[] = [
      { id: 'dropped', day: '2026-12-01', amountMinor: 24000, direction: 'debit', name: 'Tandoor Hut' },
      { id: 'typed', day: '2026-12-01', amountMinor: 24000, direction: 'debit', name: 'Cafe Nilgiri' },
    ];
    expect(matchStatement(s, held).matches[0]).toEqual({
      kind: 'likely',
      txId: 'typed',
      why: 'Same amount and name',
    });
    // no names: still asked
    const bare = held.map(({ name: _, ...h }) => h);
    expect(matchStatement(s, bare).matches[0]).toMatchObject({ kind: 'unsure', txIds: ['dropped', 'typed'] });
  });

  it('the same statement twice adds nothing: every row is the same by its fingerprint', () => {
    const held = s.rows.map((r, i) => ({
      id: `t${i}`,
      day: r.date,
      amountMinor: r.amountMinor,
      direction: r.direction,
      fingerprint: prints[i],
    }));
    const { matches, missing } = matchStatement(s, held);
    expect(matches.every((m) => m.kind === 'same')).toBe(true);
    expect(missing).toEqual([]);
  });

  it('suggests with the reason, and groups for the person', () => {
    const own = ['9911'];
    expect(s.rows.map((r) => suggestRow(r, 'bank', own).kind)).toEqual([
      'spend',
      'came-in',
      'atm',
      'card-bill',
      'spend',
      'spend',
    ]);
    expect(suggestRow(s.rows[2]!, 'bank').why).toBe('Cash from an ATM: it moves to Cash');
    const m = matchStatement(s, []).matches;
    expect(groupOf(m[0]!, suggestRow(s.rows[0]!, 'bank'), null, 0)).toBe('spend');
    expect(groupOf(m[2]!, suggestRow(s.rows[2]!, 'bank'), null, 2)).toBe('moved');
    expect(groupOf(m[2]!, suggestRow(s.rows[2]!, 'bank'), 2, 2)).toBe('needs');
    expect(groupOf({ kind: 'same', txId: 'x', why: '' }, suggestRow(s.rows[0]!, 'bank'), null, 0)).toBe(
      'here',
    );
  });
});
