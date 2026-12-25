import { z } from 'zod';

/** The IPO desk and the IPO Pool (spec 0010). Money in the Pool is in paise (minor units), like Money. */

export const IPO_TYPES = ['mainboard', 'sme'] as const;
export const IPO_STATUSES = ['upcoming', 'open', 'closed', 'listed'] as const;
export const IPO_CATEGORIES = ['retail', 'snii'] as const;
export type IpoCategory = (typeof IPO_CATEGORIES)[number];

export const IPO_EVENTS = [
  'announced',
  'opens',
  'closes',
  'gmp',
  'subscription',
  'allotment',
  'listing',
  /** ask "Will you apply?" and follow up on the close, allotment and listing days (spec 0016 A5) */
  'decide',
] as const;
export type IpoEvent = (typeof IPO_EVENTS)[number];

/** What I decided about an IPO, and how it went (spec 0016 A5). */
export const IPO_DECISIONS = ['applying', 'skipped', 'applied', 'allotted', 'not_allotted'] as const;
export type IpoDecision = (typeof IPO_DECISIONS)[number];
export const IpoDecisionBody = z.object({ decision: z.enum(IPO_DECISIONS).nullable() });

export const IpoSettings = z.object({
  /** only IPOs at least this big (₹ crore); 0 = any */
  minIssueSizeCr: z.number().min(0).max(100_000).default(0),
  types: z.array(z.enum(IPO_TYPES)).min(1).default(['mainboard']),
  /** only IPOs whose GMP is at least this % of the price (null = any, also when GMP is unknown) */
  minGmpPct: z.number().min(-100).max(500).nullable().default(null),
  onlyStarred: z.boolean().default(false),
  events: z.array(z.enum(IPO_EVENTS)).default([...IPO_EVENTS]),
  /** GMP moved by at least this many percentage points since the last ping */
  gmpMovePct: z.number().min(1).max(100).default(5),
  maxPerDay: z.number().int().min(1).max(20).default(6),
  /** the desk shows SME IPOs too (spec 0016 A1); the desk is mainboard-only otherwise */
  showSme: z.boolean().default(false),
  /** "I'll apply" makes a task due on the close day at this time (D-0016-3) */
  applyBy: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .default('14:00'),
});
export type IpoSettings = z.infer<typeof IpoSettings>;

export interface IpoSubscription {
  total: number | null;
  qib: number | null;
  nii: number | null;
  snii: number | null;
  bnii: number | null;
  retail: number | null;
  employee: number | null;
  shareholder: number | null;
  /** applications by category when the exchange reports them */
  applications: { total?: number | null; retail?: number | null; snii?: number | null } | null;
  updatedAt: string | null;
}

/** Odds for one category (spec 0010 §Allotment model). */
export interface IpoOdds {
  category: IpoCategory;
  /** minimum application: lots and amount (₹) */
  minLots: number;
  minAmount: number;
  /** lots (minimum applications) the category can allot */
  lotsOnOffer: number | null;
  /** chance per application, 0–1; null before bidding */
  chance: number | null;
  /** 'exact' (from applications), 'estimate' (from the multiple), 'none' (not yet) */
  basis: 'exact' | 'estimate' | 'none';
}

export interface IpoHoldView {
  id: string;
  amountMinor: number;
  state: 'blocked' | 'released' | 'used';
  at: string;
  accountName: string | null;
  last4: string | null;
  source: 'sms' | 'you' | string;
}

