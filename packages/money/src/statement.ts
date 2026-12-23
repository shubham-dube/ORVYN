/**
 * Statements (spec 0034 §7, ADR-0024): a PDF's text, an Excel sheet or a CSV, read by rules into rows; the sum proved;
 * each row matched one to one against what ORVYN already has; the rest suggested, each with its reason in words. Pure:
 * the server reads the file in memory and calls these. Made-up statements only in tests.
 */
import { institutionOf } from './accounts';
import { narrationPayee, statementDate } from './csv';
import { cleanMerchant } from './merchants';

// ------------------------------------------------------------------ reading

/** A run of text on a PDF page: where it starts, how wide it is, what it says. y grows upwards, as in PDF. */
export interface TextItem {
  page: number;
  x: number;
  y: number;
  w: number;
  text: string;
}

/** PDF text → lines top to bottom, page by page; runs that touch are one cell. */
export function linesOf(items: TextItem[]): TextItem[][] {
  const pages = new Map<number, TextItem[]>();
  for (const it of items) if (it.text.trim()) pages.set(it.page, [...(pages.get(it.page) ?? []), it]);
  const out: TextItem[][] = [];
  for (const page of [...pages.keys()].sort((a, b) => a - b)) {
    const sorted = pages.get(page)!.sort((a, b) => b.y - a.y || a.x - b.x);
    let line: TextItem[] = [];
    for (const it of sorted) {
      if (line.length && Math.abs(line[0]!.y - it.y) > 2.5) {
        out.push(merge(line));
        line = [];
      }
      line.push(it);
    }
    if (line.length) out.push(merge(line));
  }
  return out;
}

function merge(line: TextItem[]): TextItem[] {
  const sorted = [...line].sort((a, b) => a.x - b.x);
  const out: TextItem[] = [];
  for (const it of sorted) {
    const last = out.at(-1);
    if (last && it.x - (last.x + last.w) < 2) {
      last.text = `${last.text}${it.x - (last.x + last.w) > 0.5 ? ' ' : ''}${it.text}`;
      last.w = it.x + it.w - last.x;
    } else out.push({ ...it });
  }
  return out;
}

const HEAD = {
  date: /^(txn\.? |transaction |tran |post(ing)? |value )?date$|^date$/,
  desc: /narration|description|details|particulars|remarks/,
  debit: /withdrawal|debit|^dr\b/,
  credit: /deposit|credit|^cr\b/,
  amount: /^(txn |transaction )?amount( \(?(rs|inr|₹)\.?\)?)?$/,
  type: /^(type|dr\s*\/\s*cr|cr\s*\/\s*dr)$/,
  balance: /balance|^bal\b/,
  ref: /ref|chq|cheque|utr/,
};
type Col = keyof typeof HEAD;

function headerOf(cells: string[]): Partial<Record<Col, number>> | null {
  const h = cells.map((c) => c.toLowerCase().replace(/\s+/g, ' ').trim());
  const find = (re: RegExp, not: number[] = []) => h.findIndex((x, i) => re.test(x) && !not.includes(i));
  // the transaction date, not the value date, when both are there
  let date = h.findIndex((x) => HEAD.date.test(x) && !/^value/.test(x));
  if (date < 0) date = find(HEAD.date);
  const desc = find(HEAD.desc);
  if (date < 0 || desc < 0) return null;
  const balance = find(HEAD.balance);
  const debit = find(HEAD.debit, [balance]);
  const credit = find(HEAD.credit, [balance, debit]);
  const amount = find(HEAD.amount);
  if (debit < 0 && credit < 0 && amount < 0) return null;
  const col: Partial<Record<Col, number>> = { date, desc };
  if (debit >= 0) col.debit = debit;
  if (credit >= 0) col.credit = credit;
  if (amount >= 0) col.amount = amount;
  if (balance >= 0) col.balance = balance;
  const type = find(HEAD.type);
  if (type >= 0) col.type = type;
  const ref = find(HEAD.ref, [desc]);
  if (ref >= 0) col.ref = ref;
  return col;
}

