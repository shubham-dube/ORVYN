import { z } from 'zod';
import { PROJECT_COLOURS } from './today';

/** Money (spec 0003). Amounts are integers in minor units (paise); each transaction keeps its own currency. */
const isoDateTime = z.string().datetime({ offset: true });
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const currency = z.string().regex(/^[A-Z]{3}$/);

export const MONEY_ACCOUNT = 'money.account';
export const MONEY_CATEGORY = 'money.category';
export const MONEY_TRANSACTION = 'money.transaction';
export const MONEY_BUDGET = 'money.budget';
export const MONEY_RECURRING = 'money.recurring';
export const MONEY_IOU = 'money.iou';
export const MONEY_BILL = 'money.bill';
/** spec 0034 step 2 */
export const MONEY_POOL = 'money.pool';
export const MONEY_POINT = 'money.point';
export const MONEY_STABLE = 'money.stable';
export const MONEY_EXPECTED = 'money.expected';
/** spec 0034 step 3: one row a day, written by the server only */
export const MONEY_DAY = 'money.day';
/** spec 0034 step 4: a statement brought in (never its contents), written by the server only */
export const MONEY_IMPORT = 'money.import';
/** spec 0034 step 5: cash taken from a card (charge, arrival, cost), written by the server only */
export const MONEY_GROUP = 'money.group';
/** spec 0035 §3: people money is with, and every movement with them (ADR-0026) */
export const MONEY_PERSON = 'money.person';
export const MONEY_PERSON_ENTRY = 'money.person_entry';
/** spec 0035 §6: money blocked in a bank account (an IPO bid), read from the bank's SMS on the phone */
export const MONEY_HOLD = 'money.hold';

/** One line typed somewhere small ("spent 240 lunch"). Nothing is saved by reading it. */
export const SpendRequest = z
  .object({ text: z.string().min(1).max(500), at: z.string().datetime({ offset: true }).optional() })
  .strict();
export type SpendRequest = z.infer<typeof SpendRequest>;

/** Something a message can name an account by (spec 0034 §2): last digits, a UPI app, a name on statements. */
export const AccountIdentity = z.object({
  t: z.enum(['digits', 'app', 'name']),
  v: z.string().trim().min(1).max(80),
  /** typed by the person, learned by ORVYN, or from an answer to "Which account?" */
  by: z.enum(['you', 'learned', 'answer']).default('you'),
});
export type AccountIdentity = z.infer<typeof AccountIdentity>;

/** What a captured message said about its account, kept while no account is chosen (spec 0034 §2). */
export const AccountHint = z.object({
  institution: z.string().max(40).nullable().default(null),
  last4: z
    .string()
    .regex(/^\d{3,6}$/)
    .nullable()
    .default(null),
  /** 'card' only for a credit card; for 'upi' the app's name is in institution */
  kind: z.enum(['bank', 'card', 'upi']).nullable().default(null),
});
export type AccountHint = z.infer<typeof AccountHint>;

export const AccountFields = z.object({
  name: z.string().trim().min(1).max(80),
  /** card and loan accounts hold what you owe; the others hold what you have */
  kind: z.enum(['bank', 'card', 'upi', 'wallet', 'cash', 'loan']).default('bank'),
  /** last digits as the bank prints them (XX1234 → "1234") — never a full number */
  last4: z
    .string()
    .regex(/^\d{3,6}$/)
    .nullable()
    .default(null),
  institution: z.string().max(40).nullable().default(null),
  currency: currency.default('INR'),
  archived: z.boolean().default(false),
  /**
   * The balance as you last checked it (spec 0014): money in it for bank/cash/wallet/UPI, what you owe on it for a
   * card or a loan. Payments on the account after `balanceAt` move it from there. Null = not told yet.
   */
  balanceMinor: z.number().int().min(-1_000_000_000_00).max(1_000_000_000_00).nullable().default(null),
  balanceAt: isoDateTime.nullable().default(null),
  /** a card's credit limit, for what's still available */
  creditLimitMinor: z.number().int().min(0).max(1_000_000_000_00).nullable().default(null),
  /** every other way messages name it: more digits (a debit card, a 3-digit form), a UPI app (spec 0034 §2) */
  identities: z.array(AccountIdentity).max(40).default([]),
  /** a card that shares one limit with other cards of its bank (spec 0034 §4) */
  poolId: z.string().uuid().nullable().default(null),
  /** a borrowed card: whose it is. Only my part counts; null = mine */
  holder: z.string().trim().max(60).nullable().default(null),
  network: z.enum(['visa', 'mastercard', 'rupay', 'amex', 'diners']).nullable().default(null),
  /** day of the month the statement is made, and the day to pay by */
  statementDay: z.number().int().min(1).max(31).nullable().default(null),
  dueDay: z.number().int().min(1).max(31).nullable().default(null),
  /** a card's usual cost of taking cash from it, in basis points (250 = 2.5 %) (spec 0034 §4) */
  cashChargeBp: z.number().int().min(0).max(2000).nullable().default(null),
  /** a card's yearly fee, and what spending a year waives it */
  yearlyFeeMinor: z.number().int().min(0).max(10_000_000).nullable().default(null),
  feeWaiverMinor: z.number().int().min(0).max(1_000_000_000_00).nullable().default(null),
  /** the Vault item (type card) holding its number, expiry, CVV, PIN and photos; Money never sees them (§4) */
  vaultItemId: z.string().uuid().nullable().default(null),
  /** a reminder before its pay-by day (D-0034-5): one switch per card, off at first */
  remindDue: z.boolean().default(false),
  /** payees the person said "always for this payee" to: cash from this card is grouped without asking (§5) */
  cashPayees: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
});
export type AccountFields = z.infer<typeof AccountFields>;
export type Account = AccountFields & { id: string };

