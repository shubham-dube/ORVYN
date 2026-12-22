/**
 * Cards (spec 0034 §4, §5): cash taken from a card, what debt costs, and the next 30 days of card dues.
 *
 * - **Cash from a card** is one group of three sides: the charge on the card, the money arriving in a bank, and the
 *   difference, which is the only cost. ORVYN suggests a group when a card charge is followed within 5 days by a credit
 *   0.5 to 5 % smaller, or when the charge goes to a payee used this way before. It never links without a yes, unless
 *   the person said "always for this payee".
 * - **Cost of debt** is kept apart from spending: cash charges, interest, late fees and GST, by month, as a rate a year
 *   against what was on the cards, and against one loan at a rate the person types.
 * - **Dues plan**: what each card wants paid in the next 30 days, and, when money is short, the cheapest way to cover
 *   it from the cards' free limits. It only plans; ORVYN never moves money.
 *
 * Pure. Amounts are integer paise.
 */

export type CostKind = 'interest' | 'late' | 'cash' | 'gst' | 'fee';

const COSTS: [CostKind, RegExp][] = [
  ['gst', /\b(?:[icsu]?gst|service tax)\b/i],
  ['late', /\blate\s*(?:payment\s*)?(?:fee|fees|charges?)\b/i],
  ['cash', /\bcash\s*(?:advance|withdrawal)?\s*(?:fee|fees|charges?)\b/i],
  ['interest', /\b(?:interest|finance\s*charges?)\b/i],
  ['fee', /\b(?:annual|joining|renewal|membership|over\s*limit|overlimit)\s*(?:fee|fees|charges?)\b/i],
];

/** Whether a card line is a cost of debt, and which kind ("IGST on finance charges" is GST). */
export function costKindOf(text: string): CostKind | null {
  for (const [kind, re] of COSTS) if (re.test(text)) return kind;
  return null;
}

export interface CardTx {
  id: string;
  amountMinor: number;
  direction: 'debit' | 'credit' | string;
  occurredAt: string;
  accountId: string | null;
  merchant?: string | null;
  groupId?: string | null;
  toAccountId?: string | null;
}

export interface CashGroupView {
  id: string;
  chargeIds: string[];
  arrivalIds: string[];
  chargedAt: string;
  expectedMinor: number;
  state: string;
  payee: string;
}

export interface CashSuggestion {
  chargeId: string;
  /** the credit that looks like the money arriving; null when only the payee says so */
  arrivalId: string | null;
  chargeMinor: number;
  expectedMinor: number;
  costMinor: number;
  payee: string;
  reason: 'amount' | 'payee';
  /** the person said "always for this payee": make it without asking */
  auto: boolean;
}

const DAY = 86_400_000;
export const CASH_WINDOW_DAYS = 5;
export const CASH_LATE_DAYS = 3;
/** the arrival is 0.5 % to 5 % less than the charge */
export const CASH_MIN_BP = 50;
export const CASH_MAX_BP = 500;