/** An amount as statements print it: 1,23,456.78 · (2,000.00) · 2,000.00 Dr · -2000 · ₹ 500 Cr. Null when none. */
export function statementAmount(s: string | undefined): { minor: number; dr: boolean | null } | null {
  let t = (s ?? '')
    .replace(/₹|INR|Rs\.?/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return null;
  let dr: boolean | null = null;
  const tail = /\s*\b(dr|cr)\.?$/i.exec(t);
  if (tail) {
    dr = tail[1]!.toLowerCase() === 'dr';
    t = t.slice(0, tail.index).trim();
  }
  let neg = false;
  if (/^\(.*\)$/.test(t)) {
    neg = true;
    t = t.slice(1, -1).trim();
  }
  if (t.startsWith('-')) {
    neg = true;
    t = t.slice(1).trim();
  }
  if (!/^\d[\d,]*(\.\d{1,2})?$/.test(t)) return null;
  const minor = Math.round(Number(t.replace(/,/g, '')) * 100);
  return { minor: neg ? -minor : minor, dr: dr ?? (neg ? true : null) };
}

export interface ReadRow {
  /** its place in the statement, from 0, oldest first */
  n: number;
  date: string;
  description: string;
  payee: string;
  amountMinor: number;
  direction: 'debit' | 'credit';
  /** the running balance printed beside it (owed is negative), or null */
  balanceMinor: number | null;
  ref: string | null;
  refType: 'upi' | 'bank' | null;
}

export interface ReadStatement {
  kind: 'bank' | 'card';
  institution: string | null;
  last4: string | null;
  from: string | null;
  to: string | null;
  openingMinor: number | null;
  closingMinor: number | null;
  rows: ReadRow[];
  /** lines that looked like payments but couldn't be read */
  skipped: number;
}

const refOf = (refCell: string, desc: string): { ref: string | null; refType: 'upi' | 'bank' | null } => {
  // banks pad UPI references with zeros (0000432112345678): the reference is the last 12 digits
  const cell = refCell.trim().replace(/^0+(?=\d{12}$)/, '');
  if (/^\d{12}$/.test(cell)) return { ref: cell, refType: 'upi' };
  const upi = /\b(\d{12})\b/.exec(desc);
  if (upi && /upi/i.test(desc)) return { ref: upi[1]!, refType: 'upi' };
  if (/^[A-Z0-9]{8,22}$/i.test(cell) && /\d{4}/.test(cell))
    return { ref: cell.toUpperCase(), refType: 'bank' };
  return { ref: null, refType: null };
};

const FIGURE =
  /(opening|closing|previous|total)\s+(balance|amount due|due)|^balance (b\/f|c\/f|brought|carried)/i;

/** The words around the table: the bank, the last 4 digits, the dates covered, opening and closing balances. */
function headerFacts(text: string) {
  const flat = text.replace(/\s+/g, ' ');
  const last4 =
    /(?:a\/c|account|acct|card)\s*(?:no\.?|number|#)?\s*[:.-]?\s*(?:[x*•]+[\s-]*)*(?:\d{2,}[x*•\s-]+)*(\d{4})\b/i.exec(
      flat,
    )?.[1] ?? null;
  const dateRe = String.raw`(\d{1,2}[/.-](?:\d{1,2}|[A-Za-z]{3})[/.-]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2} [A-Za-z]{3,9},? \d{4})`;
  const period = new RegExp(
    String.raw`(?:from|period|statement period)\s*:?\s*${dateRe}\s*(?:to|-|–)\s*${dateRe}`,
    'i',
  ).exec(flat);
  const fig = (re: RegExp) => {
    const m = new RegExp(
      `(?:${re.source})` + String.raw`\s*:?\s*(?:₹|rs\.?|inr)?\s*(\(?-?[\d,]+\.\d{2}\)?(?:\s*(?:dr|cr)\b)?)`,
      'i',
    ).exec(flat);
    return m ? statementAmount(m[1]) : null;
  };
  const card = /credit card|card statement|total amount due|minimum amount due/i.test(flat);
  return {
    institution: institutionOf(flat),
    last4,
    card,
    from: period ? looseDate(period[1]!) : null,
    to: period ? looseDate(period[2]!) : null,
    opening: fig(/opening balance|balance b\/f|previous (?:balance|statement dues?)/),
    closing: fig(/closing balance|balance c\/f|total (?:amount )?due/),
  };
}

const MONTH_WORDS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function looseDate(s: string): string | null {
  const d = statementDate(s);
  if (d) return d;
  const m = /^(\d{1,2}) ([A-Za-z]{3})[a-z]*,? (\d{4})$/.exec(s.trim());
  const mo = m ? MONTH_WORDS.indexOf(m[2]!.toLowerCase()) + 1 : 0;
  return m && mo ? `${m[3]}-${String(mo).padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : null;
}

/**
 * Rows of cells (a CSV, a sheet, or a PDF's lines put into the header's columns) → payments. `around` is the text
 * outside the table (the header and the summary), for the account, the dates and the opening and closing figures.
 */
export function readTable(rows: string[][], around = ''): ReadStatement {
  let col: Partial<Record<Col, number>> | null = null;
  let head = -1;
  for (let i = 0; i < Math.min(rows.length, 80) && !col; i++) {
    col = headerOf(rows[i]!);
    if (col) head = i;
  }
  const facts = headerFacts([around, ...rows.slice(0, Math.max(head, 0)).map((r) => r.join(' '))].join('\n'));
  const out: Omit<ReadRow, 'n'>[] = [];
  let opening: number | null = facts.opening ? signed(facts.opening, facts.card) : null;
  let closing: number | null = facts.closing ? signed(facts.closing, facts.card) : null;
  let skipped = 0;
  if (col) {
    const at = (r: string[], k: Col) => (col![k] === undefined ? '' : (r[col![k]!] ?? '').trim());
    const headerLine = rows[head]!.join('|').toLowerCase();
    for (const r of rows.slice(head + 1)) {
      if (r.join('|').toLowerCase() === headerLine) continue; // the header again on the next page
      const line = r.join(' ');
      const date = statementDate(at(r, 'date'));
      const bal = statementAmount(at(r, 'balance'));
      if (!date) {
        if (FIGURE.test(line)) {
          const v = statementAmount(at(r, 'balance')) ?? statementAmount(r.filter(Boolean).at(-1));
          if (v && /opening|previous|b\/f|brought/i.test(line)) opening = signed(v, facts.card);
          else if (v) closing = signed(v, facts.card);
          continue;
        }
        // a description that ran onto the next line
        const prev = out.at(-1);
        const words = at(r, 'desc');
        if (prev && words && !statementAmount(at(r, 'debit')) && !statementAmount(at(r, 'credit')))
          prev.description = `${prev.description} ${words}`.trim();
        continue;
      }
      let debit = statementAmount(at(r, 'debit'));
      let credit = statementAmount(at(r, 'credit'));
      if (debit?.minor === 0) debit = null;
      if (credit?.minor === 0) credit = null;
      let amount: number | null = null;
      let direction: 'debit' | 'credit' | null = null;
      if (debit && !credit) {
        amount = Math.abs(debit.minor);
        direction = 'debit';
      } else if (credit && !debit) {
        amount = Math.abs(credit.minor);
        direction = 'credit';
      } else if (!debit && !credit) {
        const a = statementAmount(at(r, 'amount'));
        if (a && a.minor !== 0) {
          const type = at(r, 'type').toLowerCase();
          amount = Math.abs(a.minor);
          const isCr = /^c(r|redit)?\b/.test(type) || a.dr === false;
          const isDr = /^d(r|ebit)?\b/.test(type) || a.dr === true;
          // a card's amount column is money spent unless it says Cr; a bank's is money in unless it says Dr
          direction = isCr ? 'credit' : isDr ? 'debit' : facts.card ? 'debit' : 'credit';
        }
      }
      if (amount === null || !direction) {
        if (FIGURE.test(line)) continue;
        skipped++;
        continue;
      }
      const description = at(r, 'desc').replace(/\s+/g, ' ');
      out.push({
        date,
        description,
        payee: '',
        amountMinor: amount,
        direction,
        balanceMinor: bal ? signed(bal, facts.card) : null,
        ...refOf(at(r, 'ref'), description),
      });
    }
  }
  // newest first: turn it round, so balances follow one another
  const desc = out.filter((r, i) => i > 0 && r.date < out[i - 1]!.date).length;
  const asc = out.filter((r, i) => i > 0 && r.date > out[i - 1]!.date).length;
  if (desc > asc) out.reverse();
  const rowsOut = out.map((r, n) => {
    const payee = cleanMerchant(narrationPayee(r.description)).merchant || r.description;
    return { ...r, n, payee, ref: r.ref, refType: r.refType };
  });
  return {
    kind: facts.card ? 'card' : 'bank',
    institution: facts.institution,
    last4: facts.last4,
    from: facts.from ?? rowsOut[0]?.date ?? null,
    to: facts.to ?? rowsOut.at(-1)?.date ?? null,
    openingMinor: opening,
    closingMinor: closing,
    rows: rowsOut,
    skipped,
  };
}

/** A card's figures are what is owed: Dr (or nothing said) is owed, Cr is in credit. A bank's Dr is overdrawn. */
function signed(a: { minor: number; dr: boolean | null }, card: boolean): number {
  const v = Math.abs(a.minor);
  if (card) return a.dr === false ? -v : v;
  return a.dr === true || a.minor < 0 ? -v : v;
}

/** A PDF's lines → the table under its header, the header's columns deciding where each cell belongs. */
export function readPdfLines(lines: TextItem[][]): ReadStatement {
  let head = -1;
  let col: Partial<Record<Col, number>> | null = null;
  for (let i = 0; i < lines.length && !col; i++) {
    col = headerOf(lines[i]!.map((c) => c.text));
    if (col) head = i;
  }
  if (!col) return readTable([], lines.map((l) => l.map((c) => c.text).join(' ')).join('\n'));
  const header = lines[head]!;
  const centre = (c: TextItem) => c.x + c.w / 2;
  const place = (line: TextItem[]): string[] => {
    const cells = header.map(() => '');
    for (const c of line) {
      // the header cell it sits under: overlapping, else the nearest
      let best = 0;
      let score = -Infinity;
      header.forEach((h, i) => {
        const overlap = Math.min(h.x + h.w, c.x + c.w) - Math.max(h.x, c.x);
        const s = overlap > 0 ? overlap : -Math.abs(centre(h) - centre(c));
        if (s > score) {
          score = s;
          best = i;
        }
      });
      cells[best] = cells[best] ? `${cells[best]} ${c.text}` : c.text;
    }
    return cells;
  };
  const before = lines.slice(0, head).map((l) => l.map((c) => c.text).join(' '));
  const after: string[] = [];
  const table: string[][] = [header.map((h) => h.text)];
  for (const l of lines.slice(head + 1)) {
    const cells = place(l);
    table.push(cells);
    if (!statementDate(cells[col.date!] ?? '')) after.push(l.map((c) => c.text).join(' '));
  }
  return readTable(table, [...before, ...after].join('\n'));
}

// ------------------------------------------------------------------ proving

export interface Proof {
  /** true: the sum holds; false: it breaks at `brokenAt`; null: nothing printed to prove it with */
  ok: boolean | null;
  brokenAt: number | null;
  text: string;
}

/** Opening + rows = closing, and each running balance follows the last (spec 0034 §7). */
export function prove(s: ReadStatement): Proof {
  const sign = (r: ReadRow) => (s.kind === 'card' ? 1 : -1) * (r.direction === 'debit' ? 1 : -1);
  let prev = s.openingMinor;
  let checked = false;
  for (const r of s.rows) {
    if (r.balanceMinor !== null) {
      if (prev !== null) {
        checked = true;
        if (prev + sign(r) * r.amountMinor !== r.balanceMinor)
          return { ok: false, brokenAt: r.n, text: `The balance doesn't follow on the row of ${r.date}.` };
      }
      prev = r.balanceMinor;
    } else if (prev !== null) prev += sign(r) * r.amountMinor;
  }
  if (s.openingMinor !== null && s.closingMinor !== null) {
    const sum = s.rows.reduce((t, r) => t + sign(r) * r.amountMinor, s.openingMinor);
    if (sum !== s.closingMinor)
      return {
        ok: false,
        brokenAt: null,
        text: 'Opening and rows don’t add up to the closing balance: a row may be missing.',
      };
    return { ok: true, brokenAt: null, text: 'Opening + rows = closing.' };
  }
  return checked
    ? { ok: true, brokenAt: null, text: 'Each balance follows the last.' }
    : { ok: null, brokenAt: null, text: 'Nothing printed to check the sum with.' };
}