export const CategoryFields = z.object({
  name: z.string().trim().min(1).max(40),
  kind: z.enum(['expense', 'income', 'transfer']).default('expense'),
  /** a lucide icon name */
  icon: z.string().max(40).default('circle'),
  colour: z.enum(PROJECT_COLOURS).default('sky'),
  order: z.number().int().min(0).max(1000).default(0),
  archived: z.boolean().default(false),
  /** set on the starting categories, so readers can file "food" even after the person renames it */
  slug: z.string().max(40).nullable().default(null),
});
export type CategoryFields = z.infer<typeof CategoryFields>;
export type Category = CategoryFields & { id: string };

export const TX_SOURCES = [
  'sms',
  'notification',
  'manual',
  'drop',
  'receipt',
  'statement',
  'voice',
  'recurring',
  /** a bank or payment app's alert mail, read on the server (spec 0027 §A, ADR-0021) */
  'email',
] as const;
export type TxSource = (typeof TX_SOURCES)[number];

export const TransactionFields = z.object({
  amountMinor: z.number().int().positive().max(1_000_000_000_00),
  currency: currency.default('INR'),
  direction: z.enum(['debit', 'credit']).default('debit'),
  occurredAt: isoDateTime,
  /** cleaned name ("Swiggy") and what the message said ("UPI-RAZ*SWIGGY") */
  merchant: z.string().trim().max(120).default(''),
  rawMerchant: z.string().max(160).default(''),
  categoryId: z.string().uuid().nullable().default(null),
  accountId: z.string().uuid().nullable().default(null),
  note: z.string().max(2000).default(''),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  source: z.enum(TX_SOURCES).default('manual'),
  /** the same payment seen twice (bank SMS + UPI app, re-import) has the same key; unique per person */
  dedupeKey: z.string().max(120).nullable().default(null),
  /** UPI / RRN / reference number when the message has one */
  refNo: z.string().max(40).nullable().default(null),
  /** money moved between the person's own accounts: not spending */
  transfer: z.boolean().default(false),
  /** false = captured automatically and not looked at yet (the "new" strip, D20) */
  reviewed: z.boolean().default(true),
  receiptFileId: z.string().uuid().nullable().default(null),
  dropItemId: z.string().uuid().nullable().default(null),
  /** what it was, in your words ("Dinner with Riya") — shown first; the merchant is who was paid (spec 0014) */
  title: z.string().trim().max(120).default(''),
  /**
   * Counted as spending or income. False for money that only moves: lending, being paid back, paying for someone,
   * a credit you haven't confirmed yet (captured credits wait for a yes). Balances still move.
   */
  counted: z.boolean().default(true),
  /** a transfer between your own accounts: where it went (paying a card's bill from the bank) */
  toAccountId: z.string().uuid().nullable().default(null),
  /** the debt this payment lends, borrows or settles */
  iouId: z.string().uuid().nullable().default(null),
  /**
   * Every kind of source this one payment was seen in (spec 0027 §B): `['sms', 'email']` = the bank SMS and the alert
   * mail, counted once. Empty on rows written before 0027 (read it as `[source]`).
   */
  seenIn: z.array(z.string().min(1).max(20)).max(12).default([]),
  /** a refund: the debit it gives money back for (its category's total goes down by this amount) */
  refundOf: z.string().uuid().nullable().default(null),
  /** no account chosen yet: what the message said, so "Which account?" asks once (spec 0034 §2) */
  accountHint: AccountHint.nullable().default(null),
  /** the statement row it is (spec 0034 §7): date, amount, direction and running balance */
  fingerprint: z.string().max(200).nullable().default(null),
  /** the statement import that brought it in or joined it */
  importId: z.string().uuid().nullable().default(null),
  /** cash from a card: the group this charge or arrival belongs to (spec 0034 §5) */
  groupId: z.string().uuid().nullable().default(null),
});
export type TransactionFields = z.infer<typeof TransactionFields>;
export type Transaction = TransactionFields & { id: string };