export interface IpoIssueView {
  id: string;
  slug: string;
  name: string;
  type: (typeof IPO_TYPES)[number];
  status: (typeof IPO_STATUSES)[number];
  openDate: string | null;
  closeDate: string | null;
  allotmentDate: string | null;
  refundDate: string | null;
  listingDate: string | null;
  priceMin: number | null;
  priceMax: number | null;
  lotSize: number | null;
  issueSizeCr: number | null;
  gmp: number | null;
  gmpPct: number | null;
  gmpUpdatedAt: string | null;
  estListingPrice: number | null;
  subscription: IpoSubscription | null;
  listingPrice: number | null;
  /** spec 0016: what one lot costs, the logo and the rest of the calendar's facts */
  minInvestment: number | null;
  logo: string | null;
  faceValue: number | null;
  listingOn: string | null;
  saleType: string | null;
  listingGainPct: number | null;
  cmp: number | null;
  kostak: number | null;
  sauda: number | null;
  /** GMP × lot size: what one lot gains at today's GMP */
  gainPerLot: number | null;
  /** the detail endpoint's extras (paid plans add company, financials, lead managers…) */
  details: IpoDetails | null;
  decision: IpoDecision | null;
  taskId: string | null;
  /** spec 0035 §6: the money my bank blocked for my own bid (read from its SMS), released or used */
  hold: IpoHoldView | null;
  source: string;
  sourceUrl: string | null;
  manual: string[];
  starred: boolean;
  odds: IpoOdds[];
  /** with the Pool: what your accounts can expect */
  pool: {
    accounts: number;
    expectedAllotments: number | null;
    chanceAtLeastOne: number | null;
    expectedGain: number | null;
    cardCost: number;
  } | null;
  verdict: string;
  /** spec 0035 §8: each source's GMP, the median and whether they disagree */
  gmpSources: IpoGmpSources | null;
  /** the estimated listing gain, with its range and how close past estimates were */
  estimate: IpoEstimate | null;
  /** is it worth it with my accounts: Apply with all · Ready only · Skip */
  worth: IpoWorth | null;
  rhpUrl: string | null;
  abridgedUrl: string | null;
  /** the detail endpoint only: the research card */
  research?: IpoResearch | null;
}

export interface IpoGmpSource {
  name: string;
  gmp: number;
  at: string | null;
  url: string | null;
}
export interface IpoGmpSources {
  sources: IpoGmpSource[];
  median: number | null;
  /** two sources more than 5 points of the price apart */
  disagree: boolean;
}

/** A line of research and the number of the source it comes from (spec 0035 §8). */
export interface IpoCited {
  text: string;
  src: number;
}
export interface IpoResearch {
  at: string;
  sources: { n: number; label: string; url: string }[];
  about: IpoCited | null;
  financials: { year: string; revenueCr: number | null; profitCr: number | null; src: number }[];
  valuation: IpoCited | null;
  offer: IpoCited | null;
  anchors: IpoCited | null;
  risks: IpoCited[];
}

export interface IpoEstimate {
  /** listing gain, % of the issue price */
  gainPct: number;
  low: number;
  high: number;
  listingPrice: number | null;
  /** fitted on ORVYN's own past IPOs, or the stated prior until there are enough */
  basis: 'fitted' | 'prior';
  n: number;
  /** frozen estimates against listing prices: "last 20: within ±6%" */
  accuracy: { n: number; within: number } | null;
  inputs: { gmpPct: number | null; qib: number | null; retail: number | null; market5d: number | null };
  at: string;
  frozen?: boolean;
}

export const IPO_WORTH = ['all', 'ready', 'skip'] as const;
export type IpoWorthVerdict = (typeof IPO_WORTH)[number];
export interface IpoWorthSide {
  accounts: number;
  expectedAllotments: number;
  /** ₹ */
  gain: number;
  costs: number;
  profit: number;
}
/** What N accounts would bring (₹): me first, then Ready, then Ask first. */
export interface IpoWorthStep {
  n: number;
  allotments: number;
  /** the chance of at least one, 0–1 */
  atLeastOne: number;
  /** after sale charges */
  gain: number;
  cardCost: number;
  shares: number;
  net: number;
}
export interface IpoWorth {
  verdict: IpoWorthVerdict;
  all: IpoWorthSide;
  ready: IpoWorthSide;
  why: string;
  /** the gain it was worked out at, % */
  gainPct: number;
  /** the retail subscription it was worked out at, or null */
  retail: number | null;
  /** one per number of accounts, from 1 */
  steps: IpoWorthStep[];
}