// ------------------------------------------------------------------ matching

/**
 * One row's fingerprint (spec 0034 §7): date, amount, direction and running balance. With no running balance (cards),
 * equal rows on one day are numbered, so overlapping statements land on the same rows.
 */
export function fingerprints(s: ReadStatement): string[] {
  const seen = new Map<string, number>();
  return s.rows.map((r) => {
    const base = `${r.date}|${r.amountMinor}|${r.direction}`;
    if (r.balanceMinor !== null) return `${base}|${r.balanceMinor}`;
    const k = (seen.get(base) ?? 0) + 1;
    seen.set(base, k);
    return `${base}|#${k}`;
  });
}

export interface HeldPayment {
  id: string;
  /** the person's day it happened */
  day: string;
  amountMinor: number;
  direction: string;
  ref?: string | null;
  fingerprint?: string | null;
  /** on no account yet (typed by hand): it may be a row, but the bank not having it says nothing */
  loose?: boolean;
  /** who it was paid to, as ORVYN has it: settles a tie between equal payments on the same days */
  name?: string | null;
}

export type RowMatch =
  | { kind: 'same'; txId: string; why: string }
  | { kind: 'likely'; txId: string; why: string }
  | { kind: 'unsure'; txIds: string[]; why: string }
  | { kind: 'new' };