export const BudgetFields = z.object({
  /** null = everything */
  categoryId: z.string().uuid().nullable().default(null),
  amountMinor: z.number().int().positive().max(1_000_000_000_00),
  /** applies from this month on */
  from: month,
  archived: z.boolean().default(false),
});
export type BudgetFields = z.infer<typeof BudgetFields>;
export type Budget = BudgetFields & { id: string };

/**
 * Money that comes on a schedule (rent, subscriptions, salary, an SIP). Each day it's due the server adds it ('add': it
 * shows in the "new" strip like captured payments) or only reminds ('remind': you enter the real amount when it happens).
 */
export const RecurringFields = z.object({
  title: z.string().trim().min(1).max(80),
  amountMinor: z.number().int().positive().max(1_000_000_000_00),
  currency: currency.default('INR'),
  direction: z.enum(['debit', 'credit']).default('debit'),
  merchant: z.string().trim().max(120).default(''),
  categoryId: z.string().uuid().nullable().default(null),
  accountId: z.string().uuid().nullable().default(null),
  note: z.string().max(2000).default(''),
  /** RFC 5545 RRULE body, e.g. FREQ=MONTHLY;BYMONTHDAY=1 */
  rrule: z.string().min(5).max(300),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .default(null),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .default('09:00'),
  timeZone: z.string().min(1).max(64).default('Asia/Kolkata'),
  mode: z.enum(['add', 'remind']).default('add'),
  paused: z.boolean().default(false),
  /** written by the server: the last day handled, so nothing is added twice */
  lastRunOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .default(null),
});
export type RecurringFields = z.infer<typeof RecurringFields>;
export type Recurring = RecurringFields & { id: string };

/**
 * Who owes whom (spec 0014): money you lent or paid for someone ("owed_to_me"), or borrowed / are holding for
 * someone ("i_owe"). Payments with `iouId` settle it; a due day can add a task to Today.
 */
export const IouFields = z.object({
  person: z.string().trim().min(1).max(80),
  direction: z.enum(['owed_to_me', 'i_owe']),
  amountMinor: z.number().int().positive().max(1_000_000_000_00),
  /** paid back so far */
  paidMinor: z.number().int().min(0).max(1_000_000_000_00).default(0),
  currency: currency.default('INR'),
  note: z.string().max(2000).default(''),
  /** YYYY-MM-DD it's due, if agreed */
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .default(null),
  /** counted in "what's in my hand" as money that will definitely come */
  sure: z.boolean().default(true),
  settledAt: isoDateTime.nullable().default(null),
  /** the reminder task in Today */
  taskId: z.string().uuid().nullable().default(null),
  /** when it started */
  startedAt: isoDateTime,
});
export type IouFields = z.infer<typeof IouFields>;
export type Iou = IouFields & { id: string };

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * A bill with a due date (spec 0027 §C): a card statement or a utility bill read from mail, an inbox item added to
 * Money, or typed by hand. It is marked paid (and linked) when the payment arrives.
 */
export const BILL_SOURCES = ['email', 'manual', 'inbox'] as const;
export const BILL_STATUSES = ['due', 'paid', 'dismissed'] as const;
export const BillFields = z.object({
  title: z.string().trim().min(1).max(120),
  /** the total due */
  amountMinor: z.number().int().positive().max(1_000_000_000_00),
  /** a card's minimum due, when the statement says it */
  minDueMinor: z.number().int().min(0).max(1_000_000_000_00).nullable().default(null),
  currency: currency.default('INR'),
  /** YYYY-MM-DD */
  dueDate: ymd,
  /** the card or account it is for */
  accountId: z.string().uuid().nullable().default(null),
  source: z.enum(BILL_SOURCES).default('manual'),
  /** where it came from: a hash of mailbox + message id, or the inbox item id; one bill per ref */
  ref: z.string().max(120).nullable().default(null),
  status: z.enum(BILL_STATUSES).default('due'),
  /** the payment that paid it */
  paidTxId: z.string().uuid().nullable().default(null),
  note: z.string().max(2000).default(''),
});
export type BillFields = z.infer<typeof BillFields>;
export type Bill = BillFields & { id: string };

