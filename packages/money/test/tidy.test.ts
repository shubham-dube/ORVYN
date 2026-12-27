import { DEFAULT_CATEGORIES } from '@orvyn/contracts';
import { describe, expect, it } from 'vitest';
import { bankInText } from '../src/accounts';
import { linesOf, prove, readPdfLines, readTable, type TextItem } from '../src/statement';
import {
  fullNames,
  isOwnName,
  needsAi,
  type PastFiling,
  readNarration,
  type TidyContext,
  tidyRows,
  withAi,
} from '../src/tidy';

/** An import that tidies (spec 0037). Made-up people, shops, numbers and amounts only. */
const categories = DEFAULT_CATEGORIES.map((c) => ({ id: c.slug, name: c.name, slug: c.slug, kind: c.kind }));
const ctx = (o: Partial<TidyContext> = {}): TidyContext => ({
  kind: 'bank',
  categories,
  ownNames: ['Asha Rani Verma'],
  ownDigits: ['9911'],
  past: [],
  ...o,
});
const HEAD = ['Tran Date', 'Particulars', 'Debit', 'Credit', 'Balance'];
const read = (rows: string[][]) => readTable([HEAD, ...rows]);
const debit = (what: string, n = '100.00') => ['01-12-2026', what, n, '', ''];
const credit = (what: string, n = '100.00') => ['01-12-2026', what, '', n, ''];
const tidy = (rows: string[][], o: Partial<TidyContext> = {}) => tidyRows(read(rows).rows, ctx(o));

describe('columns by any name (spec 0037 §1)', () => {
  it('ORVYN’s own export: the merchant is the description, Spent and Received say which way, the account is read', () => {
    const s = readTable([
      ['Date', 'Time', 'Type', 'Amount', 'Currency', 'Merchant', 'Category', 'Account', 'Note', 'Transfer'],
      [
        '2026-12-01',
        '12:00',
        'Spent',
        '40.0',
        'INR',
        'Nila Stores',
        'Groceries',
        'Axis ··4417',
        'UPI/P2M/432112345678',
        '',
      ],
      [
        '2026-12-02',
        '12:00',
        'Received',
        '900.0',
        'INR',
        'Asha Rani Verma',
        'Transfers',
        'Axis ··4417',
        'Self',
        'Yes',
      ],
    ]);
    expect(s).toMatchObject({ institution: 'Axis', last4: '4417', kind: 'bank' });
    expect(s.rows).toMatchObject([
      {
        payee: 'Nila Stores',
        direction: 'debit',
        amountMinor: 4000,
        ref: '432112345678',
        given: { category: 'Groceries' },
      },
      { direction: 'credit', amountMinor: 90000, given: { transfer: true } },
    ]);
  });

  it('the bank and the digits: a full number, an IFSC code, the bank named first, never a bank named in a payment', () => {
    expect(bankInText('IFSC Code : UTIB0001234 ... transfers to HDFC Bank')).toBe('Axis');
    expect(bankInText('Axis Bank Savings. Also HDFC Bank and State Bank of India')).toBe('Axis');
    const s = readTable(
      [HEAD, debit('UPI/P2A/432112345678/RAVI KUMAR/NA/HDFC BANK')],
      'STATEMENT OF AXIS ACCOUNT NUMBER 921010012344417 (01-12-2026 TO 26-12-2026)',
    );
    expect(s).toMatchObject({ institution: 'Axis', last4: '4417', from: '2026-12-01', to: '2026-12-26' });
    expect(
      readTable(
        [HEAD, debit('X')],
        'Name :- ASHA RANI VERMA\nStatement of Axis Account No :- 921010012344417',
      ),
    ).toMatchObject({ last4: '4417', holder: 'ASHA RANI VERMA' });
    // digits inside a date are never the account's
    expect(readTable([HEAD, debit('X')], 'Account statement 01/12/2026').last4).toBeNull();
    // nothing printed: the file's name
    expect(readTable([HEAD, debit('X')], '', { fileName: 'axis-921010012344417.csv' })).toMatchObject({
      institution: 'Axis',
      last4: '4417',
    });
  });
});

