/**
 * Where my money stands (spec 0034 §1, §3, §4, §6): In hand = My money + Stable debt − On cards.
 *
 * - A **balance point** says "this account (or limit pool) held this much at this time". Balance now = the newest
 *   point + payments after it. Two points at about the same time that disagree: statement, then person, then SMS,
 *   then mail.
 * - A card's usage is what's on it. A free-limit point gives usage = limit − free. A **limit pool** shares one limit
 *   between cards; its free limit belongs to the pool, usage to each card. Usage the cards can't explain is kept on
 *   the pool ("not placed on a card yet").
 * - A borrowed card counts only my part, which only the person tells (bank messages give the owner's whole card).
 * - Between two points, the payments should explain the difference; what they don't is **not explained**. ORVYN
 *   never invents a payment to make a sum work.
 * - Stable debt is a list of named parts, each change a new row from a date. Expected money never counts in In hand.
 * - Cash taken from a card (§5): until it reaches the bank it is **on the way** and counts as my money, so the charge
 *   moves In hand by its cost only.
 *
 * Pure; the phone runs a Dart copy held to `fixtures/standing.json`.
 */

/** 'sheet': a row of the person's old spreadsheet, brought in once (spec 0034 §8) */
export const POINT_SOURCES = ['statement', 'person', 'sheet', 'sms', 'mail'] as const;
export type PointSource = (typeof POINT_SOURCES)[number];

export interface BalancePoint {
  id?: string;
  /** an account, or (for a shared limit's free figure) a pool */
  accountId: string | null;
  poolId: string | null;
  at: string;
  /** 'balance': money in it (a bank) or used on it (a card, a pool); 'free': limit still free */
  kind: 'balance' | 'free';
  amountMinor: number;
  source: PointSource | string;
}

export interface StandingAccountIn {
  id: string;
  name: string;
  kind: string;
  institution?: string | null;
  last4?: string | null;
  poolId?: string | null;
  /** a borrowed card: whose it is; null = mine */
  holder?: string | null;
  creditLimitMinor?: number | null;
  /** the old single balance (spec 0014): read as a point the person gave */
  balanceMinor?: number | null;
  balanceAt?: string | null;
  archived?: boolean;
}

export interface PoolIn {
  id: string;
  name: string;
  limitMinor: number;
}

export interface StandingTx {
  id?: string;
  amountMinor: number;
  direction: 'debit' | 'credit' | string;
  occurredAt: string;
  accountId: string | null;
  toAccountId?: string | null;
}

export interface StablePartIn {
  /** one part across its changes */
  key: string;
  name: string;
  amountMinor: number;
  /** YYYY-MM-DD the amount holds from */
  from: string;
}

export interface ExpectedIn {
  id: string;
  name: string;
  amountMinor: number;
  by?: string | null;
  doneAt?: string | null;
}

/** Cash taken from a card (spec 0034 §5): the card charges, what should arrive, and what did. */
export interface CashGroupIn {
  id: string;
  chargeIds: string[];
  arrivalIds: string[];
  /** when the card was charged */
  chargedAt: string;
  /** what should arrive in the bank */
  expectedMinor: number;
  state: 'on_the_way' | 'arrived' | 'cancelled' | string;
}

/** What a cash group should end up as in the bank: what arrived once it's over, what's expected before. */
export function cashTarget(g: CashGroupIn, txs: StandingTx[]): number {
  if (g.state === 'cancelled') return 0;
  if (g.state !== 'arrived') return g.expectedMinor;
  return txs.filter((t) => t.id && g.arrivalIds.includes(t.id)).reduce((s, t) => s + t.amountMinor, 0);
}

/** What a cash group charged the cards. */
export function cashCharged(g: CashGroupIn, txs: StandingTx[]): number {
  return txs
    .filter((t) => t.id && g.chargeIds.includes(t.id))
    .reduce((s, t) => s + (t.direction === 'credit' ? -t.amountMinor : t.amountMinor), 0);
}