/** What the person chose about reading payments from mail (spec 0027 §A). Server only, `GET/PUT /money/settings`. */
export const MoneySettings = z
  .object({
    /** "Payments from mail": off until turned on (D-0027-1) */
    mailCapture: z.boolean().default(false),
    /** mailbox ids not to read */
    mailExclude: z.array(z.string().min(1).max(64)).max(50).default([]),
  })
  .strict();
export type MoneySettings = z.infer<typeof MoneySettings>;

/** The settings as the apps show them: the choice, how the last run went, and the mailboxes there are. */
export const MoneySettingsView = MoneySettings.extend({
  mailLastRunAt: isoDateTime.nullable().optional(),
  /** payments found in the last run */
  mailLastFound: z.number().int().min(0).nullable().optional(),
  mailboxes: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      provider: z.string(),
    }),
  ),
});
export type MoneySettingsView = z.infer<typeof MoneySettingsView>;

/** Starting categories, created once per person (they can rename, recolour, hide or add). */
export const DEFAULT_CATEGORIES: {
  slug: string;
  name: string;
  kind: CategoryFields['kind'];
  icon: string;
  colour: (typeof PROJECT_COLOURS)[number];
}[] = [
  { slug: 'food', name: 'Food & dining', kind: 'expense', icon: 'utensils', colour: 'amber' },
  { slug: 'groceries', name: 'Groceries', kind: 'expense', icon: 'shopping-basket', colour: 'emerald' },
  { slug: 'transport', name: 'Transport', kind: 'expense', icon: 'car', colour: 'sky' },
  { slug: 'fuel', name: 'Fuel', kind: 'expense', icon: 'fuel', colour: 'slate' },
  { slug: 'shopping', name: 'Shopping', kind: 'expense', icon: 'shopping-bag', colour: 'violet' },
  { slug: 'bills', name: 'Bills & utilities', kind: 'expense', icon: 'receipt', colour: 'cyan' },
  { slug: 'rent', name: 'Rent', kind: 'expense', icon: 'house', colour: 'coral' },
  { slug: 'health', name: 'Health', kind: 'expense', icon: 'heart-pulse', colour: 'coral' },
  { slug: 'entertainment', name: 'Entertainment', kind: 'expense', icon: 'clapperboard', colour: 'violet' },
  { slug: 'subscriptions', name: 'Subscriptions', kind: 'expense', icon: 'repeat', colour: 'gold' },
  { slug: 'travel', name: 'Travel', kind: 'expense', icon: 'plane', colour: 'sky' },
  { slug: 'education', name: 'Education', kind: 'expense', icon: 'graduation-cap', colour: 'cyan' },
  { slug: 'personal', name: 'Personal care', kind: 'expense', icon: 'sparkles', colour: 'gold' },
  { slug: 'gifts', name: 'Gifts & donations', kind: 'expense', icon: 'gift', colour: 'coral' },
  { slug: 'investments', name: 'Investments', kind: 'expense', icon: 'trending-up', colour: 'emerald' },
  { slug: 'fees', name: 'Fees & charges', kind: 'expense', icon: 'badge-percent', colour: 'slate' },
  { slug: 'other', name: 'Other', kind: 'expense', icon: 'circle', colour: 'slate' },
  { slug: 'salary', name: 'Salary', kind: 'income', icon: 'briefcase', colour: 'emerald' },
  { slug: 'refunds', name: 'Refunds & cashback', kind: 'income', icon: 'undo-2', colour: 'emerald' },
  { slug: 'other-income', name: 'Other income', kind: 'income', icon: 'plus-circle', colour: 'emerald' },
  { slug: 'transfers', name: 'Transfers', kind: 'transfer', icon: 'arrow-left-right', colour: 'slate' },
];

/** ₹1,23,456.78 — Indian grouping for INR, the locale's for others. */
export function formatMoney(minor: number, currency = 'INR', opts: { sign?: boolean } = {}): string {
  const f = new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en', {
    style: 'currency',
    currency,
    maximumFractionDigits: minor % 100 === 0 ? 0 : 2,
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
  }).format(Math.abs(minor) / 100);
  return opts.sign && minor < 0 ? `−${f}` : f;
}