describe('a PDF whose payments take several lines', () => {
  const t = (page: number, y: number, x: number, text: string): TextItem => ({
    page,
    x,
    y,
    w: text.length * 4.5,
    text,
  });
  const header = (page: number, y: number) => [
    t(page, y, 39, 'Tran Date'),
    t(page, y, 91, 'Chq No'),
    t(page, y, 193, 'Particulars'),
    t(page, y, 323, 'Debit'),
    t(page, y, 384, 'Credit'),
    t(page, y, 455, 'Balance'),
  ];
  it('the date on the last line (Axis): each name stays on its own payment, a short last word too', () => {
    const s = readPdfLines(
      linesOf([
        ...header(1, 509),
        t(1, 486, 132, 'OPENING BALANCE'),
        t(1, 486, 477, '1000.00'),
        t(1, 473, 132, 'UPI/P2M/432112345678/NILA'),
        t(1, 464, 39, '01-12-2026'),
        t(1, 464, 132, '/Pay to/YES BANK'),
        t(1, 464, 334, '100.00'),
        t(1, 464, 477, '900.00'),
        t(1, 451, 132, 'UPI/P2A/432112345679/RAVI KUMAR'),
        t(1, 442, 39, '01-12-2026'),
        t(1, 442, 132, 'Rao'),
        t(1, 442, 160, '/Sent u/State Bank Of India'),
        t(1, 442, 393, '500.00'),
        t(1, 442, 477, '1400.00'),
        t(1, 60, 400, 'Page 1 of 2'),
        // the next page starts with a name whose date is still to come
        t(2, 800, 132, 'UPI/P2M/432112345680/ORBIT'),
        t(2, 791, 39, '02-12-2026'),
        t(2, 791, 132, 'BOOKS/Paid v/YES BANK'),
        t(2, 791, 334, '400.00'),
        t(2, 791, 477, '1000.00'),
        t(2, 760, 132, 'CLOSING BALANCE'),
        t(2, 760, 477, '1000.00'),
        t(2, 600, 39, 'Never share your credit card number with HDFC or anyone.'),
      ]),
    );
    expect(s.rows.map((r) => r.description)).toEqual([
      'UPI/P2M/432112345678/NILA /Pay to/YES BANK',
      'UPI/P2A/432112345679/RAVI KUMAR Rao /Sent u/State Bank Of India',
      'UPI/P2M/432112345680/ORBIT BOOKS/Paid v/YES BANK',
    ]);
    expect(s.kind).toBe('bank');
    expect(prove(s).ok).toBe(true);
  });
  it('the date on the first line: what follows belongs to it, and the footer to nobody', () => {
    const s = readPdfLines(
      linesOf([
        ...header(1, 509),
        t(1, 490, 39, '01-12-2026'),
        t(1, 490, 132, 'UPI-NILA STORES-nila@ybl'),
        t(1, 490, 334, '100.00'),
        t(1, 480, 132, 'payment for tea'),
        t(1, 462, 39, '02-12-2026'),
        t(1, 462, 132, 'UPI-ORBIT BOOKS-orbit@ybl'),
        t(1, 462, 334, '50.00'),
        t(1, 452, 132, 'a novel'),
        t(1, 400, 132, 'Made by a tool, not a bank'),
      ]),
    );
    expect(s.rows.map((r) => r.description)).toEqual([
      'UPI-NILA STORES-nila@ybl payment for tea',
      'UPI-ORBIT BOOKS-orbit@ybl a novel',
    ]);
  });
});

