/**
 * Which of the person's accounts a payment belongs to (spec 0034 §2, ADR-0023). ORVYN never makes an account by
 * itself: a payment it can't place keeps a hint ("HDFC ··7734") and waits for one answer, which is remembered.
 * Pure functions; the phone has the same rules in apps/mobile/lib/money/accounts.dart, held to fixtures/accounts.json.
 */

/** One bank or card issuer: the name everything is filed under, and what SMS, mail and names call it. */
const BANKS: [string, RegExp][] = [
  ['HDFC', /\bhdfc\b/i],
  ['ICICI', /\bicici\b/i],
  ['SBI', /\bsbi\b|\bstate bank\b/i],
  ['Axis', /\baxis\b/i],
  ['Kotak', /\bkotak\b/i],
  ['Amex', /\bamex\b|\bamerican express\b/i],
  ['IDFC', /\bidfc\b/i],
  ['Yes Bank', /\byes ?bank\b/i],
  ['IndusInd', /\bindusind\b/i],
  ['AU', /\bau (?:small finance )?bank\b/i],
  ['RBL', /\brbl\b/i],
  ['Federal', /\bfederal\b/i],
  ['Bank of Baroda', /\bbob\b|\bbank of baroda\b/i],
  ['PNB', /\bpnb\b|\bpunjab national\b/i],
  ['Canara', /\bcanara\b/i],
  ['Union Bank', /\bunion bank\b/i],
  ['IDBI', /\bidbi\b/i],
  ['Bandhan', /\bbandhan\b/i],
  ['Indian Overseas Bank', /\biob\b|\bindian overseas\b/i],
  ['Indian Bank', /\bindian bank\b/i],
  ['Standard Chartered', /\bstandard chartered\b|\bstanchart\b/i],
  ['HSBC', /\bhsbc\b/i],
  ['Citi', /\bciti(?:bank)?\b/i],
  ['DBS', /\bdbs\b/i],
];
/** UPI apps are ways of paying, never accounts */
const APPS: [string, RegExp][] = [
  ['GPay', /\bgpay\b|\bgoogle pay\b/i],
  ['PhonePe', /\bphone ?pe\b/i],
  ['Paytm', /\bpaytm\b/i],
];

/** The banks, by the name ORVYN files them under (for pickers). */
export const BANK_NAMES = BANKS.map(([n]) => n);

/** The bank a text names ("HDFC Bank", "SBI Card", "IDFC First", "State Bank of India"), or null. */
export function institutionOf(text: string | null | undefined): string | null {
  if (!text) return null;
  return BANKS.find(([, re]) => re.test(text))?.[0] ?? null;
}

/** Banks by the first four letters of their IFSC codes: a statement prints its own branch's. */
const IFSC: Record<string, string> = {
  HDFC: 'HDFC',
  ICIC: 'ICICI',
  SBIN: 'SBI',
  UTIB: 'Axis',
  KKBK: 'Kotak',
  IDFB: 'IDFC',
  YESB: 'Yes Bank',
  INDB: 'IndusInd',
  AUBL: 'AU',
  RATN: 'RBL',
  FDRL: 'Federal',
  BARB: 'Bank of Baroda',
  PUNB: 'PNB',
  CNRB: 'Canara',
  UBIN: 'Union Bank',
  IBKL: 'IDBI',
  BDBL: 'Bandhan',
  IOBA: 'Indian Overseas Bank',
  IDIB: 'Indian Bank',
  SCBL: 'Standard Chartered',
  HSBC: 'HSBC',
  CITI: 'Citi',
  DBSS: 'DBS',
};

/**
 * The bank a longer text is about (a statement's header): its IFSC code, else the bank named first. A header may name
 * other banks further down ("transfers to my HDFC account"), so the order of BANKS must not decide.
 */
export function bankInText(text: string | null | undefined): string | null {
  if (!text) return null;
  const code = /\bIFSC?\b[^A-Z0-9]*(?:code)?[^A-Z0-9]*([A-Z]{4})0[A-Z0-9]{6}\b/i
    .exec(text)?.[1]
    ?.toUpperCase();
  if (code && IFSC[code]) return IFSC[code];
  let best: { name: string; at: number } | null = null;
  for (const [name, re] of BANKS) {
    const at = text.search(re);
    if (at >= 0 && (!best || at < best.at)) best = { name, at };
  }
  return best?.name ?? null;
}

/** The UPI app a text names, or null. */
export function upiAppOf(text: string | null | undefined): string | null {
  if (!text) return null;
  return APPS.find(([, re]) => re.test(text))?.[0] ?? null;
}

export type IdentityType = 'digits' | 'app' | 'name';
/** Something a message can name an account by. `by`: typed by the person, learned by ORVYN, or from an answer. */
export interface Identity {
  t: IdentityType;
  v: string;
  by: 'you' | 'learned' | 'answer';
}