/** "Which account?" answered (spec 0034 §2): every waiting payment with this hint moves there, and it learns the hint. */
export const ClaimRequest = z
  .object({
    hint: AccountHint,
    /** one of the person's accounts; or null with `create` to add one */
    accountId: z.string().uuid().nullable().default(null),
    create: z
      .object({ name: z.string().trim().min(1).max(80), kind: z.enum(['bank', 'card', 'wallet', 'loan']) })
      .nullable()
      .default(null),
  })
  .strict()
  .refine((r) => !!r.accountId !== !!r.create, 'an account, or a new one');
export type ClaimRequest = z.infer<typeof ClaimRequest>;
export interface ClaimResult {
  accountId: string;
  moved: number;
}

/** Joining accounts capture split (spec 0034 §2): the others' payments move to `keep`; doubles become one. */
export const JoinRequest = z
  .object({ keep: z.string().uuid(), others: z.array(z.string().uuid()).min(1).max(20) })
  .strict()
  .refine((r) => !r.others.includes(r.keep), 'the kept account is not one of the others');
export type JoinRequest = z.infer<typeof JoinRequest>;
export interface JoinPreview {
  /** payments that move to the kept account */
  moving: number;
  /** pairs that were one payment counted twice: one of each goes */
  doubles: number;
  doublesMinor: number;
}
export interface JoinResult extends JoinPreview {
  id: string;
  undoUntil: string;
}
export interface JoinRecord {
  id: string;
  keep: string;
  names: string[];
  moving: number;
  doubles: number;
  at: string;
  undoUntil: string;
  undone: boolean;
}

const minor = z.number().int().min(-1_000_000_000_00).max(1_000_000_000_00);

/** One limit shared by one or more cards of a bank (spec 0034 §4). Free limit belongs to the pool. */
export const PoolFields = z.object({
  name: z.string().trim().min(1).max(80),
  institution: z.string().max(40).nullable().default(null),
  limitMinor: z.number().int().min(0).max(1_000_000_000_00),
});
export type PoolFields = z.infer<typeof PoolFields>;
export type Pool = PoolFields & { id: string };

/**
 * "This account (or pool) held this much at this time" (spec 0034 §3), from a statement, the person, a bank SMS or a
 * mail. Only the figure: never the message. `balance` is money in it (a bank) or used on it (a card, a pool);
 * `free` is the limit still free. Exactly one of accountId and poolId.
 */
export const POINT_SOURCES = ['statement', 'person', 'sheet', 'sms', 'mail'] as const;
export const PointFields = z.object({
  accountId: z.string().uuid().nullable().default(null),
  poolId: z.string().uuid().nullable().default(null),
  at: isoDateTime,
  kind: z.enum(['balance', 'free']).default('balance'),
  amountMinor: minor,
  source: z.enum(POINT_SOURCES),
});
export type PointFields = z.infer<typeof PointFields>;
export type Point = PointFields & { id: string };

/** A named part of the debt kept on cards on purpose (spec 0034 §6). Each change is a new row from its day. */
export const StableFields = z.object({
  /** the same part across its changes */
  key: z.string().uuid(),
  name: z.string().trim().min(1).max(60),
  /** 0 = the part is gone from this day */
  amountMinor: z.number().int().min(0).max(1_000_000_000_00),
  from: ymd,
});
export type StableFields = z.infer<typeof StableFields>;
export type StablePart = StableFields & { id: string };

/** Money that will come (spec 0034 §6). Never counted in In hand. */
export const ExpectedFields = z.object({
  name: z.string().trim().min(1).max(80),
  amountMinor: z.number().int().positive().max(1_000_000_000_00),
  by: ymd.nullable().default(null),
  doneAt: isoDateTime.nullable().default(null),
  /** the payment that settled it */
  txId: z.string().uuid().nullable().default(null),
});
export type ExpectedFields = z.infer<typeof ExpectedFields>;
export type Expected = ExpectedFields & { id: string };

/** A day's figures (spec 0034 §8), as `dayFigures` in @orvyn/money builds them. */
export const DayFiguresShape = z.object({ day: ymd, inHandMinor: z.number().int() }).passthrough();

/** One day, kept (spec 0034 §8). Only the server writes these. */
export const DayFields = z.object({
  day: ymd,
  /** as known that night: never changes once the day is over */
  known: DayFiguresShape,
  /** worked out again after an import or an edit */
  corrected: DayFiguresShape,
  correctedAt: isoDateTime.nullable().default(null),
  /** what wrote it: the night's snapshot, Check balances, or the old spreadsheet */
  via: z.enum(['night', 'check', 'sheet']).default('night'),
});
export type DayFields = z.infer<typeof DayFields>;
export type MoneyDay = DayFields & { id: string };