describe('a bank’s line, said cleanly (spec 0037 §2)', () => {
  it('reads who, whether a person or a shop, and what they wrote', () => {
    expect(readNarration('UPI/P2M/432112345678/Nila store thank/Paid v/YES BANK LIMITED YBS')).toMatchObject({
      to: 'shop',
      name: 'Nila store thank',
      note: '',
    });
    expect(readNarration('IMPS/P2A/432112345678/RAVIKUM/STATEBAN/Rent/9162903081209002000')).toMatchObject({
      to: 'person',
      name: 'RAVIKUM',
      note: 'Rent',
    });
    expect(readNarration('IMPS/P2A/432112345678//X556677/STATE BANKOFINDIA/')).toMatchObject({
      name: 'SBI ··6677',
      nameless: true,
    });
    expect(readNarration('UPI-NILA STORES-nila@ybl-YESB0000001-432112345678-tea').name).toBe('NILA STORES');
  });
  it('a cut name takes the full one it begins; two that fit, or a short whole name, stay as they are', () => {
    expect(fullNames(['Mohit Kum', 'Mohit Kumar']).get('Mohit Kum')).toBe('Mohit Kumar');
    expect(fullNames(['Mohit K', 'Mohit Kumar']).size).toBe(0);
    expect(fullNames(['Harshit Ku', 'Harshit Kumar', 'Harshit Kulkarni']).size).toBe(0);
    expect(fullNames(['Rohit So', 'Rohit Pal']).size).toBe(0);
  });
  it('my own name, cut or whole; a first name alone could be anyone', () => {
    expect(isOwnName('ASHA R', ['Asha Rani Verma'])).toBe(true);
    expect(isOwnName('ASHA RANI VERMA', ['Asha Verma'])).toBe(true);
    expect(isOwnName('ASHA', ['Asha Rani Verma'])).toBe(false);
    expect(isOwnName('ASHA PATEL', ['Asha Rani Verma'])).toBe(false);
  });
});

describe('what each one was (spec 0037 §2, §3)', () => {
  it('mine to mine, people, card bills and cash never count; shops, salary and charges do', () => {
    const r = tidy([
      credit('UPI/P2A/432112345678/ASHA R/HDFC/Sent fro/'),
      debit('UPI/P2A/432112345679/RAVI KUMAR /Sent u/HDFC BANK'),
      debit('IMPS/P2A/432112345680//X559911/STATE BANKOFINDIA/'),
      debit('IMPS/P2A/432112345681//X556677/STATE BANKOFINDIA/'),
      debit('UPI/P2M/432112345682/CRED Club /paymen/AXIS BANK'),
      debit('ATM-CASH/MYSORE/051226'),
      debit('UPI/P2M/432112345683/SPOTIFY I/HDFC BANK/Executio//P2V/'),
      credit('NEFT/HDFCH01234567890/ACME PVT LTD/HDFC BANK/0001Salary Dec 2026'),
      debit('ECS Txn Chrgs Incl GST'),
      credit('UPI/CRADJ/432112345684/15.12.2026'),
    ]);
    expect(r.map((x) => [x.kind, x.categoryId])).toEqual([
      ['transfer', 'transfers'],
      ['person', 'transfers'],
      ['transfer', 'transfers'],
      ['person', 'transfers'],
      ['card-bill', 'transfers'],
      ['atm', 'transfers'],
      ['spend', 'subscriptions'],
      ['came-in', 'salary'],
      ['cost', 'fees'],
      ['refund', 'refunds'],
    ]);
  });

  it('a shop whose name says what it sells needs nobody to say it', () => {
    const r = tidy([
      debit('UPI/P2M/432112345678/LAKSHMI KIRANA STORE/Paid v/YES BANK'),
      debit('UPI/P2M/432112345679/ANAND FAMILY DHABA /Sent u/YES BANK'),
      debit('UPI/P2M/432112345680/BLUE STATE ROAD /Sent u/YES BANK'),
      debit('UPI/P2M/432112345681/TINDALE NINE /Sent u/YES BANK'),
    ]);
    expect(r.map((x) => [x.categoryId, x.sure])).toEqual([
      ['groceries', true],
      ['food', true],
      ['transport', true],
      [null, false],
    ]);
  });

  it('what a tidied file says is used: its category, its transfers', () => {
    const s = readTable([
      ['Tran Date', 'Particulars', 'Merchant', 'Category', 'Debit', 'Credit', 'Balance', 'Transfer'],
      ['01-12-2026', 'Nila Stores', 'Nila Stores', 'Groceries', '40', '', '', ''],
      ['01-12-2026', 'Ravi - UPI transfer', 'Ravi', 'Transfers', '500', '', '', ''],
      ['01-12-2026', 'Asha - Self transfer to HDFC', 'Asha', 'Transfers', '900', '', '', 'Yes'],
      ['01-12-2026', 'Ravi - Rent payment', 'Ravi', 'Bills & utilities', '', '700', '', ''],
    ]);
    const r = tidyRows(s.rows, ctx());
    expect(r.map((x) => [x.payee, x.kind, x.categoryId, x.by])).toEqual([
      ['Nila Stores', 'spend', 'groceries', 'file'],
      ['Ravi', 'person', 'transfers', 'file'],
      ['Asha', 'transfer', 'transfers', 'file'],
      ['Ravi', 'person', 'transfers', 'rule'],
    ]);
    expect(needsAi(s.rows, r)).toEqual([]);
  });

  it('like the times before, in the same direction and with their spelling; “always” beats everything', () => {
    const past: PastFiling[] = [
      { key: 'nila', name: 'NILA', as: { categoryId: 'food' }, direction: 'debit' },
      { key: 'ravi kumar', name: 'Ravi Kumar', as: { categoryId: 'rent' }, direction: 'debit', always: true },
    ];
    const r = tidy(
      [
        debit('UPI/P2M/432112345678/Nila /Paid v/YES BANK'),
        debit('UPI/P2A/432112345679/RAVI KUMAR /Sent u/HDFC BANK'),
      ],
      { past },
    );
    expect(r).toMatchObject([
      { payee: 'NILA', kind: 'spend', categoryId: 'food', by: 'you' },
      { kind: 'spend', categoryId: 'rent', by: 'you' },
    ]);
  });
});

