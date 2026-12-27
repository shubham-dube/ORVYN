/**
 * Tidying a statement (spec 0037): a bank's line ("UPI/P2M/432112345678/Nila stores /Sent u/YES BANK LIMITED YBS") →
 * who it was with, said cleanly, what it was, and whether it counts. In order, the first that knows wins: what the
 * person always says for that name, their own name or account, what the line says outright, how they filed it before,
 * the file's own category, a person or a shop as the bank marks it, a shop everyone knows. What is left is for the AI
 * (`needsAi`), whose answer comes back through `withAi`; it never touches an amount, a date or a direction. Pure.
 */
import { bankInText } from './accounts';
import { narrationPayee } from './csv';
import { cleanMerchant } from './merchants';
import { nameFits, personKey } from './people';
import { matchCategory, merchantKey, type ReviewCategory } from './review';
import { MOVES, type ReadRow, type SuggestionKind, suggestRow } from './statement';

// ------------------------------------------------------------------ a bank's line

export interface Narration {
  /** as the bank marks it (P2A, P2M), or as its payment address gives away */
  to: 'person' | 'shop' | null;
  name: string;
  /** what the payer wrote, when it isn't an app's own filler */
  note: string;
  /** the other side's account, when the bank prints it: its last digits and its bank */
  digits: string | null;
  /** no name was printed: `name` is only the bank and the digits */
  nameless: boolean;
  bank: string | null;
}

/** What payment apps write by themselves; the bank cuts it at 6 or 9 letters ("Sent u", "NO REMAR"). */
const FILLER =
  /^(sent|paid|pay|payme?n?t?|payments?|upi|na|no ?remar\w*|collect|request|executi\w*|testinst|urgent|p2v|mb|ob|-)?$|^(sent|paid|pay|payment) /i;
const SHOP_ID =
  /paytmqr|paytm\.?s\d|bharatpe|razorpay|\brzp|\.rzp|payu|cashfree|vyapar|merchant|okbizaxis|^q\d{6,}@/i;
/** Words in a shop's own name that say what it sells, the surest first. */
const SELLS: [RegExp, string][] = [
  [/\b(medicals?|pharmacy|clinic|hospital|diagnostics?|dental|healthfood)\b/i, 'health'],
  [
    /\b(dhaba|coffee|caf[eé]|restaurant|biryani|bakery|tiffins?|chai|tea|juice|sweets|canteen|mess|pizza|ice ?cream)\b/i,
    'food',
  ],
  [/\b(petrol(?:eum)?|petrol pump|filling station|fuels?)\b/i, 'fuel'],
  [/\b(metro|state road|transport|travels|parking|toll)\b/i, 'transport'],
  [
    /\b(kirana|provisions?|general stores?|supermarket|super ?mart|fruits?|vegetables?|dairy|milk)\b/i,
    'groceries',
  ],
  [/\b(salon|saloon|hair|spa|beauty)\b/i, 'personal'],
  [/\b(book(?:s|store)?|stationer[sy]|college|school|university|academy|xerox)\b/i, 'education'],
  [/\b(textiles?|fashions?|garments?|footwear|electronics|mobiles)\b/i, 'shopping'],
];
const LEGAL = /\s+(?:and|the|of|thank(?:s| you)?|priv(?:ate)?)$/i;
const UPPER =
  /\b(upi|atm|hdfc|sbi|icici|idfc|irctc|cred|lic|emi|iiit|iit|nit|tsrtc|ksrtc|apsrtc|msrtc|md|ecs|gst|neft|imps|[a-z]{1,4}\d{1,4})\b/gi;

/** "Mr RAVI  KUMAR" → "Ravi Kumar"; "nila stores and" → "Nila Stores". A known shop gets its name. */
export function tidyName(raw: string): string {
  const s = raw
    .replace(/\s+/g, ' ')
    .replace(/^(?:mr|mrs|ms|miss|shri|smt|dr)\.?\s+/i, '')
    .trim()
    .replace(LEGAL, '')
    .replace(/[\s./_-]+$/, '');
  return cleanMerchant(s).merchant.replace(UPPER, (w) => w.toUpperCase());
}