/** The old spreadsheet, brought in once (spec 0034 §8): its figures, matched to accounts and stable parts. */
export const SheetImport = z.object({
  points: z
    .array(
      z.object({
        accountId: z.string().uuid().nullable().default(null),
        poolId: z.string().uuid().nullable().default(null),
        day: ymd,
        kind: z.enum(['balance', 'free']).default('balance'),
        amountMinor: z.number().int().min(-1_000_000_000_00).max(1_000_000_000_00),
      }),
    )
    .max(20_000),
  stable: z
    .array(
      z.object({
        key: z.string().uuid(),
        name: z.string().trim().min(1).max(80),
        day: ymd,
        amountMinor: z.number().int().min(0).max(1_000_000_000_00),
      }),
    )
    .max(20_000),
});
export type SheetImport = z.infer<typeof SheetImport>;

/** A statement read and maybe brought in (spec 0034 §7). Counts and dates only: never a row or the file. */
export const ImportFields = z.object({
  name: z.string().max(160),
  fileHash: z.string().regex(/^[0-9a-f]{64}$/),
  accountId: z.string().uuid().nullable().default(null),
  kind: z.enum(['bank', 'card']).default('bank'),
  /** the last digits it printed, learned by the account when it's brought in */
  last4: z
    .string()
    .regex(/^\d{3,4}$/)
    .nullable()
    .default(null),
  from: ymd.nullable().default(null),
  to: ymd.nullable().default(null),
  state: z.enum(['read', 'in', 'undone']).default('read'),
  rows: z.number().int().min(0).default(0),
  added: z.number().int().min(0).default(0),
  joined: z.number().int().min(0).default(0),
  toCheck: z.number().int().min(0).default(0),
  proved: z.boolean().nullable().default(null),
  broughtInAt: isoDateTime.nullable().default(null),
  undoUntil: isoDateTime.nullable().default(null),
});
export type ImportFields = z.infer<typeof ImportFields>;
export type MoneyImport = ImportFields & { id: string };

export const STATEMENT_ANSWERS = [
  'spend',
  'came-in',
  'transfer',
  /** to or from someone else: kept, never counted (spec 0037) */
  'person',
  'card-bill',
  'atm',
  'refund',
  'cost',
  'leave',
  /** the same as a payment ORVYN has (`txId`) */
  'join',
  /** not the payment it looked like: bring it in on its own */
  'apart',
] as const;

/** One statement row as the person looks at it. */
export interface StatementRowView {
  n: number;
  date: string;
  payee: string;
  description: string;
  amountMinor: number;
  direction: 'debit' | 'credit';
  balanceMinor: number | null;
  match:
    | { kind: 'same' | 'likely'; txId: string; why: string }
    | { kind: 'unsure'; txIds: string[]; why: string }
    | { kind: 'new' };
  suggestion: {
    kind: (typeof STATEMENT_ANSWERS)[number];
    why: string;
    /** the category's slug, for apps from before `categoryId` */
    category: string | null;
    categoryId: string | null;
    /** what decided: how the person filed it before, a rule, the file itself, the AI, or nothing */
    by: 'you' | 'rule' | 'file' | 'ai' | 'none';
    /** false: it comes in marked "to check" unless the person answers */
    sure: boolean;
  };
  /** what the payer wrote, cleaned */
  note: string;
  group: 'needs' | 'spend' | 'income' | 'moved' | 'here' | 'left';
}

export interface StatementRead {
  importId: string;
  /** this very file was brought in before: nothing new in it */
  same: boolean;
  name: string;
  kind: 'bank' | 'card';
  institution: string | null;
  last4: string | null;
  from: string | null;
  to: string | null;
  accountId: string | null;
  /** when the account isn't sure: the ones it could be */
  choices: string[];
  proof: { ok: boolean | null; brokenAt: number | null; text: string };
  rows: StatementRowView[];
  /** payments ORVYN has inside the statement's dates that no row matched */
  missing: string[];
  skipped: number;
}

export const BringInRequest = z.object({
  accountId: z.string().uuid(),
  /** by row number; a row without an answer takes its suggestion (and is marked "to check" if it needed one) */
  answers: z
    .record(
      z.string().regex(/^\d+$/),
      z.object({
        kind: z.enum(STATEMENT_ANSWERS),
        categoryId: z.string().uuid().nullable().optional(),
        txId: z.string().uuid().optional(),
      }),
    )
    .default({}),
  /** ORVYN has it, the bank doesn't: cash after all, a mistake, or another account's (left as it is) */
  missing: z.record(z.string().uuid(), z.enum(['cash', 'wrong', 'other'])).default({}),
});
export type BringInRequest = z.infer<typeof BringInRequest>;
export interface BringInResult {
  added: number;
  joined: number;
  toCheck: number;
  points: number;
}
export interface UndoResult {
  undone: boolean;
  /** what is in the way, named */
  blockedBy: string | null;
}
export interface SheetImportResult {
  points: number;
  stable: number;
  days: number;
}