/** Money on its way to a bank at a moment: each group's target less what had arrived by then. */
export function onTheWayAt(groups: CashGroupIn[], txs: StandingTx[], asOf: string) {
  const at = Date.parse(asOf);
  const out: { id: string; amountMinor: number; since: string }[] = [];
  for (const g of groups) {
    if (g.state === 'cancelled' || Date.parse(g.chargedAt) > at) continue;
    const arrived = txs
      .filter((t) => t.id && g.arrivalIds.includes(t.id) && Date.parse(t.occurredAt) <= at)
      .reduce((s, t) => s + t.amountMinor, 0);
    const left = cashTarget(g, txs) - arrived;
    if (left > 0) out.push({ id: g.id, amountMinor: left, since: g.chargedAt });
  }
  return out;
}

export interface Known {
  source: string;
  at: string;
}

export interface AccountStanding {
  id: string;
  name: string;
  kind: string;
  /** 'mine': money I have; 'card': used on a card; 'loan': owed on a loan (not part of In hand) */
  side: 'mine' | 'card' | 'loan';
  /** money in it, or used on it; null = never known */
  nowMinor: number | null;
  /** payments since the point it's known from */
  movedMinor: number;
  known: Known | null;
  /** no point for more than 3 days: "check it" */
  stale: boolean;
  limitMinor: number | null;
  /** a card on its own limit: limit − used */
  freeMinor: number | null;
  poolId: string | null;
  borrowed: string | null;
}

export interface PoolStanding {
  id: string;
  name: string;
  limitMinor: number;
  usedMinor: number | null;
  freeMinor: number | null;
  /** used on the pool that no card explains yet */
  unplacedMinor: number;
  known: Known | null;
  stale: boolean;
  cards: string[];
}

export interface NotExplained {
  /** the account or pool */
  id: string;
  at: string;
  /** + more than the payments explain, − less */
  amountMinor: number;
}

export interface Standing {
  myMoneyMinor: number;
  onCardsMinor: number;
  stableDebtMinor: number;
  inHandMinor: number;
  short: boolean;
  expectedMinor: number;
  afterExpectedMinor: number;
  allClearedMinor: number;
  /** what people hold of mine (sure ones, counted in In hand), not sure ones, and what I hold of others' */
  withPeopleMinor: number;
  withPeopleMaybeMinor: number;
  holdForOthersMinor: number;
  /** cash from a card not yet in the bank; part of My money */
  onTheWayMinor: number;
  onTheWay: { id: string; amountMinor: number; since: string }[];
  loansMinor: number;
  accounts: AccountStanding[];
  pools: PoolStanding[];
  stable: { key: string; name: string; amountMinor: number }[];
  expected: ExpectedIn[];
  notExplained: NotExplained[];
  /** accounts and pools never given a figure */
  unknown: string[];
  /** anything known at all */
  anyKnown: boolean;
}

export const STALE_DAYS = 3;
const SAME_MOMENT_MS = 60 * 60 * 1000;
const RANK: Record<string, number> = { statement: 0, person: 1, sheet: 1, sms: 2, mail: 3 };
const rank = (s: string) => RANK[s] ?? 4;

/** The point a figure is known from: the newest, and among points at about that moment the surest source. */
export function anchorOf(points: BalancePoint[], asOf?: string): BalancePoint | null {
  const until = asOf ? Date.parse(asOf) : Infinity;
  const ok = points.filter((p) => Date.parse(p.at) <= until);
  if (!ok.length) return null;
  const newest = Math.max(...ok.map((p) => Date.parse(p.at)));
  return ok
    .filter((p) => Date.parse(p.at) >= newest - SAME_MOMENT_MS)
    .sort((a, b) => rank(a.source) - rank(b.source) || Date.parse(b.at) - Date.parse(a.at))[0]!;
}

/** What payments did to an account between two times (exclusive, inclusive): + money in, − money out. */
export function movedOn(id: string, txs: StandingTx[], afterMs: number, untilMs = Infinity): number {
  let moved = 0;
  for (const t of txs) {
    const at = Date.parse(t.occurredAt);
    if (at <= afterMs || at > untilMs) continue;
    if (t.accountId === id) moved += t.direction === 'credit' ? t.amountMinor : -t.amountMinor;
    if (t.toAccountId === id && t.direction !== 'credit') moved += t.amountMinor;
  }
  return moved;
}