export const payeeKey = (s: string | null | undefined) =>
  (s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * Card charges that look like cash taken from the card. `always` are payee keys the person said yes to for good;
 * `groups` are the groups already made (their payees and how much they kept).
 */
export function cashSuggestions(input: {
  txs: CardTx[];
  cardIds: string[];
  mineIds: string[];
  groups: CashGroupView[];
  always?: string[];
}): CashSuggestion[] {
  const cards = new Set(input.cardIds);
  const mine = new Set(input.mineIds);
  const always = new Set((input.always ?? []).map(payeeKey));
  const used = new Set(input.groups.flatMap((g) => [...g.chargeIds, ...g.arrivalIds]));
  const free = (t: CardTx) => !t.groupId && !used.has(t.id) && !t.toAccountId;
  // what each payee kept last time, as basis points of the charge
  const keptBp = new Map<string, number>();
  for (const g of [...input.groups].sort((a, b) => a.chargedAt.localeCompare(b.chargedAt))) {
    const charged = input.txs
      .filter((t) => g.chargeIds.includes(t.id))
      .reduce((s, t) => s + t.amountMinor, 0);
    if (charged > 0 && g.state !== 'cancelled' && g.payee)
      keptBp.set(payeeKey(g.payee), Math.round(((charged - g.expectedMinor) * 10_000) / charged));
  }
  const charges = input.txs
    .filter((t) => free(t) && t.direction !== 'credit' && t.accountId && cards.has(t.accountId))
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  const arrivals = input.txs.filter(
    (t) => free(t) && t.direction === 'credit' && t.accountId && mine.has(t.accountId),
  );
  const taken = new Set<string>();
  const out: CashSuggestion[] = [];
  for (const c of charges) {
    const at = Date.parse(c.occurredAt);
    const fits = arrivals
      .filter((a) => !taken.has(a.id))
      .filter((a) => {
        const gap = Date.parse(a.occurredAt) - at;
        const keptBp = ((c.amountMinor - a.amountMinor) * 10_000) / c.amountMinor;
        return gap >= 0 && gap <= CASH_WINDOW_DAYS * DAY && keptBp >= CASH_MIN_BP && keptBp <= CASH_MAX_BP;
      })
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    const key = payeeKey(c.merchant);
    const payee = c.merchant ?? '';
    const auto = !!key && always.has(key);
    const arrival = fits[0];
    if (arrival) {
      taken.add(arrival.id);
      out.push({
        chargeId: c.id,
        arrivalId: arrival.id,
        chargeMinor: c.amountMinor,
        expectedMinor: arrival.amountMinor,
        costMinor: c.amountMinor - arrival.amountMinor,
        payee,
        reason: 'amount',
        auto,
      });
    } else if (key && keptBp.has(key)) {
      const expected = c.amountMinor - Math.round((c.amountMinor * keptBp.get(key)!) / 10_000);
      out.push({
        chargeId: c.id,
        arrivalId: null,
        chargeMinor: c.amountMinor,
        expectedMinor: expected,
        costMinor: c.amountMinor - expected,
        payee,
        reason: 'payee',
        auto,
      });
    }
  }
  return out;
}

/** A credit that looks like the money of a group still on its way: in the window, not more than expected + 1 %. */
export function arrivalFor(group: CashGroupView, txs: CardTx[], mineIds: string[]): CardTx | null {
  const mine = new Set(mineIds);
  const at = Date.parse(group.chargedAt);
  return (
    txs
      .filter(
        (t) =>
          !t.groupId &&
          t.direction === 'credit' &&
          t.accountId !== null &&
          mine.has(t.accountId) &&
          Date.parse(t.occurredAt) >= at &&
          Date.parse(t.occurredAt) - at <= CASH_WINDOW_DAYS * DAY &&
          t.amountMinor <= Math.round(group.expectedMinor * 1.01) &&
          t.amountMinor >= Math.round(group.expectedMinor * 0.9),
      )
      .sort(
        (a, b) =>
          Math.abs(a.amountMinor - group.expectedMinor) - Math.abs(b.amountMinor - group.expectedMinor) ||
          a.occurredAt.localeCompare(b.occurredAt),
      )[0] ?? null
  );
}

/** Groups still on their way after 3 days: ORVYN asks. */
export function lateCash(groups: CashGroupView[], now: string): CashGroupView[] {
  return groups.filter(
    (g) => g.state === 'on_the_way' && Date.parse(now) - Date.parse(g.chargedAt) > CASH_LATE_DAYS * DAY,
  );
}

export interface CostItem {
  /** YYYY-MM-DD */
  day: string;
  amountMinor: number;
  kind: CostKind;
}

export interface CostMonth {
  /** YYYY-MM */
  month: string;
  costMinor: number;
  byKind: Partial<Record<CostKind, number>>;
  /** what was on the cards on an average day of the month; null when no day is kept */
  avgOnCardsMinor: number | null;
  /** cost × 12 ÷ what was on the cards, in basis points; null when nothing was on them */
  yearRateBp: number | null;
  /** what a loan at the person's rate would have cost on the same amount */
  loanMinor: number | null;
}

/** Cost of debt by month, newest first. `onCardsByDay` is On cards at the end of each kept day. */
export function costOfDebt(input: {
  items: CostItem[];
  onCardsByDay?: Record<string, number>;
  loanRateBp?: number | null;
  months?: number;
}): CostMonth[] {
  const by = new Map<string, CostMonth>();
  const month = (m: string): CostMonth => {
    let x = by.get(m);
    if (!x) {
      x = { month: m, costMinor: 0, byKind: {}, avgOnCardsMinor: null, yearRateBp: null, loanMinor: null };
      by.set(m, x);
    }
    return x;
  };
  for (const i of input.items) {
    if (i.amountMinor === 0) continue;
    const m = month(i.day.slice(0, 7));
    m.costMinor += i.amountMinor;
    m.byKind[i.kind] = (m.byKind[i.kind] ?? 0) + i.amountMinor;
  }
  const days = Object.entries(input.onCardsByDay ?? {});
  for (const m of by.values()) {
    const inMonth = days.filter(([d]) => d.startsWith(m.month)).map(([, v]) => Math.max(0, v));
    if (!inMonth.length) continue;
    m.avgOnCardsMinor = Math.round(inMonth.reduce((s, v) => s + v, 0) / inMonth.length);
    if (m.avgOnCardsMinor > 0) {
      m.yearRateBp = Math.round((m.costMinor * 12 * 10_000) / m.avgOnCardsMinor);
      if (input.loanRateBp) m.loanMinor = Math.round((m.avgOnCardsMinor * input.loanRateBp) / 12 / 10_000);
    }
  }
  return [...by.values()].sort((a, b) => b.month.localeCompare(a.month)).slice(0, input.months ?? 12);
}

export interface DueCard {
  id: string;
  name: string;
  dueDay: number | null;
  /** what the last statement asked for; null = not known (the usage is shown instead) */
  billedMinor: number | null;
  /** used on the card now, for when nothing was billed yet */
  usedMinor: number | null;
  /** paid towards it since the statement */
  paidMinor: number;
  freeMinor: number | null;
  /** usual cost of taking cash from it, in basis points of the amount */
  cashChargeBp: number | null;
  borrowed: string | null;
}

export interface Due {
  id: string;
  name: string;
  /** YYYY-MM-DD */
  dueOn: string;
  billedMinor: number | null;
  paidMinor: number;
  leftMinor: number;
  /** nothing billed is known: the usage stands in */
  guessed: boolean;
}

export interface DuesPlan {
  dues: Due[];
  totalMinor: number;
  /** what my money doesn't cover */
  shortMinor: number;
  /** the cheapest way to cover it from free limits; it only plans */
  plan: { cardId: string; name: string; amountMinor: number; costMinor: number | null }[];
  uncoveredMinor: number;
}

const pad = (n: number) => String(n).padStart(2, '0');
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** The next date (today or after) that falls on a day of the month, clamped to short months. */
export function nextDay(today: string, dayOfMonth: number): string {
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7)) - 1;
  for (let i = 0; i < 2; i++) {
    const d = Math.min(dayOfMonth, daysIn(y, m));
    const s = `${y}-${pad(m + 1)}-${pad(d)}`;
    if (s >= today) return s;
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
  }
  return `${y}-${pad(m + 1)}-${pad(Math.min(dayOfMonth, daysIn(y, m)))}`;
}