/**
 * Cash taken from a card (spec 0034 §5): one group of three sides, the charge on the card, the money arriving in a
 * bank, and the difference, which is the only cost. Written by the server when the person says yes.
 */
/** what cash from a card was taken for (spec 0035 §7): its cost then belongs to that, its principal stays card debt */
export const CASH_PURPOSES = ['ipo'] as const;
export type CashPurpose = (typeof CASH_PURPOSES)[number];

export const GroupFields = z.object({
  kind: z.enum(['cash']).default('cash'),
  purpose: z.enum(CASH_PURPOSES).nullable().default(null),
  state: z.enum(['on_the_way', 'arrived', 'cancelled']).default('on_the_way'),
  chargeIds: z.array(z.string().uuid()).min(1).max(6),
  arrivalIds: z.array(z.string().uuid()).max(6).default([]),
  /** the bank it should arrive in */
  toAccountId: z.string().uuid().nullable().default(null),
  expectedMinor: z.number().int().min(0).max(1_000_000_000_00),
  payee: z.string().max(120).default(''),
  chargedAt: isoDateTime,
  /** made without asking, because the person said "always for this payee" */
  auto: z.boolean().default(false),
});
export type GroupFields = z.infer<typeof GroupFields>;
export type MoneyGroup = GroupFields & { id: string };

export const CashGroupRequest = z.object({
  chargeIds: z.array(z.string().uuid()).min(1).max(6),
  arrivalIds: z.array(z.string().uuid()).max(6).default([]),
  toAccountId: z.string().uuid().nullable().optional(),
  /** what should arrive, when nothing has yet */
  expectedMinor: z.number().int().min(0).max(1_000_000_000_00).optional(),
  /** "always for this payee" */
  always: z.boolean().default(false),
  purpose: z.enum(CASH_PURPOSES).nullable().optional(),
});
export type CashGroupRequest = z.infer<typeof CashGroupRequest>;

export const CashPurposeRequest = z.object({ purpose: z.enum(CASH_PURPOSES).nullable() }).strict();
export type CashPurposeRequest = z.infer<typeof CashPurposeRequest>;

export const CashArrivedRequest = z.object({ arrivalIds: z.array(z.string().uuid()).min(1).max(6) });
export type CashArrivedRequest = z.infer<typeof CashArrivedRequest>;

export interface CardsView {
  /** suggested groups: say yes or no */
  suggestions: {
    chargeId: string;
    arrivalId: string | null;
    chargeMinor: number;
    expectedMinor: number;
    costMinor: number;
    payee: string;
    reason: 'amount' | 'payee';
    cardId: string;
    toAccountId: string | null;
    day: string;
  }[];
  groups: (MoneyGroup & {
    chargeMinor: number;
    arrivedMinor: number;
    costMinor: number;
    late: boolean;
    arrivalId: string | null;
  })[];
  dues: {
    dues: {
      id: string;
      name: string;
      dueOn: string;
      billedMinor: number | null;
      paidMinor: number;
      leftMinor: number;
      guessed: boolean;
    }[];
    totalMinor: number;
    shortMinor: number;
    plan: { cardId: string; name: string; amountMinor: number; costMinor: number | null }[];
    uncoveredMinor: number;
  };
  costs: {
    month: string;
    costMinor: number;
    byKind: Partial<Record<'interest' | 'late' | 'cash' | 'gst' | 'fee', number>>;
    avgOnCardsMinor: number | null;
    yearRateBp: number | null;
    loanMinor: number | null;
  }[];
}

// ------------------------------------------------------------------ money with people (spec 0035 §3, ADR-0026)

/** Someone money is with: a friend who applies to IPOs for you, family, anyone you send money to and get back. */
export const PersonFields = z.object({
  name: z.string().trim().min(1).max(80),
  phone: z.string().trim().max(20).default(''),
  upi: z.string().trim().max(80).default(''),
  relation: z.string().trim().max(40).default(''),
  /** counted in "In hand"; when not sure, what they hold waits under "After what's coming" */
  sure: z.boolean().default(true),
  archived: z.boolean().default(false),
  /** the amount usually sent, learnt from what was sent before (₹15,000 at first) */
  quickMinor: z.number().int().positive().max(1_000_000_000_00).default(1_500_000),
  /** how bank messages name them ("RAVI K"), learnt from answers */
  aliases: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
});
export type PersonFields = z.infer<typeof PersonFields>;
export type Person = PersonFields & { id: string };