/** What a message said about the account: bank, last digits, kind ('card' only for a credit card), UPI app. */
export interface AccountHint {
  institution: string | null;
  last4: string | null;
  kind: 'bank' | 'card' | 'upi' | null;
}

export interface AccountLike {
  id: string;
  name: string;
  kind: string;
  last4?: string | null;
  institution?: string | null;
  archived?: boolean;
  identities?: Identity[] | null;
}

export type Resolution =
  { to: 'account'; id: string; learn: Identity | null } | { to: 'ask'; ids: string[] } | { to: 'none' };

/** The same last digits as banks print them: one ends with the other, 3 digits at least ("417" and "4417"). */
export function sameDigits(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b || a.length < 3 || b.length < 3) return false;
  return a.endsWith(b) || b.endsWith(a);
}

/** The bank an account belongs to: its institution, else what its name says. */
export const bankOf = (a: AccountLike): string | null =>
  institutionOf(a.institution) ?? institutionOf(a.name);

const digitsOf = (a: AccountLike): string[] => [
  ...(a.last4 ? [a.last4] : []),
  ...(a.identities ?? []).filter((i) => i.t === 'digits').map((i) => i.v),
];
const MONEY_KINDS = new Set(['bank', 'card', 'wallet', 'loan']);
const fits = (a: AccountLike, kind: AccountHint['kind']) =>
  kind === 'card'
    ? a.kind === 'card'
    : kind === 'bank'
      ? a.kind === 'bank'
      : a.kind === 'bank' || a.kind === 'card';

/** Normalised hint: the bank as ORVYN files it, an app moved out of `institution`. */
export function hintOf(h: AccountHint): {
  bank: string | null;
  app: string | null;
  last4: string | null;
  kind: AccountHint['kind'];
} {
  const app = h.kind === 'upi' ? (upiAppOf(h.institution) ?? h.institution) : null;
  return { bank: app ? null : institutionOf(h.institution), app, last4: h.last4, kind: h.kind };
}

/** A key that groups payments waiting for the same answer ("HDFC|7734", "upi:GPay"). Null = nothing to go on. */
export function hintKey(h: AccountHint | null | undefined): string | null {
  if (!h) return null;
  const n = hintOf(h);
  if (n.app) return `upi:${n.app}`;
  if (!n.bank && !n.last4) return null;
  return `${n.bank ?? ''}|${n.last4 ?? ''}`;
}

/**
 * The account a payment belongs to (spec 0034 §2). In order, the first rule that gives exactly one wins:
 *  1. a known identity: the same digits, within the named bank (or among every account when no bank is named);
 *  2. the bank has one account of that kind: it, and its digits are learned;
 *  3. several: ask, with those as the choices;
 *  4. a UPI app: the account that app was learned for, else wait (the bank's own SMS usually follows);
 *  5. nothing: no account; the hint is kept and asked about.
 */
export function resolveAccount(hint: AccountHint, accounts: readonly AccountLike[]): Resolution {
  const live = accounts.filter((a) => !a.archived && MONEY_KINDS.has(a.kind));
  const h = hintOf(hint);
  if (h.app) {
    const app = h.app.toLowerCase();
    const found = live.filter((a) =>
      (a.identities ?? []).some((i) => i.t === 'app' && i.v.toLowerCase() === app),
    );
    return found.length === 1 ? { to: 'account', id: found[0]!.id, learn: null } : { to: 'none' };
  }
  const sameBank = h.bank ? live.filter((a) => bankOf(a) === h.bank) : [];
  if (h.last4) {
    const pool = h.bank ? sameBank : live;
    const hits = pool.filter((a) => digitsOf(a).some((d) => sameDigits(d, h.last4)));
    const exact = hits.filter((a) => digitsOf(a).includes(h.last4!));
    if (hits.length === 1) return { to: 'account', id: hits[0]!.id, learn: null };
    if (exact.length === 1) return { to: 'account', id: exact[0]!.id, learn: null };
    if (hits.length > 1) return { to: 'ask', ids: hits.map((a) => a.id) };
    if (!h.bank) return { to: 'none' };
  }
  if (!h.bank) return { to: 'none' };
  // a card SMS never lands on a bank account that shows other digits, nor the other way round
  const typed = sameBank.filter((a) => fits(a, h.kind));
  if (typed.length === 1) {
    const a = typed[0]!;
    const known = digitsOf(a);
    if (h.last4 && known.length && a.kind === 'card') return { to: 'ask', ids: [a.id] }; // another card of the bank?
    return {
      to: 'account',
      id: a.id,
      learn:
        h.last4 && !known.some((d) => sameDigits(d, h.last4))
          ? { t: 'digits', v: h.last4, by: 'learned' }
          : null,
    };
  }
  if (typed.length > 1) return { to: 'ask', ids: typed.map((a) => a.id) };
  return { to: 'none' };
}

/** The identity an answer teaches the chosen account (digits, or the UPI app), or null. */
export function identityFromHint(hint: AccountHint): Identity | null {
  const h = hintOf(hint);
  if (h.app) return { t: 'app', v: h.app, by: 'answer' };
  if (h.last4) return { t: 'digits', v: h.last4, by: 'answer' };
  return null;
}