/** Plan the month (spec 0035 §8). Amounts in paise. */
export interface IpoMonth {
  month: string;
  /** the days it covers */
  from: string;
  to: string;
  /** accounts that would apply, me included */
  accounts: number;
  issues: {
    id: string;
    name: string;
    logo: string | null;
    openDate: string;
    closeDate: string | null;
    refundDate: string | null;
    listingDate: string | null;
    /** the estimated listing gain, % */
    gainPct: number | null;
    /** bids are in already */
    applied: boolean;
    verdict: IpoWorthVerdict;
    accounts: number;
    needMinor: number;
    profitMinor: number;
    /** from my round when there is one, else from Worth it */
    from: 'round' | 'worth';
  }[];
  days: { day: string; outMinor: number }[];
  peakMinor: number;
  peakDay: string | null;
  /** the last day at the peak */
  peakTo: string | null;
  /** what people hold of mine now, and my own free money on top of it */
  peopleHoldMinor: number;
  ownMinor: number;
  /** the card to take it from, when it's back, and the IPOs whose refunds bring it back */
  cardName: string | null;
  cardBackBy: string | null;
  cardBackFrom: string[];
  /** worth applying to, and how many of those overlap on the busiest days */
  worthIt: number;
  overlap: { count: number; from: string; to: string } | null;
  /** what people hold of mine, plus my free money in Money */
  haveMinor: number;
  cardCashMinor: number;
  cardCashBy: string | null;
  cardCostMinor: number;
  feePct: number;
  profitMinor: number;
}

export interface IpoDetails {
  creditToDematDate?: string | null;
  employeeDiscount?: string | null;
  about?: string | null;
  strengths?: string[];
  risks?: string[];
  objects?: string[];
  financials?: {
    headers: string[];
    rows: { metric: string; data: (string | number | null)[] }[];
    unit?: string;
  } | null;
  leadManagers?: string[];
  registrar?: { name: string; statusPage?: string | null } | null;
  lotTable?: { label: string; lots: number | null; shares: number | null; amount: number | null }[];
  documents?: { label: string; url: string }[];
  /** what the plan left out */
  locked?: string[];
}

export const ManualFigures = z.object({
  gmp: z.number().min(-10_000).max(100_000).nullable().optional(),
  subscription: z
    .object({
      total: z.number().min(0).nullable().optional(),
      qib: z.number().min(0).nullable().optional(),
      nii: z.number().min(0).nullable().optional(),
      snii: z.number().min(0).nullable().optional(),
      bnii: z.number().min(0).nullable().optional(),
      retail: z.number().min(0).nullable().optional(),
      retailApplications: z.number().int().min(0).nullable().optional(),
    })
    .optional(),
  listingPrice: z.number().min(0).nullable().optional(),
});
export type ManualFigures = z.infer<typeof ManualFigures>;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const NewIssue = z.object({
  name: z.string().trim().min(2).max(120),
  type: z.enum(IPO_TYPES).default('mainboard'),
  openDate: date,
  closeDate: date,
  allotmentDate: date.nullable().default(null),
  listingDate: date.nullable().default(null),
  priceMin: z.number().positive().max(100_000).nullable().default(null),
  priceMax: z.number().positive().max(100_000),
  lotSize: z.number().int().positive().max(100_000),
  issueSizeCr: z.number().positive().max(100_000),
});
export type NewIssue = z.infer<typeof NewIssue>;

// ------------------------------------------------------------------ the Pool

export const SHARE_RULES = ['none', 'fixed', 'percent'] as const;
export const ShareRule = z.object({
  kind: z.enum(SHARE_RULES).default('none'),
  /** fixed: ₹ per allotment; percent: % of the gain */
  value: z.number().min(0).max(1_000_000).default(0),
});
export type ShareRule = z.infer<typeof ShareRule>;

/**
 * How a partner works (spec 0035 §9): Ready (just tell them), Ask first, Quiet (rarely replies: kept at the bottom,
 * never asked automatically), Archived (hidden).
 */