const isCard = (a: StandingAccountIn) => a.kind === 'card';
const sideOf = (a: StandingAccountIn): AccountStanding['side'] =>
  a.kind === 'card' ? 'card' : a.kind === 'loan' ? 'loan' : 'mine';

/** The points that tell an account's figure, the old single balance included as the person's. */
function pointsOf(a: StandingAccountIn, points: BalancePoint[]): BalancePoint[] {
  const own = points.filter((p) => p.accountId === a.id && !p.poolId);
  // a borrowed card: bank messages give the owner's whole card; only the person knows their part
  const usable = a.holder ? own.filter((p) => p.source === 'person') : own;
  if (a.balanceMinor !== null && a.balanceMinor !== undefined)
    usable.push({
      accountId: a.id,
      poolId: null,
      at: a.balanceAt ?? '1970-01-01T00:00:00.000Z',
      kind: 'balance',
      amountMinor: a.balanceMinor,
      source: 'person',
    });
  return usable;
}

/** A point as "money in it" (bank) or "used on it" (card, pool). Null when a free figure has no limit to read it by. */
function valueOf(p: BalancePoint, limitMinor: number | null | undefined): number | null {
  if (p.kind === 'balance') return p.amountMinor;
  return limitMinor === null || limitMinor === undefined ? null : limitMinor - p.amountMinor;
}

function figure(
  points: BalancePoint[],
  limitMinor: number | null | undefined,
  move: (afterMs: number, untilMs?: number) => number,
  owed: boolean,
  asOf: string,
  explain: (at: string, amountMinor: number) => void,
) {
  const sorted = points
    .filter((p) => valueOf(p, limitMinor) !== null && Date.parse(p.at) <= Date.parse(asOf))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  // not explained: each point against the one before it and the payments between them
  let prev: BalancePoint | null = null;
  for (const p of sorted) {
    // two rows of the old spreadsheet: the payments between them were never captured, so nothing to explain
    const fromSheet = prev?.source === 'sheet' && p.source === 'sheet';
    if (prev && !fromSheet && Date.parse(p.at) - Date.parse(prev.at) > SAME_MOMENT_MS) {
      const moved = move(Date.parse(prev.at), Date.parse(p.at));
      const expected = valueOf(prev, limitMinor)! + (owed ? -moved : moved);
      const diff = valueOf(p, limitMinor)! - expected;
      if (diff) explain(p.at, owed ? -diff : diff);
    }
    if (!prev || Date.parse(p.at) - Date.parse(prev.at) > SAME_MOMENT_MS || anchorOf([prev, p]) === p)
      prev = p;
  }
  const anchor = anchorOf(sorted, asOf);
  if (!anchor) return { nowMinor: null, movedMinor: 0, known: null, stale: true };
  const moved = move(Date.parse(anchor.at), Date.parse(asOf));
  const base = valueOf(anchor, limitMinor)!;
  return {
    nowMinor: owed ? base - moved : base + moved,
    movedMinor: moved,
    known: { source: anchor.source, at: anchor.at },
    stale: Date.parse(asOf) - Date.parse(anchor.at) > STALE_DAYS * 86_400_000,
  };
}

/** Each stable part's amount on a day (YYYY-MM-DD): its newest change on or before it. Parts at 0 are gone. */
export function stableOn(parts: StablePartIn[], day: string) {
  const by = new Map<string, StablePartIn>();
  for (const p of parts) {
    if (p.from > day) continue;
    const had = by.get(p.key);
    if (!had || p.from >= had.from) by.set(p.key, p);
  }
  return [...by.values()]
    .filter((p) => p.amountMinor > 0)
    .map((p) => ({ key: p.key, name: p.name, amountMinor: p.amountMinor }))
    .sort((a, b) => b.amountMinor - a.amountMinor || a.name.localeCompare(b.name));
}