const between = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/** Card dues in the next 30 days, and the cheapest cover when my money is short. */
export function duesPlan(input: {
  cards: DueCard[];
  myMoneyMinor: number;
  today: string;
  within?: number;
}): DuesPlan {
  const within = input.within ?? 30;
  const dues: Due[] = [];
  for (const c of input.cards) {
    if (!c.dueDay || c.borrowed) continue;
    const dueOn = nextDay(input.today, c.dueDay);
    if (between(input.today, dueOn) > within) continue;
    const guessed = c.billedMinor === null;
    const billed = c.billedMinor ?? Math.max(0, c.usedMinor ?? 0);
    const left = Math.max(0, billed - c.paidMinor);
    dues.push({
      id: c.id,
      name: c.name,
      dueOn,
      billedMinor: c.billedMinor,
      paidMinor: c.paidMinor,
      leftMinor: left,
      guessed,
    });
  }
  dues.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.name.localeCompare(b.name));
  const total = dues.reduce((s, d) => s + d.leftMinor, 0);
  const short = Math.max(0, total - Math.max(0, input.myMoneyMinor));
  const plan: DuesPlan['plan'] = [];
  let need = short;
  const sources = input.cards
    .filter((c) => !c.borrowed && (c.freeMinor ?? 0) > 0)
    .sort(
      (a, b) =>
        (a.cashChargeBp ?? Number.MAX_SAFE_INTEGER) - (b.cashChargeBp ?? Number.MAX_SAFE_INTEGER) ||
        (b.freeMinor ?? 0) - (a.freeMinor ?? 0) ||
        a.name.localeCompare(b.name),
    );
  for (const c of sources) {
    if (need <= 0) break;
    // the charge comes on top of the amount, so take enough that what's left after it covers the need
    const bp = c.cashChargeBp ?? 0;
    const gross = Math.min(c.freeMinor!, Math.ceil((need * 10_000) / (10_000 - bp)));
    const cost = c.cashChargeBp === null ? null : Math.round((gross * bp) / 10_000);
    const net = gross - (cost ?? 0);
    plan.push({ cardId: c.id, name: c.name, amountMinor: gross, costMinor: cost });
    need -= net;
  }
  return { dues, totalMinor: total, shortMinor: short, plan, uncoveredMinor: Math.max(0, need) };
}