export const PARTNER_WAYS = ['ready', 'ask', 'quiet', 'archived'] as const;
export type PartnerWay = (typeof PARTNER_WAYS)[number];

/** What someone is in IPO (spec 0035 §1): applies for me, gives me money to apply for them, or is only checked. */
export const PARTNER_ROLES = ['partner', 'backer', 'checked'] as const;
export type PartnerRole = (typeof PARTNER_ROLES)[number];

export const PartnerFields = z.object({
  name: z.string().trim().min(1).max(80),
  phone: z.string().trim().max(20).default(''),
  upi: z.string().trim().max(80).default(''),
  relation: z.string().trim().max(40).default(''),
  categories: z.array(z.enum(IPO_CATEGORIES)).min(1).default(['retail']),
  share: ShareRule.default({}),
  /** kept for older apps: false is Archived */
  active: z.boolean().default(true),
  way: z.enum(PARTNER_WAYS).optional(),
  role: z.enum(PARTNER_ROLES).optional(),
  notes: z.string().max(1000).default(''),
});
export type PartnerFields = z.infer<typeof PartnerFields>;

/** People picked from the phone's contacts or a .vcf file (spec 0035 §9). Someone already there (same phone) is skipped. */
export const PartnersImport = z.object({
  people: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(80),
        phone: z.string().trim().max(20).default(''),
        /** this one's own way or role, instead of the one for all */
        way: z.enum(PARTNER_WAYS).optional(),
        role: z.enum(PARTNER_ROLES).optional(),
      }),
    )
    .min(1)
    .max(500),
  way: z.enum(PARTNER_WAYS).default('ask'),
});
export type PartnersImport = z.infer<typeof PartnersImport>;

/** Plan it (spec 0035 §2): the round fills itself from each partner's way of working. */
export const PlanRound = z.object({
  issueId: z.string().uuid(),
  category: z.enum(IPO_CATEGORIES).default('retail'),
  lots: z.number().int().min(1).max(1000).optional(),
});
export type PlanRound = z.infer<typeof PlanRound>;

export const SOURCE_KINDS = ['self', 'family', 'card', 'other'] as const;
export const SourceFields = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(SOURCE_KINDS).default('self'),
  /** what it costs to use this money, % of the amount (card cash ≈ 2–3) */
  feePct: z.number().min(0).max(20).default(0),
  /** money that has to be paid back (borrowed from someone) */
  repay: z.boolean().default(false),
  active: z.boolean().default(true),
});
export type SourceFields = z.infer<typeof SourceFields>;

/**
 * Where one partner is for one IPO (spec 0018): asked → yes → money → applied → mandate → the result. Off the path:
 * declined (can't this time), no_reply (asked, never answered by the close), missed (said yes, didn't apply).
 */