/** A person and their balance (the sum of their entries); not sure = waits under "after what's coming". */
export interface PersonIn {
  balanceMinor: number;
  sure: boolean;
  archived?: boolean;
}

export interface StandingInput {
  accounts: StandingAccountIn[];
  pools?: PoolIn[];
  points?: BalancePoint[];
  txs: StandingTx[];
  stable?: StablePartIn[];
  expected?: ExpectedIn[];
  /** cash taken from cards (spec 0034 §5) */
  cash?: CashGroupIn[];
  /** money with people (spec 0035 §3): each person's balance, + they hold mine, − I hold theirs */
  people?: PersonIn[];
  /** the moment it's worked out for (ISO) */
  asOf: string;
  /** the person's own day at that moment (YYYY-MM-DD), for stable debt; the UTC day when not given */
  day?: string;
}

export function standing(input: StandingInput): Standing {
  const { txs, asOf } = input;
  const points = input.points ?? [];
  const pools = input.pools ?? [];
  const live = input.accounts.filter((a) => !a.archived);
  const notExplained: NotExplained[] = [];
  const accounts: AccountStanding[] = live.map((a) => {
    const owed = sideOf(a) !== 'mine';
    const inPool = isCard(a) && a.poolId ? pools.find((p) => p.id === a.poolId) : undefined;
    const limit = isCard(a) ? (inPool ? null : (a.creditLimitMinor ?? null)) : null;
    const f = figure(
      pointsOf(a, points),
      limit,
      (after, until) => movedOn(a.id, txs, after, until),
      owed,
      asOf,
      (at, amountMinor) => notExplained.push({ id: a.id, at, amountMinor }),
    );
    return {
      id: a.id,
      name: a.name,
      kind: a.kind,
      side: sideOf(a),
      ...f,
      limitMinor: inPool ? inPool.limitMinor : (limit ?? null),
      freeMinor: limit !== null && f.nowMinor !== null ? limit - f.nowMinor : null,
      poolId: inPool ? inPool.id : null,
      borrowed: a.holder ?? null,
    };
  });

  const poolsOut: PoolStanding[] = pools.map((pool) => {
    const cards = live.filter((a) => isCard(a) && a.poolId === pool.id && !a.holder).map((a) => a.id);
    const f = figure(
      points.filter((p) => p.poolId === pool.id),
      pool.limitMinor,
      (after, until) => cards.reduce((s, id) => s + movedOn(id, txs, after, until), 0),
      true,
      asOf,
      (at, amountMinor) => notExplained.push({ id: pool.id, at, amountMinor }),
    );
    const placed = accounts
      .filter((a) => cards.includes(a.id))
      .reduce((s, a) => s + Math.max(0, a.nowMinor ?? 0), 0);
    return {
      id: pool.id,
      name: pool.name,
      limitMinor: pool.limitMinor,
      usedMinor: f.nowMinor,
      freeMinor: f.nowMinor === null ? null : pool.limitMinor - f.nowMinor,
      unplacedMinor: f.nowMinor === null ? 0 : Math.max(0, f.nowMinor - placed),
      known: f.known,
      stale: f.stale,
      cards,
    };
  });
  // a pool's cards with no figure of their own: the pool's free limit still tells the total
  for (const pool of poolsOut)
    for (const a of accounts) if (pool.cards.includes(a.id)) a.freeMinor = pool.freeMinor;

  let mine = 0;
  let onCards = 0;
  let loans = 0;
  for (const a of accounts) {
    if (a.nowMinor === null) continue;
    if (a.side === 'mine') mine += a.nowMinor;
    else if (a.side === 'loan') loans += a.nowMinor;
    else if (!a.poolId) onCards += a.nowMinor;
  }
  for (const pool of poolsOut) {
    const cardsUsed = accounts
      .filter((a) => pool.cards.includes(a.id))
      .reduce((s, a) => s + (a.nowMinor ?? 0), 0);
    onCards += pool.usedMinor === null ? cardsUsed : Math.max(pool.usedMinor, cardsUsed);
  }
  // borrowed cards sit outside the pools: only my part, already counted above when not pooled
  const onTheWay = onTheWayAt(input.cash ?? [], txs, asOf);
  const onTheWayMinor = onTheWay.reduce((s, w) => s + w.amountMinor, 0);
  mine += onTheWayMinor;
  const day = input.day ?? asOf.slice(0, 10);
  const stable = stableOn(input.stable ?? [], day);
  const stableDebt = stable.reduce((s, p) => s + p.amountMinor, 0);
  const expected = (input.expected ?? []).filter((e) => !e.doneAt);
  const expectedMinor = expected.reduce((s, e) => s + e.amountMinor, 0);
  let withPeople = 0;
  let withPeopleMaybe = 0;
  let holdForOthers = 0;
  for (const p of input.people ?? []) {
    if (p.archived && p.balanceMinor === 0) continue;
    if (p.balanceMinor < 0) holdForOthers -= p.balanceMinor;
    else if (p.sure) withPeople += p.balanceMinor;
    else withPeopleMaybe += p.balanceMinor;
  }
  const inHand = mine + withPeople + stableDebt - onCards - holdForOthers;
  return {
    myMoneyMinor: mine,
    onCardsMinor: onCards,
    stableDebtMinor: stableDebt,
    inHandMinor: inHand,
    short: inHand < 0,
    expectedMinor,
    afterExpectedMinor: inHand + expectedMinor + withPeopleMaybe,
    withPeopleMinor: withPeople,
    withPeopleMaybeMinor: withPeopleMaybe,
    holdForOthersMinor: holdForOthers,
    allClearedMinor: mine - onCards,
    onTheWayMinor,
    onTheWay,
    loansMinor: loans,
    accounts,
    pools: poolsOut,
    stable,
    expected,
    notExplained: notExplained.sort((a, b) => b.at.localeCompare(a.at)),
    unknown: [
      ...accounts.filter((a) => a.nowMinor === null && !a.poolId).map((a) => a.name),
      ...poolsOut
        .filter(
          (p) =>
            p.usedMinor === null &&
            !p.cards.some((id) => accounts.find((a) => a.id === id)?.nowMinor !== null),
        )
        .map((p) => p.name),
    ],
    anyKnown:
      onTheWayMinor > 0 ||
      accounts.some((a) => a.nowMinor !== null) ||
      poolsOut.some((p) => p.usedMinor !== null) ||
      stable.length > 0,
  };
}