export function readNarration(description: string): Narration {
  const out: Narration = { to: null, name: '', note: '', digits: null, nameless: false, bank: null };
  const d = description.replace(/^(?:by|to) transfer[\s-]*/i, '').trim();
  const vpa = /[\w.-]+@[a-z]+/i.exec(d)?.[0] ?? '';
  if (vpa && SHOP_ID.test(vpa)) out.to = 'shop';
  const p = d.split('/').map((x) => x.replace(/\s+/g, ' ').trim());
  if (p.length < 3 || !/^(upi|imps|neft|rtgs|mob|inb|ift|trf)$/i.test(p[0]!)) {
    out.name = narrationPayee(d);
    return out;
  }
  const channel = p[0]!.toUpperCase();
  if (/^cradj$/i.test(p[1]!)) return { ...out, name: 'UPI credit adjustment' };
  let rest = p.slice(1);
  if (/^p2a$/i.test(rest[0]!)) out.to = 'person';
  else if (/^p2[mv]$/i.test(rest[0]!)) out.to = 'shop';
  else if (channel === 'MOB' || channel === 'INB' || channel === 'IFT') out.to = 'person';
  rest = rest.filter(
    (x, i) => !(i < 3 && /^(p2a|p2m|p2v|dr|cr|tpft|own|\d{12}|[A-Z]{4}[A-Z0-9]?\d{8,})$/i.test(x)),
  );
  const isBank = (x: string) =>
    /^[A-Z]{3,4}$/.test(x) ||
    /\bbank\b|\bpayments\b|small finance|\bgramin\b/i.test(x) ||
    /^(state|punjab|union|axis|hdfc|icici|canara)\w*ban/i.test(x.replace(/\s/g, ''));
  const bare = (x: string) => x.toLowerCase().replace(/[^a-z]/g, '');
  for (const part of rest) {
    const x = part.replace(/^0+\d*(?=[A-Za-z])/, '');
    const digits = /^x*(\d{4,})$/i.exec(x.replace(/\s/g, ''))?.[1];
    if (!x || /^[\w.-]+@/.test(x)) continue;
    if (digits) {
      out.digits ??= digits;
      continue;
    }
    if (!out.name && !out.digits && !FILLER.test(x)) out.name = x;
    else if (isBank(x)) out.bank ??= bankInText(x.replace(/state ?bank ?of ?india/i, 'State Bank'));
    else if (!out.note && !FILLER.test(x) && /[a-z]{3}/i.test(x) && bare(x) !== bare(out.name)) out.note = x;
  }
  // only a payment address, or only an account: that is who it was
  if (!out.name && vpa) out.name = vpa;
  if (!out.name && out.digits) {
    out.name = `${out.bank ?? 'Account'} ··${out.digits.slice(-4)}`;
    out.nameless = true;
  }
  return out;
}

const joined = (s: string) => personKey(s).replace(/ /g, '');

/**
 * Banks cut money-in names short ("MOHIT KUM") and print money-out ones in full ("MOHIT KUMAR"). A cut name takes the
 * full one it begins, when only one does. `known`: names from before, for one seen only cut this time.
 */
export function fullNames(
  names: string[],
  known: string[] = [],
  /** names cut sooner, since the bank printed "Mr" before them */
  titled: ReadonlySet<string> = new Set(),
): Map<string, string> {
  const pool = [...new Set([...names, ...known].filter(Boolean))];
  const out = new Map<string, string>();
  for (const n of new Set(names)) {
    const k = joined(n);
    if (k.length < (titled.has(n) ? 4 : 7) || k.length > 14) continue; // the bank cuts at 8 or more; "MOHIT" is a whole name
    const longer = pool.filter((x) => joined(x).length > k.length && joined(x).startsWith(k));
    if (!longer.length) continue;
    const best = longer.reduce((a, b) => (joined(b).length > joined(a).length ? b : a));
    if (longer.every((x) => joined(best).startsWith(joined(x)))) out.set(n, best);
  }
  return out;
}