export const APPLICATION_STATUSES = [
  'to_ask',
  'asked',
  'planned',
  'funded',
  'applied',
  'mandate',
  'allotted',
  'not_allotted',
  'sold',
  'settled',
  'declined',
  'no_reply',
  'missed',
  /** applying for themselves this time, not for me (spec 0035 §11): out, never "missed" */
  'on_own',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** The board's columns (spec 0018 A). */
export const POOL_STAGES = ['not_asked', 'asked', 'will_apply', 'applied', 'mandate', 'out'] as const;
export type PoolStage = (typeof POOL_STAGES)[number];
export const STAGE_OF: Record<ApplicationStatus, PoolStage> = {
  to_ask: 'not_asked',
  asked: 'asked',
  planned: 'will_apply',
  funded: 'will_apply',
  applied: 'applied',
  mandate: 'mandate',
  allotted: 'mandate',
  not_allotted: 'mandate',
  sold: 'mandate',
  settled: 'mandate',
  declined: 'out',
  no_reply: 'out',
  missed: 'out',
  on_own: 'out',
};
/** statuses the roster can set by hand (a sale and a settlement need their figures) */
export const ROSTER_STATUSES = [
  'to_ask',
  'asked',
  'planned',
  'funded',
  'applied',
  'mandate',
  'allotted',
  'not_allotted',
  'declined',
  'no_reply',
  'missed',
  'on_own',
] as const;

/** Add people to a round or move them (spec 0018 A): one or many at once. */
export const RosterSet = z.object({
  partnerIds: z.array(z.string().uuid()).min(1).max(100),
  status: z.enum(ROSTER_STATUSES),
  lots: z.number().int().min(1).max(1000).optional(),
  category: z.enum(IPO_CATEGORIES).optional(),
});
export type RosterSet = z.infer<typeof RosterSet>;

/** The WhatsApp messages, one per moment (spec 0018 D). */
export const POOL_MESSAGE_KINDS = ['ask', 'apply', 'mandate', 'allotment', 'settle'] as const;
export type PoolMessageKind = (typeof POOL_MESSAGE_KINDS)[number];
export const POOL_PLACEHOLDERS = [
  'name',
  'ipo',
  'lots',
  'amount',
  'closes',
  'link',
  'upi',
  'gmp',
  'back',
  'missedLast',
] as const;
export const PoolTemplates = z
  .object(
    Object.fromEntries(
      POOL_MESSAGE_KINDS.map((k) => [k, z.string().max(1500).nullable().optional()]),
    ) as Record<PoolMessageKind, z.ZodOptional<z.ZodNullable<z.ZodString>>>,
  )
  .strict();
export type PoolTemplates = Partial<Record<PoolMessageKind, string | null>>;
export const PoolMessageRequest = z.object({
  partnerIds: z.array(z.string().uuid()).min(1).max(100),
  kind: z.enum(POOL_MESSAGE_KINDS),
});
export type PoolMessageRequest = z.infer<typeof PoolMessageRequest>;

export const NewRound = z.object({
  issueId: z.string().uuid(),
  /** may be empty: a round starts with nobody, and people are added as they're asked (spec 0018) */
  partnerIds: z.array(z.string().uuid()).max(100).default([]),
  /** where the people picked now start */
  status: z.enum(['to_ask', 'asked', 'planned']).default('planned'),
  category: z.enum(IPO_CATEGORIES).default('retail'),
  /** lots per application (default: the category's minimum) */
  lots: z.number().int().min(1).max(1000).optional(),
  note: z.string().max(500).default(''),
});
export type NewRound = z.infer<typeof NewRound>;

export const ApplicationUpdate = z.object({
  status: z.enum(APPLICATION_STATUSES).optional(),
  allottedLots: z.number().int().min(0).max(1000).nullable().optional(),
  /** ₹ per share at sale */
  soldPrice: z.number().min(0).max(1_000_000).nullable().optional(),
  /** brokerage and charges at sale, ₹ */
  saleCosts: z.number().min(0).max(1_000_000).optional(),
  /** the partner's share, ₹ (defaults to their rule) */
  share: z.number().min(0).max(10_000_000).nullable().optional(),
});
export type ApplicationUpdate = z.infer<typeof ApplicationUpdate>;

export const LEDGER_KINDS = ['fund', 'return', 'repay', 'cost', 'share', 'adjust'] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];
export const PARTY_KINDS = ['me', 'source', 'partner', 'outside'] as const;

/** Applying for someone else: Neha's money, sent to Sana (spec 0035 §3). Null: it's mine again. */
export const ApplicationForSet = z.object({ forPartnerId: z.string().uuid().nullable() });
export type ApplicationForSet = z.infer<typeof ApplicationForSet>;

/** One movement. `fund`: a source → a partner; `return`: a partner → you (or → a source); `repay`: you → a source;
 * `share`: a partner keeps their profit share; `cost`: money lost to fees; `adjust`: a correction. Amounts in ₹. */
export const LedgerEntryInput = z.object({
  kind: z.enum(LEDGER_KINDS),
  amount: z.number().positive().max(100_000_000),
  sourceId: z.string().uuid().nullable().default(null),
  partnerId: z.string().uuid().nullable().default(null),
  roundId: z.string().uuid().nullable().default(null),
  applicationId: z.string().uuid().nullable().default(null),
  method: z.string().trim().max(30).default('UPI'),
  note: z.string().max(500).default(''),
  at: z.string().datetime({ offset: true }).optional(),
  /** adjust: + adds to the partner's float, − takes away */
  direction: z.enum(['in', 'out']).default('in'),
});
export type LedgerEntryInput = z.infer<typeof LedgerEntryInput>;