/** The identities with one more, without repeating digits already covered. */
export function withIdentity(list: readonly Identity[] | null | undefined, add: Identity | null): Identity[] {
  const cur = [...(list ?? [])];
  if (!add) return cur;
  const dup = cur.some(
    (i) => i.t === add.t && (add.t === 'digits' ? i.v === add.v : i.v.toLowerCase() === add.v.toLowerCase()),
  );
  return dup ? cur : [...cur, add].slice(-40);
}

/** Choices to offer for a waiting hint: the resolver's, else every account of that bank, else every account. */
export function choicesFor(hint: AccountHint, accounts: readonly AccountLike[]): string[] {
  const r = resolveAccount(hint, accounts);
  if (r.to === 'ask') return r.ids;
  if (r.to === 'account') return [r.id];
  const live = accounts.filter((a) => !a.archived && MONEY_KINDS.has(a.kind));
  const h = hintOf(hint);
  const bank = h.bank ? live.filter((a) => bankOf(a) === h.bank) : [];
  return (bank.length ? bank : live).map((a) => a.id);
}

/** The name an account added from a hint gets ("HDFC ··7734", "HDFC card ··5582"). */
export function nameFromHint(hint: AccountHint): string {
  const h = hintOf(hint);
  return [h.bank ?? h.app ?? 'Account', h.kind === 'card' ? 'card' : null, h.last4 ? `··${h.last4}` : null]
    .filter(Boolean)
    .join(' ');
}

/* ------------------------------------------------ joining doubles ------------------------------------------------ */

/** An account ORVYN made by itself before 0034 ("HDFC ··1234", "HDFC card ··5678", "GPay"). */
export function looksAutomatic(a: AccountLike): boolean {
  if (a.kind === 'upi') return true;
  const bank = a.institution ?? '';
  if (!bank) return false;
  const esc = bank.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^(?:${esc}|Bank)(?: card)?(?: ··\\d{3,6})?$`).test(a.name.trim());
}

export interface JoinSuggestion {
  bank: string;
  /** the one to keep: one the person made, else the one with most payments */
  keep: string;
  others: string[];
  /** automatic too, but of another kind (a card beside a bank account): shown unticked */
  maybe: string[];
}

/**
 * Banks that appear more than once where at least one was made automatically: "HDFC is here 4 times". UPI app
 * accounts are offered with the bank they were used beside most, when the person has only one bank.
 */
export function suggestJoins(
  accounts: readonly AccountLike[],
  paymentsOf: (id: string) => number = () => 0,
): JoinSuggestion[] {
  const live = accounts.filter((a) => !a.archived && MONEY_KINDS.has(a.kind));
  const groups = new Map<string, AccountLike[]>();
  for (const a of live) {
    const b = bankOf(a);
    if (b) groups.set(b, [...(groups.get(b) ?? []), a]);
  }
  const apps = accounts.filter((a) => !a.archived && a.kind === 'upi');
  const out: JoinSuggestion[] = [];
  for (const [bank, list] of groups) {
    const withApps = groups.size === 1 ? [...list, ...apps] : list;
    if (withApps.length < 2 || !withApps.some(looksAutomatic)) continue;
    const keep =
      [...withApps]
        .filter((a) => a.kind !== 'upi')
        .sort(
          (x, y) =>
            Number(looksAutomatic(x)) - Number(looksAutomatic(y)) ||
            Number(y.kind === 'bank') - Number(x.kind === 'bank') ||
            paymentsOf(y.id) - paymentsOf(x.id),
        )[0] ?? withApps[0]!;
    const auto = withApps.filter((a) => a.id !== keep.id && looksAutomatic(a));
    // a card made from SMS beside a bank account may be a debit card, or a real credit card: offered, not ticked
    const same = (a: AccountLike) => a.kind === keep.kind || a.kind === 'upi';
    const others = auto.filter(same).map((a) => a.id);
    const maybe = auto.filter((a) => !same(a)).map((a) => a.id);
    if (others.length || maybe.length) out.push({ bank, keep: keep.id, others, maybe });
  }
  return out;
}

/** The identities the kept account gains from the ones joined into it. */
export function identitiesFromJoin(keep: AccountLike, others: readonly AccountLike[]): Identity[] {
  let ids = [...(keep.identities ?? [])];
  for (const o of others) {
    for (const d of digitsOf(o))
      if (!digitsOf({ ...keep, identities: ids }).some((x) => x === d))
        ids = withIdentity(ids, { t: 'digits', v: d, by: 'learned' });
    if (o.kind === 'upi')
      ids = withIdentity(ids, { t: 'app', v: upiAppOf(o.institution ?? o.name) ?? o.name, by: 'learned' });
    for (const i of o.identities ?? []) ids = withIdentity(ids, i);
  }
  return ids;
}