/** Whether a name is one of the person's own ("ASHA R" for "Asha Rani Verma"); a first name alone isn't enough. */
export function isOwnName(name: string, own: string[]): boolean {
  const words = personKey(name).split(' ').filter(Boolean);
  if (words.length < 2) return false;
  return own.some((o) => {
    const mine = personKey(o).split(' ').filter(Boolean);
    if (mine.length < 2) return false;
    return mine.join('').startsWith(words.join('')) || nameFits(name, o) || nameFits(o, name);
  });
}

// ------------------------------------------------------------------ deciding

/** What the person said for a name: their standing word, or how they filed it the times before. */
export interface PastFiling {
  key: string;
  name: string;
  /** a category, or how it moved; null = seen, never filed */
  as: { categoryId: string } | { moved: 'transfer' | 'person' } | null;
  direction: string;
  /** "always for this name": beats everything */
  always?: boolean;
}

export interface TidyContext {
  kind: 'bank' | 'card';
  categories: ReviewCategory[];
  /** the person's names: their profile's and the statement holder's */
  ownNames: string[];
  /** last digits of the person's accounts */
  ownDigits: string[];
  past: PastFiling[];
}

export interface TidyRow {
  n: number;
  payee: string;
  note: string;
  kind: SuggestionKind;
  why: string;
  categoryId: string | null;
  /** what decided: `none` = nothing did, `ai` = the AI's reading */
  by: 'you' | 'rule' | 'file' | 'ai' | 'none';
  /** false: brought in to be checked, unless the person answers */
  sure: boolean;
}

const endsSame = (a: string, b: string) => a.length >= 3 && b.length >= 3 && (a.endsWith(b) || b.endsWith(a));