const AMOUNT = String.raw`(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)`;
/** what may sit between the word and the figure: 'in A/c XX4417', 'on your card', 'is', 'of', 'as on 20-12-26' */
const BETWEEN = String.raw`(?:\s+(?:in|of|for|on)\s+(?:your\s+)?(?:a\/?c\.?|account|card)(?:\s*no\.?)?(?:\s*[x*]*\d{3,6})?)?[\s:.\-]*(?:is\s*|of\s*)?(?:now\s*)?`;
const FREE = new RegExp(
  String.raw`\b(?:avl\.?|avail(?:able)?)\.?\s*(?:cr(?:edit)?\.?\s*)?(?:lmt|limit)\b${BETWEEN}${AMOUNT}`,
  'i',
);
const BAL = new RegExp(
  String.raw`\b(?:(?:avl|avail(?:able)?|clr|clear|closing)\.?\s*)?bal(?:ance)?\b\.?${BETWEEN}${AMOUNT}`,
  'i',
);

/**
 * The figure a bank message prints after a payment, or on its own: an account's balance, or a card's free limit.
 * Only the figure is read; the message stays on the phone (ADR-0012).
 */
export function readBalance(text: string): { kind: 'balance' | 'free'; amountMinor: number } | null {
  const toMinor = (v: string) => Math.round(Number(v.replace(/,/g, '')) * 100);
  const free = FREE.exec(text);
  if (free) return { kind: 'free', amountMinor: toMinor(free[1]!) };
  const bal = BAL.exec(text);
  if (!bal) return null;
  const overdrawn = /^\s*dr\b/i.test(text.slice(bal.index + bal[0].length));
  return { kind: 'balance', amountMinor: toMinor(bal[1]!) * (overdrawn ? -1 : 1) };
}