const dayGap = (a: string, b: string) =>
  Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
const refKind = (ref: string) => (/^\d{12}$/.test(ref) ? 'upi' : 'bank');
const letters = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '');
/** the payment's name and the row's payee name the same one ("Swiggy" and "SWIGGY", "Uber" and "UBER INDIA") */
const sameName = (h: HeldPayment, r: ReadRow) => {
  const a = letters(h.name ?? '');
  const b = letters(r.payee || r.description);
  return a.length >= 3 && b.length >= 3 && (b.includes(a) || a.includes(b));
};

/**
 * Each row against the payments ORVYN has on that account, one to one, so two equal coffees stay two. Returns a match
 * per row, and the payments inside the statement's dates that no row took ("ORVYN has it, the bank doesn't").
 */
export function matchStatement(
  s: ReadStatement,
  held: HeldPayment[],
): { matches: RowMatch[]; missing: string[] } {
  const prints = fingerprints(s);
  const taken = new Set<string>();
  const matches: RowMatch[] = s.rows.map(() => ({ kind: 'new' }));
  // 1. the same row, or the same reference of the same type
  s.rows.forEach((r, i) => {
    const byPrint = held.find((h) => !taken.has(h.id) && h.fingerprint === `${prints[i]}`);
    const byRef =
      byPrint ??
      (r.ref
        ? held.find(
            (h) =>
              !taken.has(h.id) &&
              h.ref &&
              h.ref.replace(/^0+(?=\d{12}$)/, '').toUpperCase() === r.ref &&
              refKind(h.ref) === r.refType &&
              h.direction === r.direction,
          )
        : undefined);
    if (byRef) {
      taken.add(byRef.id);
      matches[i] = {
        kind: 'same',
        txId: byRef.id,
        why: byPrint ? 'This statement was brought in before' : 'The same reference number',
      };
    }
  });
  // 2. same direction and amount, close in time. Equal rows and as many equal payments pair in date order, so two
  // equal coffees stay two; otherwise a row takes a payment only when it is its only choice and no other row's.
  const window = s.kind === 'card' ? 4 : 2;
  const open = s.rows.map((_, i) => i).filter((i) => matches[i]!.kind === 'new');
  const groups = new Map<string, number[]>();
  for (const i of open) {
    const r = s.rows[i]!;
    const k = `${r.amountMinor}|${r.direction}`;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const likely = (i: number, h: HeldPayment) => {
    taken.add(h.id);
    const gap = dayGap(h.day, s.rows[i]!.date);
    matches[i] = {
      kind: 'likely',
      txId: h.id,
      why: gap ? `Same amount, ${gap} day${gap === 1 ? '' : 's'} apart` : 'Same amount, same day',
    };
  };
  for (const idx of groups.values()) {
    const r0 = s.rows[idx[0]!]!;
    const near = (i: number, w: number) =>
      held
        .filter(
          (h) =>
            !taken.has(h.id) &&
            h.amountMinor === r0.amountMinor &&
            h.direction === r0.direction &&
            dayGap(h.day, s.rows[i]!.date) <= w,
        )
        .sort((a, b) => a.day.localeCompare(b.day));
    const all = [...new Map(idx.flatMap((i) => near(i, window)).map((h) => [h.id, h])).values()].sort(
      (a, b) => a.day.localeCompare(b.day),
    );
    const byDate = [...idx].sort((a, b) => s.rows[a]!.date.localeCompare(s.rows[b]!.date) || a - b);
    if (all.length === idx.length && byDate.every((i, k) => dayGap(all[k]!.day, s.rows[i]!.date) <= window)) {
      byDate.forEach((i, k) => likely(i, all[k]!));
      continue;
    }
    for (const i of idx) {
      const own = near(i, window);
      const shared = (h: HeldPayment) => idx.some((j) => j !== i && dayGap(h.day, s.rows[j]!.date) <= window);
      const named = own.filter((h) => sameName(h, s.rows[i]!));
      if (own.length === 1 && !shared(own[0]!)) likely(i, own[0]!);
      else if (named.length === 1 && idx.every((j) => j === i || !sameName(named[0]!, s.rows[j]!))) {
        const h = named[0]!;
        likely(i, h);
        matches[i] = { kind: 'likely', txId: h.id, why: 'Same amount and name' };
      } else if (own.length)
        matches[i] = { kind: 'unsure', txIds: own.map((c) => c.id), why: 'More than one could be it' };
      else {
        const further = near(i, window + 1);
        if (further.length)
          matches[i] = {
            kind: 'unsure',
            txIds: further.map((c) => c.id),
            why: 'Same amount, a day further than usual',
          };
      }
    }
  }
  const inside = (d: string) => (!s.from || d >= s.from) && (!s.to || d <= s.to);
  const asked = new Set(matches.flatMap((m) => (m.kind === 'unsure' ? m.txIds : [])));
  const missing = held
    .filter((h) => !h.loose && !taken.has(h.id) && !asked.has(h.id) && inside(h.day))
    .map((h) => h.id);
  return { matches, missing };
}

// ------------------------------------------------------------------ suggesting

export const SUGGESTIONS = [
  'spend',
  'came-in',
  'transfer',
  'card-bill',
  'atm',
  'refund',
  'cost',
  'leave',
] as const;
export type SuggestionKind = (typeof SUGGESTIONS)[number];

export interface Suggestion {
  kind: SuggestionKind;
  /** said plainly */
  why: string;
  /** a DEFAULT_CATEGORIES slug for spending */
  category: string | null;
}

/** What a new row most likely is, with the reason in words. `ownDigits`: last digits of the person's other accounts. */
export function suggestRow(r: ReadRow, kind: 'bank' | 'card', ownDigits: string[] = []): Suggestion {
  const d = r.description;
  const own = ownDigits.find((x) => x.length >= 3 && new RegExp(`(?:x|\\*|\\b)${x}\\b`, 'i').test(d));
  if (r.direction === 'debit') {
    if (
      kind === 'bank' &&
      (/credit\s*card|\bcc\b.*(pay|bill)|card\s*(payment|bill)|billdesk.*card/i.test(d) ||
        (own && /card/i.test(d)))
    )
      return { kind: 'card-bill', why: 'Paid a card bill', category: null };
    if (/\batm\b|cash\s*withdrawal|\bnwd\b|\bawd\b|cash wdl/i.test(d))
      return { kind: 'atm', why: 'Cash from an ATM: it moves to Cash', category: null };
    if (
      /interest|finance\s*charge|late\s*(payment\s*)?fee|\b[ci]?gst\b|annual\s*fee|\bcharges?\b|cash\s*adv(ance)?\s*fee|\bpenal/i.test(
        d,
      )
    )
      return {
        kind: 'cost',
        why: kind === 'card' ? 'A charge on the card: a cost of debt' : 'A bank charge',
        category: null,
      };
    if (own) return { kind: 'transfer', why: `To my account ending ${own}`, category: null };
    const m = cleanMerchant(narrationPayee(d));
    return {
      kind: 'spend',
      why: m.category ? `Spending at ${m.merchant}` : 'Spending',
      category: m.category,
    };
  }
  if (kind === 'card' && /payment\s*(received|thank)|thank\s*you|autopay|\bbbps\b|neft|imps|upi/i.test(d))
    return { kind: 'card-bill', why: 'A payment to this card', category: null };
  if (/refund|reversal|reversed|cashback|chargeback/i.test(d))
    return { kind: 'refund', why: 'Money given back', category: null };
  if (own) return { kind: 'transfer', why: `From my account ending ${own}`, category: null };
  return { kind: 'came-in', why: 'Came in', category: null };
}

/** The groups a person looks through (spec 0034 §7): what needs them first, what ORVYN already has last. */
export type RowGroup = 'needs' | 'spend' | 'moved' | 'here' | 'left';
export function groupOf(m: RowMatch, s: Suggestion, brokenAt: number | null, n: number): RowGroup {
  if (m.kind === 'same' || m.kind === 'likely') return 'here';
  if (m.kind === 'unsure' || n === brokenAt) return 'needs';
  if (s.kind === 'leave') return 'left';
  return s.kind === 'spend' ? 'spend' : 'moved';
}