/** what a partner can say on their link: yes / can't / applying myself while bidding (spec 0035 §11), then the rest */
export const PARTNER_ACTIONS = [
  'yes',
  'cant',
  'own',
  'applied',
  'mandate',
  'allotted',
  'not_allotted',
  'sold',
] as const;
export const PartnerAction = z.object({
  action: z.enum(PARTNER_ACTIONS),
  lots: z.number().int().min(1).max(1000).optional(),
  price: z.number().min(0).max(1_000_000).optional(),
});
export type PartnerAction = z.infer<typeof PartnerAction>;

// ------------------------------------------------------------------ allotment checks (spec 0035 §5, ADR-0027)

export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

/** Registrars ORVYN asks for allotment results on their own status pages, plus BSE's for any of them. */
export const REGISTRARS = ['kfin', 'mufg', 'bigshare', 'skyline', 'purva', 'maashitla', 'cameo'] as const;
export type Registrar = (typeof REGISTRARS)[number];
export type CheckSource = Registrar | 'bse';
export const REGISTRAR_NAMES: Record<CheckSource, string> = {
  kfin: 'KFin Technologies',
  mufg: 'MUFG Intime',
  bigshare: 'Bigshare',
  skyline: 'Skyline',
  purva: 'Purva',
  maashitla: 'Maashitla',
  cameo: 'Cameo',
  bse: 'BSE',
};
export const REGISTRAR_PAGES: Record<CheckSource, string> = {
  kfin: 'https://ipostatus.kfintech.com/',
  mufg: 'https://in.mpms.mufg.com/Initial_Offer/public-issues.html',
  bigshare: 'https://ipo.bigshareonline.com/IPO_Status.html',
  skyline: 'https://www.skylinerta.com/ipo.php',
  purva: 'https://www.purvashare.com/investor-service/ipo-query',
  maashitla: 'https://maashitla.com/allotment-status/public-issues',
  cameo: 'https://ipostatus1.cameoindia.com/',
  bse: 'https://www.bseindia.com/investors/appli_check.aspx',
};

/** The registrar named in an IPO's details ("Link Intime" is MUFG Intime's old name, "Karvy" KFin's). */
export function registrarOf(name: string | null | undefined): Registrar | null {
  const n = (name ?? '').toLowerCase();
  if (/kfin|karvy/.test(n)) return 'kfin';
  if (/mufg|intime/.test(n)) return 'mufg';
  if (/bigshare/.test(n)) return 'bigshare';
  if (/skyline/.test(n)) return 'skyline';
  if (/purva/.test(n)) return 'purva';
  if (/maashitla/.test(n)) return 'maashitla';
  if (/cameo/.test(n)) return 'cameo';
  return null;
}

/** ABCDE····F: how a PAN is ever shown back. */
export function maskPan(pan: string): string {
  return `${pan.slice(0, 5)}····${pan.slice(-1)}`;
}

const Pan = z
  .string()
  .trim()
  .transform((s) => s.toUpperCase())
  .refine((s) => PAN_RE.test(s), 'That isn’t a PAN (5 letters, 4 digits, 1 letter).');

/** Set or clear a PAN (a partner's, or mine), and "keep PAN in Vault only" (no automatic checks). */
export const PanSet = z.object({
  pan: Pan.nullable().optional(),
  vaultOnly: z.boolean().optional(),
});
export type PanSet = z.infer<typeof PanSet>;

export const ApplicationNoSet = z.object({
  applicationNo: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{4,30}$/, 'Letters and digits only')
    .nullable(),
});
export type ApplicationNoSet = z.infer<typeof ApplicationNoSet>;

