import { addDays, type Ymd, ymdString } from './dates';
import { monthOf } from './insights';

/**
 * Search across all payments in plain words (spec 0027 §D): merchant or note text, `>500`, `<2k`, `₹1,240`, `1.5k`,
 * a category name, an account ("hdfc card", "··5678"), a month ("dec", "last month"), `in` / `out`, "to check",
 * "from mail". Rules only; the Dart port reads the same fixtures (fixtures/search.json).
 */
export interface MoneyQuery {
  /** what is left: words that must all appear in the merchant, title, note or tags */
  text: string;
  /** amounts in paise, inclusive */
  min?: number;
  max?: number;
  /** an exact amount; a whole-rupee figure also matches amounts that round to it */
  exact?: number;
  categoryIds: string[];
  accountIds: string[];
  /** YYYY-MM */
  month?: string;
  /** YYYY-MM-DD, inclusive */
  from?: string;
  to?: string;
  direction?: 'debit' | 'credit';
  /** only payments not looked at yet */
  toCheck?: boolean;
  /** seen in this source ('email', 'sms', 'notification', 'manual', 'statement', 'recurring') */
  source?: string;
}

export interface MoneyQueryContext {
  /** YYYY-MM-DD in the person's zone */
  today: string;
  categories: { id: string; name: string; slug: string | null }[];
  accounts: {
    id: string;
    name: string;
    institution: string | null;
    last4: string | null;
    kind: string;
  }[];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const PREP = String.raw`(?:\b(?:in|on|during|for|from|since)\s+)?`;
const NUM = String.raw`(\d[\d,]*(?:\.\d+)?)\s*(k|l|lakh|lakhs)?\b`;

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const toMinor = (n: string, unit?: string) => {
  const v = Number(n.replace(/,/g, ''));
  const mult = !unit ? 1 : unit === 'k' ? 1_000 : 100_000;
  return Math.round(v * mult * 100);
};

const parseYmd = (s: string): Ymd => {
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  return { y, m, d };
};
const monthKey = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;
const shiftMonth = (y: number, m: number, by: number) => {
  const i = y * 12 + (m - 1) + by;
  return monthKey(Math.floor(i / 12), (i % 12) + 1);
};

/** Reads a search box's words into filters; what it doesn't understand stays as text. */
export function parseMoneyQuery(q: string, ctx: MoneyQueryContext): MoneyQuery {
  const out: MoneyQuery = { text: '', categoryIds: [], accountIds: [] };
  let s = ` ${q.toLowerCase().replace(/\s+/g, ' ').trim()} `;
  const take = (re: RegExp, f: (m: RegExpExecArray) => boolean | void) => {
    for (let guard = 0; guard < 10; guard++) {
      const m = re.exec(s);
      if (!m) return;
      if (f(m) === false) return;
      s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`;
    }
  };
  const today = parseYmd(ctx.today);

  // what state, which source
  take(/\b(?:to check|to review|unreviewed|not reviewed|needs? (?:a )?(?:look|review)|new ones?)\b/, () => {
    out.toCheck = true;
  });
  const sources: [RegExp, string][] = [
    [/\b(?:from |via |in |by )?(?:e-?mails?|gmail|mail)\b/, 'email'],
    [/\b(?:from |via |by )?sms\b/, 'sms'],
    [/\b(?:from |via )?(?:app )?notifications?\b/, 'notification'],
    [/\b(?:typed|manual|by hand|added by me)\b/, 'manual'],
    [/\b(?:from |via )?(?:statements?|imported)\b/, 'statement'],
    [/\b(?:recurring|repeating)\b/, 'recurring'],
  ];
  for (const [re, src] of sources)
    take(re, () => {
      out.source = src;
    });

  // when
  take(new RegExp(String.raw`${PREP}\b(this|last|previous)\s+month\b`), (m) => {
    out.month = shiftMonth(today.y, today.m, m[1] === 'this' ? 0 : -1);
  });
  take(new RegExp(String.raw`${PREP}\b(this|last|previous)\s+week\b`), (m) => {
    const back = (new Date(Date.UTC(today.y, today.m - 1, today.d)).getUTCDay() + 6) % 7; // since Monday
    const monday = addDays(today, -back);
    if (m[1] === 'this') {
      out.from = ymdString(monday);
      out.to = ctx.today;
    } else {
      out.from = ymdString(addDays(monday, -7));
      out.to = ymdString(addDays(monday, -1));
    }
  });
  take(new RegExp(String.raw`${PREP}\b(?:the\s+)?(?:last|past)\s+(\d{1,3})\s+days?\b`), (m) => {
    out.from = ymdString(addDays(today, -(Number(m[1]) - 1)));
    out.to = ctx.today;
  });
  take(new RegExp(String.raw`${PREP}\b(today|yesterday)\b`), (m) => {
    const d = m[1] === 'today' ? ctx.today : ymdString(addDays(today, -1));
    out.from = d;
    out.to = d;
  });
  take(new RegExp(String.raw`${PREP}\b(\d{4})-(0[1-9]|1[0-2])\b`), (m) => {
    out.month = `${m[1]}-${m[2]}`;
  });
  take(new RegExp(String.raw`${PREP}\b${MON}\b(?:\s*'?(\d{4}|\d{2})\b)?`), (m) => {
    const mo = MONTHS.indexOf(m[1]!.slice(0, 3)) + 1;
    if (m[2]) {
      const y = m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
      out.month = monthKey(y, mo);
    } else out.month = monthKey(mo > today.m ? today.y - 1 : today.y, mo); // the latest one, not the future
  });

  // how much
  take(
    new RegExp(String.raw`(?:\bbetween\s+)?(?:₹|rs\.?\s*)?${NUM}\s*(?:-|–|to|and)\s*(?:₹|rs\.?\s*)?${NUM}`),
    (m) => {
      const a = toMinor(m[1]!, m[2]);
      const b = toMinor(m[3]!, m[4]);
      out.min = Math.min(a, b);
      out.max = Math.max(a, b);
    },
  );
  take(
    new RegExp(
      String.raw`(>=|<=|>|<|\bover\b|\babove\b|\bmore than\b|\bunder\b|\bbelow\b|\bless than\b|\bat least\b|\bat most\b)\s*(?:₹|rs\.?\s*)?${NUM}`,
    ),
    (m) => {
      const v = toMinor(m[2]!, m[3]);
      if (/^(?:>|>=|over|above|more than|at least)$/.test(m[1]!)) out.min = v;
      else out.max = v;
    },
  );
  // accounts by their last digits: ··5678, xx5678, *5678, ending 5678
  take(/(?:··|\.\.|xx+|\*+|ending\s+|card\s+)(\d{3,6})\b/, (m) => {
    const hit = ctx.accounts.filter((a) => a.last4 === m[1]);
    if (!hit.length) return false;
    for (const a of hit) if (!out.accountIds.includes(a.id)) out.accountIds.push(a.id);
  });
  take(/(?:₹|\brs\.?\s*|\binr\s*)(\d[\d,]*(?:\.\d+)?)\s*(k|l|lakh|lakhs)?\b/, (m) => {
    out.exact = toMinor(m[1]!, m[2]);
  });
  take(/(?<![\w.])(\d+(?:\.\d+)?)\s*(k|l|lakh|lakhs)\b/, (m) => {
    out.exact = toMinor(m[1]!, m[2]);
  });
  // a bare number: an account's last digits if one has them, else an amount
  take(/(?<![\w.,])(\d[\d,]*(?:\.\d{1,2})?)(?![\w.,])/, (m) => {
    const hit = ctx.accounts.filter((a) => a.last4 && a.last4 === m[1]);
    if (hit.length) {
      for (const a of hit) if (!out.accountIds.includes(a.id)) out.accountIds.push(a.id);
    } else if (out.exact === undefined) out.exact = toMinor(m[1]!);
    else return false;
  });

  // which account: "hdfc card", "icici bank", an account's own name
  const KINDS: [RegExp, string[]][] = [
    [/^(?:credit )?cards?$/, ['card']],
    [/^(?:bank|account|a\/?c|savings)$/, ['bank']],
    [/^upi$/, ['upi']],
    [/^wallet$/, ['wallet']],
    [/^loan$/, ['loan']],
  ];
  const institutions = [
    ...new Set(ctx.accounts.map((a) => a.institution?.toLowerCase()).filter((x): x is string => !!x)),
  ];
  for (const inst of institutions.sort((a, b) => b.length - a.length)) {
    const esc = inst.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    take(
      new RegExp(
        String.raw`\b${esc}\b(?:\s+((?:credit\s+)?cards?|bank|account|a\/?c|savings|upi|wallet|loan)\b)?`,
      ),
      (m) => {
        const kinds = m[1] ? (KINDS.find(([re]) => re.test(m[1]!))?.[1] ?? null) : null;
        const hit = ctx.accounts.filter(
          (a) => a.institution?.toLowerCase() === inst && (!kinds || kinds.includes(a.kind)),
        );
        if (!hit.length) return false;
        for (const a of hit) if (!out.accountIds.includes(a.id)) out.accountIds.push(a.id);
      },
    );
  }
  for (const a of [...ctx.accounts].sort((x, y) => y.name.length - x.name.length)) {
    const n = norm(a.name);
    if (n.length < 3) continue;
    const esc = n.replace(/ /g, '\\s+');
    take(new RegExp(String.raw`\b${esc}\b`), () => {
      if (!out.accountIds.includes(a.id)) out.accountIds.push(a.id);
    });
  }

  // which category: its name, its slug, or a word of its name ("food" → Food & dining)
  const STOP = new Set(['and', 'the', 'for', 'other', 'personal', 'care']);
  for (const c of [...ctx.categories].sort((a, b) => b.name.length - a.name.length)) {
    const n = norm(c.name);
    if (!n) continue;
    take(new RegExp(String.raw`\b${n.replace(/ and /g, ' (?:and |& )?').replace(/ /g, '\\s+')}\b`), () => {
      if (!out.categoryIds.includes(c.id)) out.categoryIds.push(c.id);
    });
  }
  const words = s.split(' ').filter(Boolean);
  const kept: string[] = [];
  for (const w of words) {
    const bare = norm(w);
    const hit =
      bare.length >= 3
        ? ctx.categories.filter(
            (c) =>
              c.slug === bare ||
              (!STOP.has(bare) &&
                norm(c.name)
                  .split(' ')
                  .some(
                    (x) =>
                      x.length >= 4 && (x === bare || (bare.length >= 4 && x === bare.replace(/s$/, ''))),
                  )),
          )
        : [];
    if (!hit.length) kept.push(w);
    for (const c of hit) if (!out.categoryIds.includes(c.id)) out.categoryIds.push(c.id);
  }

  // in / out: alone, at the ends, or as "money in"
  const rest = kept.join(' ');
  const dirs: [RegExp, 'debit' | 'credit'][] = [
    [/(?:^|\s)(?:money\s+)?out(?:\s|$)|\b(?:spent|spending|debits?|paid out|outgoing)\b/, 'debit'],
    [/(?:^|\s)(?:money\s+)?in(?:\s|$)|\b(?:income|credits?|received|incoming)\b/, 'credit'],
  ];
  let text = ` ${rest} `;
  for (const [re, d] of dirs) {
    const m = re.exec(text);
    if (!m) continue;
    const word = m[0].trim();
    const alone = /^(?:in|out)$/.test(word);
    const atEdge =
      text.trim() === word || text.trim().startsWith(`${word} `) || text.trim().endsWith(` ${word}`);
    if (alone && !atEdge) continue;
    out.direction = d;
    text = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
    break;
  }
  out.text = text
    .replace(/[^\p{L}\p{N}@.'&\- ]+/gu, ' ')
    .split(' ')
    .filter(
      (w) =>
        w && !/^(?:payments?|transactions?|show|me|all|my|with|at|on|in|to|the|and|for|of|from)$/.test(w),
    )
    .join(' ')
    .replace(/^[.\-'\s]+|[.\-'\s]+$/g, '')
    .trim();
  return out;
}

export interface MoneyQueryTx {
  amountMinor: number;
  direction: 'debit' | 'credit';
  occurredAt: string;
  merchant: string;
  rawMerchant?: string;
  title?: string;
  note?: string;
  tags?: string[];
  categoryId: string | null;
  accountId: string | null;
  reviewed?: boolean;
  source?: string;
  seenIn?: string[];
}

const localDate = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(iso));

/** Whether a payment is one the query asks for. Dates are read in the person's zone. */
export function matchesQuery(tx: MoneyQueryTx, query: MoneyQuery, timeZone = 'Asia/Kolkata'): boolean {
  if (query.direction && tx.direction !== query.direction) return false;
  if (query.toCheck && tx.reviewed !== false) return false;
  if (query.source && tx.source !== query.source && !(tx.seenIn ?? []).includes(query.source)) return false;
  if (query.min !== undefined && tx.amountMinor < query.min) return false;
  if (query.max !== undefined && tx.amountMinor > query.max) return false;
  if (query.exact !== undefined) {
    const same =
      tx.amountMinor === query.exact ||
      (query.exact % 100 === 0 && Math.round(tx.amountMinor / 100) * 100 === query.exact);
    if (!same) return false;
  }
  if (query.categoryIds.length && !(tx.categoryId && query.categoryIds.includes(tx.categoryId))) return false;
  if (query.accountIds.length && !(tx.accountId && query.accountIds.includes(tx.accountId))) return false;
  if (query.month && monthOf(tx.occurredAt, timeZone) !== query.month) return false;
  if (query.from || query.to) {
    const d = localDate(tx.occurredAt, timeZone);
    if (query.from && d < query.from) return false;
    if (query.to && d > query.to) return false;
  }
  if (query.text) {
    const hay = norm([tx.merchant, tx.rawMerchant, tx.title, tx.note, ...(tx.tags ?? [])].join(' '));
    for (const w of norm(query.text).split(' ')) if (w && !hay.includes(w)) return false;
  }
  return true;
}