/**
 * One movement with a person. Plus: they hold more of mine (I sent it). Minus: they gave back, or I hold theirs.
 * A balance is only ever the sum of these.
 */
export const PersonEntryFields = z.object({
  personId: z.string().uuid(),
  amountMinor: z
    .number()
    .int()
    .min(-1_000_000_000_00)
    .max(1_000_000_000_00)
    .refine((n) => n !== 0, 'not zero'),
  on: isoDateTime,
  kind: z.enum(['sent', 'received', 'result', 'adjust', 'settle']).default('sent'),
  /** what it was for: 'ipo' (with its round), or nothing */
  tag: z.enum(['ipo']).nullable().default(null),
  roundId: z.string().uuid().nullable().default(null),
  /** done for someone else: Neha's money, sent to Ravi to apply for her */
  forPersonId: z.string().uuid().nullable().default(null),
  /** who actually paid, as a note ("Bhai, from his account"); the money is still mine */
  paidBy: z.string().max(80).default(''),
  note: z.string().max(500).default(''),
  /** the bank payment it came from */
  txId: z.string().uuid().nullable().default(null),
  /** written by IPO for this journal entry; only the server writes these */
  ipoEntryId: z.string().uuid().nullable().default(null),
});
export type PersonEntryFields = z.infer<typeof PersonEntryFields>;
export type PersonEntry = PersonEntryFields & { id: string };

/** The sum of a person's entries: what they hold of mine (+) or I hold of theirs (−). */
export const personBalance = (personId: string, entries: Pick<PersonEntry, 'personId' | 'amountMinor'>[]) =>
  entries.reduce((s, e) => (e.personId === personId ? s + e.amountMinor : s), 0);

/** "Settle directly": the one who holds it pays the one it belongs to; both balances move by the amount. */
export const SettleDirectRequest = z
  .object({
    fromId: z.string().uuid(),
    toId: z.string().uuid(),
    amountMinor: z.number().int().positive().max(1_000_000_000_00),
    on: isoDateTime.optional(),
  })
  .strict();
export type SettleDirectRequest = z.infer<typeof SettleDirectRequest>;

/** An answer to "Received ₹15,000 from RAVI K: Ravi returned money?" */
export const PersonMatchAnswer = z
  .object({
    txId: z.string().uuid(),
    /** the person it was, or null: nobody (it's not money with a person) */
    personId: z.string().uuid().nullable(),
    roundId: z.string().uuid().nullable().optional(),
    /** from now on, file this name as this person without asking (with an Undo) */
    always: z.boolean().default(false),
  })
  .strict();
export type PersonMatchAnswer = z.infer<typeof PersonMatchAnswer>;

// ------------------------------------------------------------------ money blocked in an account (spec 0035 §6)

/**
 * Money blocked in a bank account: an IPO bid (ASBA or a UPI mandate) read from the bank's SMS on the phone, or said by
 * hand. It is still mine but not free until it is released (not allotted) or used (allotted: the debit is a payment).
 */
export const HOLD_STATES = ['blocked', 'released', 'used'] as const;
export type HoldState = (typeof HOLD_STATES)[number];
export const HoldFields = z.object({
  accountId: z.string().uuid().nullable().default(null),
  /** what the SMS said about the account, while none is chosen */
  accountHint: AccountHint.nullable().default(null),
  amountMinor: z.number().int().positive().max(1_000_000_000_00),
  purpose: z.enum(['ipo']).default('ipo'),
  /** the company as the bank wrote it ("NEXA LTD"), or '' */
  label: z.string().max(120).default(''),
  state: z.enum(HOLD_STATES).default('blocked'),
  at: isoDateTime,
  endedAt: isoDateTime.nullable().default(null),
  /** 'sms' or 'you' */
  source: z.enum(['sms', 'you']).default('sms'),
  /** the IPO it is for, once IPO has matched it (server-written) */
  issueId: z.string().uuid().nullable().default(null),
});
export type HoldFields = z.infer<typeof HoldFields>;
export type MoneyHold = HoldFields & { id: string };

/** What is blocked right now, per account (null = no account yet). */
export const blockedByAccount = (holds: Pick<MoneyHold, 'accountId' | 'amountMinor' | 'state'>[]) => {
  const out = new Map<string | null, number>();
  for (const h of holds)
    if (h.state === 'blocked') out.set(h.accountId, (out.get(h.accountId) ?? 0) + h.amountMinor);
  return out;
};