/** Every row, tidied by the rules alone. */
export function tidyRows(rows: ReadRow[], c: TidyContext): TidyRow[] {
  const slug = (s: string | null) => (s ? (c.categories.find((x) => x.slug === s)?.id ?? null) : null);
  const lines = rows.map((r) => {
    const n = readNarration(r.description);
    const given = r.given?.payee;
    // an account printed inside a cleaned name: "SBI Account (X596769)"
    const digits =
      n.digits ?? (/\b(?:a\/c|account)\b/i.exec(given ?? '') && /(\d{4,})\D*$/.exec(given!)?.[1]) ?? null;
    return {
      ...n,
      digits: digits || null,
      name: given ?? (n.nameless ? n.name : tidyName(n.name)),
      known: cleanMerchant(given ?? n.name).category,
      given: !!given,
      titled: /^(?:mr|mrs|ms|smt|shri)\b/i.test(n.name),
    };
  });
  const people = fullNames(
    lines.filter((l) => !l.given && l.to !== 'shop' && l.name).map((l) => l.name),
    c.past.filter((p) => p.as && 'moved' in p.as).map((p) => p.name),
    new Set(lines.filter((l) => l.titled).map((l) => l.name)),
  );
  const pastOf = new Map<string, PastFiling[]>();
  for (const p of c.past) pastOf.set(p.key, [...(pastOf.get(p.key) ?? []), p]);

  return rows.map((r, i) => {
    const l = lines[i]!;
    const name = (l.to !== 'shop' && people.get(l.name)) || l.name || r.payee;
    const debit = r.direction === 'debit';
    const past = (pastOf.get(merchantKey(name)) ?? []).filter((p) => p.direction === r.direction || p.always);
    // the way they spell it already
    const payee = past.find((p) => p.name)?.name ?? name;
    const text = `${r.description} ${r.given?.note ?? ''}`;
    const row = (
      kind: SuggestionKind,
      why: string,
      by: TidyRow['by'],
      categoryId: string | null = null,
    ): TidyRow => ({
      n: r.n,
      payee,
      note: r.given ? (r.given.note ?? '').replace(/^UPI transfer$/i, '') : l.note,
      kind,
      why,
      categoryId: categoryId ?? (MOVES.includes(kind) ? slug('transfers') : null),
      by,
      sure: by !== 'none' || !debit,
    });
    const filed = (as: NonNullable<PastFiling['as']>, why: string): TidyRow | null => {
      if ('moved' in as) return row(as.moved, why, 'you');
      const cat = c.categories.find((x) => x.id === as.categoryId);
      if (!cat) return null;
      if (cat.kind === 'transfer') return row('person', why, 'you', cat.id);
      if (cat.kind !== (debit ? 'expense' : 'income')) return null;
      return row(debit ? 'spend' : cat.slug === 'refunds' ? 'refund' : 'came-in', why, 'you', cat.id);
    };
    const someone = () =>
      row(
        'person',
        l.nameless && !r.given
          ? `${debit ? 'To' : 'From'} an account that isn’t one of yours here`
          : `${debit ? 'Sent to' : 'From'} a person`,
        'rule',
      );

    const always = past.find((p) => p.always && p.as);
    const said = always && filed(always.as!, 'You always file it this way');
    if (said) return said;

    // mine to mine
    if (r.given?.transfer || /\bself[ -]?transfer|\bown account\b/i.test(text))
      return row('transfer', 'Between my own accounts, the file says', 'file');
    if (l.to !== 'shop' && isOwnName(name, c.ownNames))
      return row('transfer', debit ? 'To my own name' : 'From my own name', 'rule');
    if (l.digits && c.ownDigits.some((d) => endsSame(l.digits!, d)))
      return row('transfer', `${debit ? 'To' : 'From'} my account ending ${l.digits.slice(-4)}`, 'rule');

    // what the line says outright
    const s = suggestRow({ ...r, description: text }, c.kind, c.ownDigits);
    if (s.kind === 'cost') return row('cost', s.why, 'rule', slug('fees'));
    if (s.kind === 'refund') return row('refund', s.why, 'rule', slug('refunds'));
    if (s.kind !== 'spend' && s.kind !== 'came-in') return row(s.kind, s.why, 'rule');

    // how they filed it the times before: what they did most, when it is most of them
    const did = past.filter((p) => p.as);
    if (did.length) {
      const count = new Map<string, { as: NonNullable<PastFiling['as']>; n: number }>();
      for (const p of did) {
        const k = JSON.stringify(p.as);
        count.set(k, { as: p.as!, n: (count.get(k)?.n ?? 0) + 1 });
      }
      const top = [...count.values()].sort((a, b) => b.n - a.n)[0]!;
      const was = top.n / did.length > 0.5 && filed(top.as, 'Like the times before');
      if (was) return was;
    }
    if (!debit && /salary|payroll/i.test(text)) return row('came-in', 'Says salary', 'rule', slug('salary'));

    // the file was tidied already: its own category
    const cell = r.given?.category;
    if (cell) {
      if (/transfer/i.test(cell)) return { ...someone(), why: 'The file files it as a transfer', by: 'file' };
      const fit = c.categories.filter((x) => x.kind === (debit ? 'expense' : 'income'));
      const cat = matchCategory(cell, fit);
      if (cat) return row(debit ? 'spend' : 'came-in', `${cell}, the file says`, 'file', cat.id);
      if (!debit && /income/i.test(cell))
        return row('came-in', 'Income, the file says', 'file', slug('other-income'));
      // money in under something people spend on (rent, bills): someone's share, not income
      if (!debit && matchCategory(cell, c.categories)) return someone();
    }
    if (l.to === 'person' || (l.digits && !l.given)) return someone();
    const known = debit ? l.known : null;
    const says = debit ? SELLS.find(([re, slugOf]) => re.test(name) && slug(slugOf)) : undefined;
    if (known) return row('spend', `${payee} is ${categoryWord(c.categories, known)}`, 'rule', slug(known));
    if (says) {
      const word = says[0].exec(name)![0].toLowerCase();
      return row('spend', `“${word}” is ${categoryWord(c.categories, says[1])}`, 'rule', slug(says[1]));
    }
    // only a store: most often groceries, said as a guess and still asked about
    if (debit && /\b(stores?|mart|traders?)\b/i.test(name))
      return row('spend', 'A guess: it’s a store', 'none', slug('groceries'));
    return debit
      ? row('spend', 'Not sure what for', 'none')
      : row('came-in', 'Came in', 'none', slug('other-income'));
  });
}

