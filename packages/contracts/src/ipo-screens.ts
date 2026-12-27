import type { IpoCheckView, IpoIssueView, IpoMonth, PartnerRole, PartnerWay, ShareRule } from './ipo';

/**
 * What each IPO screen shows (spec 0035 §12), worked out once on the server so the web and the phone say the same words
 * and the same numbers. Amounts are in paise.
 */

export type IpoTone = 'good' | 'accent' | 'warn' | 'bad' | 'plain';

/** Where a round stands: the bar and its legend. */
export interface IpoRoundBar {
  id: string;
  people: number;
  applied: number;
  willApply: number;
  asked: number;
  toAsk: number;
  out: number;
  /** still to be asked or told: "Ask the 2 left" */
  left: number;
  /** who needs money sent, the first one */
  send: { partnerId: string; name: string; amountMinor: number; upi: string } | null;
}

export type IpoDeskIssue = IpoIssueView & {
  round: IpoRoundBar | null;
  /** the one line under the figures: a strong start, then why */
  line: { strong: string; text: string } | null;
  /** 1 on the first bidding day */
  day: number | null;
};

export interface IpoAfterRow {
  issueId: string;
  roundId: string | null;
  name: string;
  logo: string | null;
  sub: string;
  chip: { text: string; tone: IpoTone } | null;
  action: 'allotment' | 'sell' | null;
}

/** One thing that needs me, with its buttons; the app runs each by its kind. */
export type IpoNeed = { id: string; title: string; body: string; tone: IpoTone } & (
  | {
      kind: 'sms';
      txId: string;
      personId: string;
      yes: string;
      credit: boolean;
    }
  | {
      kind: 'own';
      applicationId: string;
      roundId: string;
      /** someone else who could apply in their place */
      instead: { partnerId: string; name: string } | null;
    }
  | { kind: 'captcha'; issueId: string; count: number }
  | { kind: 'look'; issueId: string; count: number }
  | { kind: 'no_answer'; partnerId: string; roundId: string; name: string }
  | { kind: 'no_id'; partnerId: string; issueId: string; name: string }
  | { kind: 'quiet'; partnerId: string; name: string }
);

export interface IpoDesk {
  stats: {
    withPeopleMinor: number;
    withPeople: number;
    blockedMinor: number;
    blockedSub: string;
    cardCashMinor: number;
    cardCostMinor: number;
    netMonthMinor: number;
  };
  issues: IpoDeskIssue[];
  after: IpoAfterRow[];
  needs: IpoNeed[];
  month: IpoMonth;
  /** whose money I hold */
  iHold: { name: string; amountMinor: number }[];
  feed: { name: string; ready: boolean; credit: string | null };
}

// ------------------------------------------------------------------ the round, on the IPO's page

export interface IpoRoundRow {
  /** null: me */
  partnerId: string | null;
  applicationId: string | null;
  name: string;
  sub: string;
  status: string;
  chip: { text: string; tone: IpoTone };
  forName: string | null;
  sendMinor: number;
  upi: string;
  phone: string;
}
export interface IpoRoundCard {
  bar: IpoRoundBar;
  rows: IpoRoundRow[];
  notIn: { partnerId: string; name: string; why: string }[];
}

// ------------------------------------------------------------------ allotment day

export interface IpoAllotRow {
  partnerId: string | null;
  applicationId: string | null;
  name: string;
  forName: string | null;
  /** "PAN ABCDE····F", "Application 6100·····238", or null */
  checkedWith: string | null;
  result: { text: string; tone: IpoTone; icon: 'check' | 'scan' | null };
  state: IpoCheckView['state'] | 'set';
  money: string | null;
  /** what the row offers instead of a money line */
  action: 'captcha' | 'look' | 'ask' | 'pan' | null;
}
export interface IpoAllot {
  issueId: string;
  roundId: string | null;
  name: string;
  registrarName: string | null;
  registrarShort: string;
  statusPage: string | null;
  allotmentDate: string | null;
  startsAt: string | null;
  checkedAt: string[];
  canCheck: boolean;
  allotted: number;
  of: number;
  allottedNames: string[];
  lots: number;
  lotsMinor: number;
  unblockedMinor: number;
  keep: number;
  listingDate: string | null;
  listingPrice: number | null;
  gmp: number | null;
  gainPct: number | null;
  rows: IpoAllotRow[];
  /** the ones only I can do, in order */
  needs: { partnerId: string | null; applicationId: string | null; name: string; kind: 'captcha' | 'look' }[];
  money: {
    kind: 'shares' | 'keep' | 'own';
    title: string;
    sub: string;
    amountMinor: number;
    note: string | null;
  }[];
  tell: string[];
  askBack: { partnerId: string; name: string; amountMinor: number }[];
}

/** A registrar's own captcha, shown to me to read. */
export interface IpoCaptcha {
  /** data: URL of the picture */
  image: string;
  expiresAt: string;
}

// ------------------------------------------------------------------ people

export interface IpoPersonRow {
  id: string;
  personId: string | null;
  name: string;
  role: PartnerRole;
  way: PartnerWay;
  sub: string;
  phone: string;
  upi: string;
  balanceMinor: number;
  suggestQuiet: boolean;
}

export interface IpoPersonPage {
  row: IpoPersonRow;
  relation: string;
  share: ShareRule;
  pan: string | null;
  panVaultOnly: boolean;
  holdsAs: string | null;
  /** the usual amount, or what the next round needs */
  sendMinor: number;
  sendRound: { id: string; name: string } | null;
  stats: {
    asked: number;
    answered: number;
    applied: number;
    missed: number;
    allotted: number;
    netMinor: number;
  };
  money: { id: string; on: string; title: string; sub: string; amountMinor: number }[];
  ipos: {
    applicationId: string;
    roundId: string;
    issueId: string;
    ipo: string;
    result: string;
    gainMinor: number | null;
    shareMinor: number | null;
    state: string;
  }[];
}

// ------------------------------------------------------------------ money with people

export interface IpoSettle {
  theyHoldMinor: number;
  theyHold: number;
  unsure: number;
  iHoldMinor: number;
  iHold: string[];
  backMinor: number;
  asks: {
    txId: string;
    title: string;
    sub: string;
    credit: boolean;
    payee: string;
    personId: string;
    personName: string;
    yes: string;
  }[];
  filed: { txId: string; title: string; sub: string; credit: boolean; said: string }[];
  chains: {
    fromPersonId: string;
    from: string;
    toPersonId: string;
    to: string;
    amountMinor: number;
  }[];
  everyone: {
    partnerId: string | null;
    personId: string;
    name: string;
    sub: string;
    balanceMinor: number;
  }[];
  record: {
    people: {
      partnerId: string;
      name: string;
      amounts: number[];
      round: { id: string; name: string } | null;
    }[];
    /** where the money came from; the first is me */
    payers: { sourceId: string; name: string }[];
  };
}