/**
 * Where one person's check is: found (the registrar answered), not_found (no application with this PAN there),
 * waiting (before the allotment evening, or the registrar hasn't published), failed (couldn't ask; tried again),
 * needs_you (no way to ask by machine: open the registrar's page), no_id (no PAN or application number), vault_only.
 */
export const CHECK_STATES = [
  'waiting',
  /** the registrar wants its captcha typed: a person reads it */
  'captcha',
  'found',
  'not_found',
  'failed',
  'needs_you',
  'no_id',
  'vault_only',
] as const;
export type CheckState = (typeof CHECK_STATES)[number];

export interface IpoCheckView {
  state: CheckState;
  by: 'pan' | 'application' | null;
  source: CheckSource | null;
  appliedShares: number | null;
  allottedShares: number | null;
  at: string | null;
}

export const CaptchaAnswer = z.object({
  /** null: my own application */
  applicationId: z.string().uuid().nullable(),
  text: z.string().trim().min(1).max(20),
});
export type CaptchaAnswer = z.infer<typeof CaptchaAnswer>;
export const CaptchaAsk = z.object({ applicationId: z.string().uuid().nullable() });
export type CaptchaAsk = z.infer<typeof CaptchaAsk>;

/** A round's checks, on its page. */
export interface IpoRoundChecks {
  registrar: Registrar | null;
  registrarName: string | null;
  statusPage: string | null;
  /** when automatic checks start: the allotment day at 18:00 IST */
  startsAt: string | null;
  lastRunAt: string | null;
  me: { pan: string | null; check: IpoCheckView | null };
}

// ------------------------------------------------------------------ the Book (spec 0035 §10, ADR-0029)

export const BOOK_OUTCOMES = ['waiting', 'allotted', 'not_allotted', 'sold', 'settled'] as const;
export type BookOutcome = (typeof BOOK_OUTCOMES)[number];

export interface BookRow {
  /** a partner's application id, or `me:<issueId>` for my own */
  applicationId: string;
  /** my own application (no partner, no share) */
  mine: boolean;
  roundId: string | null;
  issueId: string;
  ipo: string;
  /** the IPO's open date, else its listing date: what the year filter goes by */
  date: string | null;
  listingDate: string | null;
  logo: string | null;
  /** done for someone else: the profit is theirs */
  forName: string | null;
  /** what's still open about its money: "Settled", "To pay Neha", "Ravi holds it"… */
  money: { text: string; tone: 'good' | 'warn' | 'accent' | 'plain' } | null;
  /** null: me */
  partnerId: string | null;
  person: string;
  lots: number;
  appliedMinor: number;
  allottedLots: number | null;
  soldPrice: number | null;
  price: number | null;
  lotSize: number | null;
  gainMinor: number | null;
  shareMinor: number | null;
  /** this row's even part of the round's fees and card cash */
  costsMinor: number;
  /** brokerage and charges at sale (the gain is after them) */
  saleCostsMinor: number;
  /** the sheet's own note, for a row brought in */
  note: string;
  netMinor: number | null;
  settled: boolean;
  outcome: BookOutcome;
}

export interface BookTotals {
  rows: number;
  /** IPOs in these rows */
  ipos: number;
  /** before sale charges, and the charges */
  grossMinor: number;
  saleCostsMinor: number;
  appliedMinor: number;
  allotted: number;
  /** allotted ÷ rows with a result, 0–100 */
  allottedPct: number;
  gainMinor: number;
  costsMinor: number;
  sharesMinor: number;
  netMinor: number;
}

export interface BookView {
  rows: BookRow[];
  totals: BookTotals;
  years: number[];
  people: { id: string; name: string }[];
  /** my net by person, over the year and outcome picked, most first */
  byPerson: {
    id: string;
    name: string;
    rows: number;
    allotted: number;
    netMinor: number;
    /** kept at the bottom of People: shown grey */
    quiet: boolean;
  }[];
}