const categoryWord = (cats: ReviewCategory[], s: string) => cats.find((x) => x.slug === s)?.name ?? s;

// ------------------------------------------------------------------ the AI's part

export interface AiAsk {
  /** the rows it speaks for */
  ns: number[];
  /** what is sent: letters only, no account number, reference, amount, date or balance */
  text: string;
  direction: 'debit' | 'credit';
  /** the bank marks it as a shop */
  shop: boolean;
}

const lettersOnly = (s: string) =>
  s
    .replace(/[\w.-]*\d{4,}[\w.-]*(@\w+)?/g, ' ')
    .replace(/\bP2[AMV]\b/gi, ' ')
    .replace(/\d+/g, ' ')
    .replace(/^(\w+)[\s/]+/, '$1 ')
    .replace(/\s*\/\s*(?=\/|$)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

/** The rows the rules couldn't settle, one question per name; rows with people never go. */
export function needsAi(rows: ReadRow[], tidy: TidyRow[]): AiAsk[] {
  const by = new Map<string, AiAsk>();
  rows.forEach((r, i) => {
    const t = tidy[i]!;
    // settled, but a shop's name can still be cut short or garbled when the file didn't clean it
    if (t.by !== 'none') return;
    const k = `${merchantKey(t.payee)}|${r.direction}`;
    const had = by.get(k);
    if (had) had.ns.push(r.n);
    else
      by.set(k, {
        ns: [r.n],
        text: lettersOnly(r.description) || t.payee,
        direction: r.direction,
        shop: readNarration(r.description).to === 'shop',
      });
  });
  return [...by.values()];
}

export interface AiAnswer {
  i: number;
  name?: string | null;
  kind?: string | null;
  category?: string | null;
  sure?: boolean | null;
}

/** A cleaned name must still be the same name: one of its words begins as a word the bank printed does. */
function sameNamed(name: string, printed: string): boolean {
  const a = personKey(name)
    .split(' ')
    .filter((w) => w.length >= 3);
  const b = personKey(printed).replace(/ /g, '');
  return name.length <= 60 && a.some((w) => b.includes(w.slice(0, 4)));
}

/** The AI's answers put on their rows, each checked: a debit can't come in, a category must be one of theirs. */
export function withAi(
  rows: ReadRow[],
  tidy: TidyRow[],
  asks: AiAsk[],
  answers: AiAnswer[],
  categories: ReviewCategory[],
): TidyRow[] {
  const out = [...tidy];
  const at = new Map(rows.map((r, i) => [r.n, i]));
  for (const a of answers) {
    const q = asks[a.i];
    if (!q) continue;
    const debit = q.direction === 'debit';
    const allowed: SuggestionKind[] = debit
      ? ['spend', 'person', 'card-bill', 'cost']
      : ['came-in', 'person', 'refund'];
    // the bank marks it as a shop: a trader's own name over the door doesn't make it a person
    const kind =
      allowed.find((k) => k === a.kind && !(k === 'person' && q.shop)) ?? (debit ? 'spend' : 'came-in');
    const cat =
      MOVES.includes(kind) || !a.category
        ? null
        : (categories.find(
            (c) =>
              c.kind === (debit ? 'expense' : 'income') &&
              c.name.toLowerCase() === a.category!.trim().toLowerCase(),
          ) ?? null);
    for (const n of q.ns) {
      const i = at.get(n)!;
      const t = out[i]!;
      const name = a.name ? tidyName(a.name) : '';
      out[i] = {
        ...t,
        payee: name && sameNamed(name, q.text) ? name : t.payee,
        kind,
        categoryId: MOVES.includes(kind)
          ? (categories.find((c) => c.slug === 'transfers')?.id ?? null)
          : (cat?.id ?? t.categoryId),
        why: MOVES.includes(kind)
          ? kind === 'card-bill'
            ? 'Looks like a card bill'
            : 'Looks like a person'
          : cat
            ? a.sure === false
              ? 'A guess from the name'
              : 'From the name'
            : t.why,
        by: 'ai',
        sure: !!(MOVES.includes(kind) || cat || !debit) && a.sure !== false,
      };
    }
  }
  return out;
}
