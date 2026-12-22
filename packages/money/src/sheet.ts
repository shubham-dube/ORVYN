/**
 * My old spreadsheet (spec 0034 §8): the rows a person kept by hand — a date, then a column per account, card or
 * stable part — read once, matched to what Money knows, shown, then brought in. Nothing is saved by reading it.
 */

/** Rows and cells of a CSV (or tab- or semicolon-separated) text; quoted cells may hold the separator and new lines. */
export function readCsv(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, '');
  const first = body.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', '\t', ';'].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a));
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ymd = (y: number, m: number, d: number) => {
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d || y < 1990 || y > 2100) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

/** A date as people write it in India: 2026-12-05, 05/12/2026, 5-12-26, 5 Dec 2026, Dec 5, 2026. Day before month. */
export function readSheetDate(s: string): string | null {
  const t = s.trim().toLowerCase();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t);
  if (m) return ymd(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(t);
  if (m) return ymd(+m[3]!, +m[2]!, +m[1]!);
  m = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3})[a-z]*[\s,-]+(\d{2}|\d{4})$/.exec(t);
  if (m && MONTHS.includes(m[2]!)) return ymd(+m[3]!, MONTHS.indexOf(m[2]!) + 1, +m[1]!);
  m = /^([a-z]{3})[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(t);
  if (m && MONTHS.includes(m[1]!)) return ymd(+m[3]!, MONTHS.indexOf(m[1]!) + 1, +m[2]!);
  return null;
}

/** An amount in paise: ₹1,23,456.50, -2,000, (2,000), 2000 Dr. Empty or a dash is no figure. */
export function readSheetAmount(s: string): number | null {
  let t = s
    .trim()
    .replace(/^(rs\.?|inr|₹)\s*/i, '')
    .replace(/[₹\s]/g, '');
  if (!t || /^[-–—]$/.test(t)) return null;
  let neg = false;
  if (/^\(.*\)$/.test(t)) {
    neg = true;
    t = t.slice(1, -1);
  }
  if (/dr$/i.test(t)) {
    neg = true;
    t = t.slice(0, -2);
  } else if (/cr$/i.test(t)) t = t.slice(0, -2);
  if (t.startsWith('-')) {
    neg = !neg;
    t = t.slice(1);
  }
  if (!/^\d{1,3}(,\d{2,3})*(\.\d{1,2})?$|^\d+(\.\d{1,2})?$/.test(t)) return null;
  const v = Math.round(Number(t.replace(/,/g, '')) * 100);
  return neg ? -v : v;
}

export interface SheetTarget {
  /** an account or a card, or a stable part by its key */
  kind: 'account' | 'stable';
  id: string;
  name: string;
  /** a card or a loan: its figure is what is owed, however the sheet signs it */
  owed?: boolean;
}

export type ColumnMatch =
  | { to: 'account'; id: string; owed?: boolean }
  | { to: 'stable'; key: string; name: string }
  | { to: 'new-stable'; name: string }
  | { to: 'skip'; why: string };

export interface SheetColumn {
  index: number;
  header: string;
  /** how many rows hold a figure here */
  filled: number;
  match: ColumnMatch;
}

export interface ReadSheet {
  dateColumn: number | null;
  columns: SheetColumn[];
  /** rows that have a date, oldest first */
  rows: { day: string; cells: string[] }[];
  /** rows skipped, with why */
  skipped: number;
}

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !['bank', 'card', 'account', 'acc', 'the', 'balance', 'bal'].includes(w));
const SUMS = /^(total|net|sum|in ?hand|grand total|balance total|cash in hand|difference|diff)$/i;

/** The best target for a column header, by shared words; a sum column is left out (Money works it out). */
export function matchColumn(header: string, targets: SheetTarget[]): ColumnMatch {
  const h = header.trim();
  if (!h) return { to: 'skip', why: 'no heading' };
  if (SUMS.test(h)) return { to: 'skip', why: 'a total: Money works it out' };
  const hw = words(h);
  let best: { t: SheetTarget; score: number } | null = null;
  for (const t of targets) {
    const tw = words(t.name);
    const score = hw.filter((w) => tw.includes(w)).length;
    if (t.name.trim().toLowerCase() === h.toLowerCase()) return asMatch(t);
    if (score && (!best || score > best.score)) best = { t, score };
  }
  return best ? asMatch(best.t) : { to: 'skip', why: 'not matched yet' };
}
const asMatch = (t: SheetTarget): ColumnMatch =>
  t.kind === 'account'
    ? { to: 'account', id: t.id, owed: !!t.owed }
    : { to: 'stable', key: t.id, name: t.name };

/** Read the rows: which column is the date, which hold figures, and a first match for each. */
export function readSheet(rows: string[][], targets: SheetTarget[]): ReadSheet {
  const [head = [], ...body] = rows;
  const width = Math.max(head.length, ...body.map((r) => r.length));
  let dateColumn: number | null = null;
  let most = 0;
  for (let c = 0; c < width; c++) {
    const n = body.filter((r) => readSheetDate(r[c] ?? '')).length;
    if (n > most) {
      most = n;
      dateColumn = c;
    }
  }
  const dated = body
    .map((r) => ({ day: dateColumn === null ? null : readSheetDate(r[dateColumn] ?? ''), cells: r }))
    .filter((r): r is { day: string; cells: string[] } => !!r.day)
    .sort((a, b) => a.day.localeCompare(b.day));
  const columns: SheetColumn[] = [];
  for (let c = 0; c < width; c++) {
    if (c === dateColumn) continue;
    const filled = dated.filter((r) => readSheetAmount(r.cells[c] ?? '') !== null).length;
    if (!filled) continue;
    columns.push({ index: c, header: head[c] ?? '', filled, match: matchColumn(head[c] ?? '', targets) });
  }
  return { dateColumn, columns, rows: dated, skipped: body.length - dated.length };
}

export interface SheetPlan {
  points: { accountId: string; day: string; amountMinor: number }[];
  stable: { key: string; name: string; day: string; amountMinor: number }[];
}

/**
 * What would be brought in for the matches chosen: one figure per account per day (the last row of a day wins), and
 * stable parts as their amounts (a negative is read as owed). `newKey` names a new stable part.
 */
export function planSheet(
  sheet: ReadSheet,
  matches: Record<number, ColumnMatch>,
  newKey: (name: string) => string,
): SheetPlan {
  const points = new Map<string, SheetPlan['points'][number]>();
  const stable = new Map<string, SheetPlan['stable'][number]>();
  const keys = new Map<number, { key: string; name: string }>();
  for (const col of sheet.columns) {
    const m = matches[col.index] ?? col.match;
    if (m.to === 'new-stable') keys.set(col.index, { key: newKey(m.name), name: m.name });
  }
  for (const r of sheet.rows)
    for (const col of sheet.columns) {
      const m = matches[col.index] ?? col.match;
      const v = readSheetAmount(r.cells[col.index] ?? '');
      if (v === null || m.to === 'skip') continue;
      if (m.to === 'account')
        points.set(`${m.id}|${r.day}`, {
          accountId: m.id,
          day: r.day,
          amountMinor: m.owed ? Math.abs(v) : v,
        });
      else {
        const k = m.to === 'stable' ? { key: m.key, name: m.name } : keys.get(col.index)!;
        stable.set(`${k.key}|${r.day}`, { key: k.key, name: k.name, day: r.day, amountMinor: Math.abs(v) });
      }
    }
  return { points: [...points.values()], stable: [...stable.values()] };
}
