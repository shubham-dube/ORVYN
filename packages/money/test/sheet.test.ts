import { describe, expect, it } from 'vitest';
import {
  matchColumn,
  planSheet,
  readCsv,
  readSheet,
  readSheetAmount,
  readSheetDate,
  type SheetTarget,
} from '../src/sheet';

/** My old spreadsheet (spec 0034 §8). Invented names and amounts. */
const TARGETS: SheetTarget[] = [
  { kind: 'account', id: 'b1', name: 'Federal Savings' },
  { kind: 'account', id: 'k1', name: 'Yarra Platinum card', owed: true },
  { kind: 'stable', id: 's1', name: 'Gold loan' },
];

describe('my old spreadsheet (spec 0034 §8)', () => {
  it('reads CSV, tabs and semicolons, with quoted cells', () => {
    expect(readCsv('Date,Federal,"Note, with comma"\n01/12/2026,"1,20,000",x\r\n\n')).toEqual([
      ['Date', 'Federal', 'Note, with comma'],
      ['01/12/2026', '1,20,000', 'x'],
    ]);
    expect(readCsv('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(readCsv('a;b\n1;2')[1]).toEqual(['1', '2']);
  });

  it('reads dates day first, as written in India', () => {
    expect(readSheetDate('2026-12-05')).toBe('2026-12-05');
    expect(readSheetDate('05/12/2026')).toBe('2026-12-05');
    expect(readSheetDate('5-12-26')).toBe('2026-12-05');
    expect(readSheetDate('5 Dec 2026')).toBe('2026-12-05');
    expect(readSheetDate('5th December, 2026')).toBe('2026-12-05');
    expect(readSheetDate('Dec 5, 2026')).toBe('2026-12-05');
    expect(readSheetDate('31/02/2026')).toBeNull();
    expect(readSheetDate('Total')).toBeNull();
  });

  it('reads amounts in rupees, as paise', () => {
    expect(readSheetAmount('₹1,23,456.50')).toBe(12345650);
    expect(readSheetAmount('Rs. 2000')).toBe(200000);
    expect(readSheetAmount('-2,000')).toBe(-200000);
    expect(readSheetAmount('(2,000)')).toBe(-200000);
    expect(readSheetAmount('2000 Dr')).toBe(-200000);
    expect(readSheetAmount('-')).toBeNull();
    expect(readSheetAmount('')).toBeNull();
    expect(readSheetAmount('n/a')).toBeNull();
  });

  it('matches columns by their words, and leaves totals out', () => {
    expect(matchColumn('Federal', TARGETS)).toEqual({ to: 'account', id: 'b1', owed: false });
    expect(matchColumn('Yarra CC', TARGETS)).toEqual({ to: 'account', id: 'k1', owed: true });
    expect(matchColumn('gold loan', TARGETS)).toEqual({ to: 'stable', key: 's1', name: 'Gold loan' });
    expect(matchColumn('Total', TARGETS).to).toBe('skip');
    expect(matchColumn('In hand', TARGETS).to).toBe('skip');
    expect(matchColumn('Mutual funds', TARGETS)).toEqual({ to: 'skip', why: 'not matched yet' });
  });

  it('finds the date column, then plans one figure per account a day, and stable parts by amount', () => {
    const rows = readCsv(
      [
        'Federal,Yarra CC,Gold loan,Chit fund,Total,When',
        '"1,20,000",-5000,50000,10000,165000,02/12/2026',
        '"1,10,000",-7000,50000,10000,153000,01/12/2026',
        'notes,,,,,',
        '"1,15,000",-6000,50000,,159000,01/12/2026',
      ].join('\n'),
    );
    const sheet = readSheet(rows, TARGETS);
    expect(sheet.dateColumn).toBe(5);
    expect(sheet.skipped).toBe(1);
    expect(sheet.rows.map((r) => r.day)).toEqual(['2026-12-01', '2026-12-01', '2026-12-02']);
    expect(sheet.columns.map((c) => [c.header, c.match.to])).toEqual([
      ['Federal', 'account'],
      ['Yarra CC', 'account'],
      ['Gold loan', 'stable'],
      ['Chit fund', 'skip'],
      ['Total', 'skip'],
    ]);
    const plan = planSheet(sheet, { 3: { to: 'new-stable', name: 'Chit fund' } }, () => 'n1');
    expect(plan.points).toEqual([
      { accountId: 'b1', day: '2026-12-01', amountMinor: 11500000 },
      { accountId: 'k1', day: '2026-12-01', amountMinor: 600000 },
      { accountId: 'b1', day: '2026-12-02', amountMinor: 12000000 },
      { accountId: 'k1', day: '2026-12-02', amountMinor: 500000 },
    ]);
    expect(plan.stable).toEqual([
      { key: 's1', name: 'Gold loan', day: '2026-12-01', amountMinor: 5000000 },
      { key: 'n1', name: 'Chit fund', day: '2026-12-01', amountMinor: 1000000 },
      { key: 's1', name: 'Gold loan', day: '2026-12-02', amountMinor: 5000000 },
      { key: 'n1', name: 'Chit fund', day: '2026-12-02', amountMinor: 1000000 },
    ]);
  });
});