export const BookQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  /** a partner's id, or `me` */
  person: z.union([z.string().uuid(), z.literal('me')]).optional(),
  /** `got`: allotted, sold or settled */
  outcome: z.enum([...BOOK_OUTCOMES, 'got']).optional(),
});
export type BookQuery = z.infer<typeof BookQuery>;

/** My own application's figures (spec 0035 §10): how many lots I bid and got, and what I sold at. */
export const MySale = z.object({
  lots: z.number().int().min(1).max(1000).optional(),
  allottedLots: z.number().int().min(0).max(1000).nullable().optional(),
  /** ₹ a share */
  soldPrice: z.number().min(0).max(1_000_000).nullable().optional(),
  /** brokerage and charges at sale, ₹ */
  saleCosts: z.number().min(0).max(1_000_000).optional(),
});
export type MySale = z.infer<typeof MySale>;

/** What a sheet's "person" says when the row is my own application. */
export const ME_WORDS = ['me', 'myself', 'self', 'mine', 'i', 'own', 'my application'] as const;

/** The fields a sheet's columns can be mapped to. */
export const BOOK_FIELDS = [
  'ipo',
  'person',
  'date',
  'lots',
  'applied',
  'allotted',
  'soldAt',
  'price',
  'lotSize',
  'gain',
  'share',
  'settled',
  'shares',
  'note',
] as const;
export type BookField = (typeof BOOK_FIELDS)[number];
export const BOOK_FIELD_WORD: Record<BookField, string> = {
  ipo: 'IPO',
  person: 'Person',
  date: 'Date',
  lots: 'Lots',
  applied: 'Applied (₹)',
  allotted: 'Allotted lots',
  soldAt: 'Sold at (₹)',
  price: 'Price (₹)',
  lotSize: 'Lot size',
  gain: 'Gain (₹)',
  share: 'Their share (₹)',
  settled: 'Settled',
  shares: 'Shares',
  note: 'Note',
};
/** column → field (or null: not used) */
export type BookMapping = Record<string, BookField | null>;

export const BookMappingSet = z.object({
  mapping: z.record(z.string().max(120), z.enum(BOOK_FIELDS).nullable()),
});
export type BookMappingSet = z.infer<typeof BookMappingSet>;

/** What to do with a name in the sheet nobody has: add them, or it's this person. */
export const BookPersonSet = z.object({
  name: z.string().trim().min(1).max(120),
  as: z.union([z.literal('add'), z.string().uuid()]),
});
export type BookPersonSet = z.infer<typeof BookPersonSet>;

export interface BookImportRow {
  n: number;
  ipo: string;
  person: string;
  /** the IPO and person ORVYN found, in its own words */
  ipoFound: string | null;
  ipoOn: string | null;
  personFound: string | null;
  note: string;
  /** waits for me: who this is */
  needs: 'person' | null;
  /** the sheet's gain isn't what the sale price works out to */
  differs: boolean;
  issue: 'found' | 'new';
  partner: 'found' | 'new';
  /** the row is my own application ("Me", "Myself"…) */
  mine: boolean;
  lots: number | null;
  appliedMinor: number | null;
  allottedLots: number | null;
  soldPrice: number | null;
  gainMinor: number | null;
  shareMinor: number | null;
  settled: boolean;
  /** what Confirm would do */
  action: 'add' | 'same' | 'skip' | 'ask';
  why: string | null;
}

export interface BookImportPreview {
  id: string;
  fileName: string;
  columns: string[];
  mapping: BookMapping;
  /** how the columns were mapped: by their names, or with help from the AI */
  mappedBy: 'headers' | 'ai';
  /** how many of a column's values read as the field it is mapped to, 0–100 */
  fits: Record<string, number>;
  sheets: number;
  rows: BookImportRow[];
  counts: {
    add: number;
    same: number;
    skip: number;
    /** waiting for me */
    ask: number;
    newPeople: number;
    newIpos: number;
    /** in the rows ready to come in */
    ipos: number;
    people: number;
    differs: number;
  };
  /** the earliest IPO in it */
  since: string | null;
  partners: { id: string; name: string }[];
  state: 'preview' | 'confirmed' | 'discarded';
}