describe('the AI’s part (spec 0037 §4)', () => {
  const rows = read([
    debit('UPI/P2M/432112345678/kuber nook and /Sent u/YES BANK LIMITED YBS', '35.00'),
    debit('UPI/P2M/432112345679/kuber nook and /Sent u/YES BANK LIMITED YBS', '60.00'),
    debit('UPI/P2A/432112345680/RAVI KUMAR /Sent u/HDFC BANK'),
  ]).rows;
  const t = tidyRows(rows, ctx());
  const asks = needsAi(rows, t);
  it('is asked once per name, about shops only, with no number in what is sent', () => {
    expect(asks).toHaveLength(1);
    expect(asks[0]!.ns).toEqual([0, 1]);
    expect(asks[0]!.text).not.toMatch(/\d/);
    expect(JSON.stringify(asks)).not.toMatch(/ravi/i);
  });
  it('fills in the name and the category, and nothing it may not', () => {
    const r = withAi(
      rows,
      t,
      asks,
      [{ i: 0, name: 'Kuber Nook', kind: 'spend', category: 'groceries', sure: true }],
      categories,
    );
    expect(r.slice(0, 2)).toMatchObject([
      { payee: 'Kuber Nook', categoryId: 'groceries', by: 'ai' },
      { payee: 'Kuber Nook', categoryId: 'groceries', by: 'ai' },
    ]);
    // the bank says it is a shop: it stays counted, to be checked
    const trader = withAi(
      rows,
      t,
      asks,
      [{ i: 0, name: 'KUBER NOOK', kind: 'person', sure: true }],
      categories,
    );
    expect(trader[0]).toMatchObject({ payee: 'Kuber Nook', kind: 'spend', categoryId: null, sure: false });
    // another name, a made-up category, a debit that "came in", a row that wasn't asked about: refused
    const bad = withAi(
      rows,
      t,
      asks,
      [
        { i: 0, name: 'Zomato', kind: 'came-in', category: 'Gambling' },
        { i: 7, name: 'X' },
      ],
      categories,
    );
    expect(bad[0]).toMatchObject({ payee: 'Kuber Nook', kind: 'spend', categoryId: null });
    expect(bad[2]).toEqual(t[2]);
  });
});
