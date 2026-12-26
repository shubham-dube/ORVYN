import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { type AccountHint, type AccountIdentity } from '@orvyn/contracts';
import { createdAt, ts, updatedAt } from '../../db/columns';

/** Money (spec 0003). Written only through the sync engine; every query is owner-scoped. Amounts in paise. */
export const moneyAccounts = pgTable(
  'money_accounts',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('bank'),
    last4: text('last4'),
    institution: text('institution'),
    currency: text('currency').notNull().default('INR'),
    archived: boolean('archived').notNull().default(false),
    balanceMinor: bigint('balance_minor', { mode: 'number' }),
    balanceAt: ts('balance_at'),
    creditLimitMinor: bigint('credit_limit_minor', { mode: 'number' }),
    /** other ways messages name it (spec 0034 §2) */
    identities: jsonb('identities').$type<AccountIdentity[]>().notNull().default([]),
    /** spec 0034 §4: a card on a shared limit, a borrowed card, and its days */
    poolId: uuid('pool_id'),
    holder: text('holder'),
    network: text('network'),
    statementDay: integer('statement_day'),
    dueDay: integer('due_day'),
    /** spec 0034 §4, §5: cash charge, yearly fee and waiver, the Vault item, pay-by reminder, "always" payees */
    cashChargeBp: integer('cash_charge_bp'),
    yearlyFeeMinor: bigint('yearly_fee_minor', { mode: 'number' }),
    feeWaiverMinor: bigint('fee_waiver_minor', { mode: 'number' }),
    vaultItemId: uuid('vault_item_id'),
    remindDue: boolean('remind_due').notNull().default(false),
    cashPayees: jsonb('cash_payees').$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('money_accounts_owner_idx').on(t.ownerId)],
);

export const moneyCategories = pgTable(
  'money_categories',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('expense'),
    icon: text('icon').notNull().default('circle'),
    colour: text('colour').notNull().default('sky'),
    order: integer('sort_order').notNull().default(0),
    archived: boolean('archived').notNull().default(false),
    slug: text('slug'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('money_categories_owner_idx').on(t.ownerId)],
);

export const moneyTransactions = pgTable(
  'money_transactions',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull().default('INR'),
    direction: text('direction').notNull().default('debit'),
    occurredAt: ts('occurred_at').notNull(),
    merchant: text('merchant').notNull().default(''),
    rawMerchant: text('raw_merchant').notNull().default(''),
    categoryId: uuid('category_id'),
    accountId: uuid('account_id'),
    note: text('note').notNull().default(''),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    source: text('source').notNull().default('manual'),
    dedupeKey: text('dedupe_key'),
    refNo: text('ref_no'),
    transfer: boolean('transfer').notNull().default(false),
    reviewed: boolean('reviewed').notNull().default(true),
    receiptFileId: uuid('receipt_file_id'),
    dropItemId: uuid('drop_item_id'),
    title: text('title').notNull().default(''),
    counted: boolean('counted').notNull().default(true),
    toAccountId: uuid('to_account_id'),
    iouId: uuid('iou_id'),
    /** every kind of source this one payment was seen in (spec 0027 §B) */
    seenIn: text('seen_in')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** a refund: the debit it gives money back for (spec 0027 §D) */
    refundOf: uuid('refund_of'),
    /** what the message said about its account while none is chosen (spec 0034 §2) */
    accountHint: jsonb('account_hint').$type<AccountHint>(),
    fingerprint: text('fingerprint'),
    importId: uuid('import_id'),
    groupId: uuid('group_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    index('money_tx_owner_time_idx').on(t.ownerId, t.occurredAt),
    // one payment, one row (AC2): the same reference can't be recorded twice by one person
    uniqueIndex('money_tx_owner_dedupe_uq')
      .on(t.ownerId, t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null and ${t.deletedAt} is null`),
  ],
);

export const moneyBudgets = pgTable(
  'money_budgets',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    categoryId: uuid('category_id'),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    from: text('from_month').notNull(),
    archived: boolean('archived').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('money_budgets_owner_idx').on(t.ownerId)],
);

/** Who owes whom (spec 0014). */
export const moneyIous = pgTable(
  'money_ious',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    person: text('person').notNull(),
    direction: text('direction').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    paidMinor: bigint('paid_minor', { mode: 'number' }).notNull().default(0),
    currency: text('currency').notNull().default('INR'),
    note: text('note').notNull().default(''),
    dueDate: text('due_date'),
    sure: boolean('sure').notNull().default(true),
    settledAt: ts('settled_at'),
    taskId: uuid('task_id'),
    startedAt: ts('started_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('money_ious_owner_idx').on(t.ownerId)],
);

/** Scheduled money (rent, subscriptions, salary…): the server adds each occurrence on its day, once. */
export const moneyRecurring = pgTable(
  'money_recurring',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    title: text('title').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull().default('INR'),
    direction: text('direction').notNull().default('debit'),
    merchant: text('merchant').notNull().default(''),
    categoryId: uuid('category_id'),
    accountId: uuid('account_id'),
    note: text('note').notNull().default(''),
    rrule: text('rrule').notNull(),
    startDate: text('start_date').notNull(),
    endDate: text('end_date'),
    time: text('time').notNull().default('09:00'),
    timeZone: text('time_zone').notNull().default('Asia/Kolkata'),
    mode: text('mode').notNull().default('add'),
    paused: boolean('paused').notNull().default(false),
    lastRunOn: text('last_run_on'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('money_recurring_owner_idx').on(t.ownerId)],
);

/**
 * What the person taught ORVYN about a merchant (spec 0007 C1): file it under a category, treat it as a transfer, or
 * skip it. Learned from their answers; used once they said "always" or answered the same way twice. Server-side
 * only; listed and removable from Money's settings.
 */
export const moneyMerchantRules = pgTable(
  'money_merchant_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    merchantKey: text('merchant_key').notNull(),
    merchant: text('merchant').notNull(),
    /** 'ask': the person removed what was learned — ask again, and don't file it from history either */
    action: text('action', { enum: ['category', 'transfer', 'person', 'ignore', 'ask'] }).notNull(),
    categoryId: uuid('category_id'),
    hits: integer('hits').notNull().default(1),
    always: boolean('always').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('money_rules_owner_merchant_uq').on(t.ownerId, t.merchantKey)],
);

/** Bills with a due date (spec 0027 §C): from mail, from an inbox item, or typed. Synced as `money.bill`. */
export const moneyBills = pgTable(
  'money_bills',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    title: text('title').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    minDueMinor: bigint('min_due_minor', { mode: 'number' }),
    currency: text('currency').notNull().default('INR'),
    dueDate: text('due_date').notNull(),
    accountId: uuid('account_id'),
    source: text('source').notNull().default('manual'),
    ref: text('ref'),
    status: text('status').notNull().default('due'),
    paidTxId: uuid('paid_tx_id'),
    note: text('note').notNull().default(''),
    /** server only: "Remind tomorrow" was pressed — remind on this day (YYYY-MM-DD) */
    remindOn: text('remind_on'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    index('money_bills_owner_due_idx').on(t.ownerId, t.dueDate),
    // one bill per mail or inbox item
    uniqueIndex('money_bills_owner_ref_uq')
      .on(t.ownerId, t.ref)
      .where(sql`${t.ref} is not null and ${t.deletedAt} is null`),
  ],
);

/**
 * Alert mails already read (spec 0027 §A): a hash of mailbox id + message id, never the mail itself. Kept 30 days;
 * deleted when the person turns "Payments from mail" off. Server only.
 */
export const moneyMailSeen = pgTable(
  'money_mail_seen',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    hash: text('hash').notNull(),
    seenAt: ts('seen_at').notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('money_mail_seen_owner_hash_uq').on(t.ownerId, t.hash),
    index('money_mail_seen_at_idx').on(t.seenAt),
  ],
);

/** What the person chose about reading payments from mail (spec 0027 §A). Server only. */
export const moneySettings = pgTable('money_settings', {
  ownerId: uuid('owner_id').primaryKey(),
  mailCapture: boolean('mail_capture').notNull().default(false),
  mailExclude: text('mail_exclude')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  mailLastRunAt: ts('mail_last_run_at'),
  mailLastFound: integer('mail_last_found'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * Accounts joined into one (spec 0034 §2), kept 30 days so the join can be undone: the rows as they were before it.
 * Server-only, never synced.
 */
export const moneyJoins = pgTable(
  'money_joins',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    keepId: uuid('keep_id').notNull(),
    names: text('names')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    moving: integer('moving').notNull().default(0),
    doubles: integer('doubles').notNull().default(0),
    /** accounts and payments as they were (sync fields), and the payments the join removed */
    before: jsonb('before').$type<JoinBefore>().notNull(),
    undoneAt: ts('undone_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('money_joins_owner_idx').on(t.ownerId, t.createdAt)],
);
export interface JoinBefore {
  accounts: { id: string; fields: Record<string, unknown> }[];
  payments: { id: string; fields: Record<string, unknown> }[];
  removed: string[];
}

/** One limit shared by cards of a bank (spec 0034 §4). */
export const moneyPools = pgTable(
  'money_limit_pools',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    name: text('name').notNull(),
    institution: text('institution'),
    limitMinor: bigint('limit_minor', { mode: 'number' }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('money_limit_pools_owner_idx').on(t.ownerId)],
);

/** "This account or pool held this much at this time" (spec 0034 §3). Only the figure, never the message. */
export const moneyPoints = pgTable(
  'money_balance_points',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    accountId: uuid('account_id'),
    poolId: uuid('pool_id'),
    at: ts('at').notNull(),
    kind: text('kind').notNull().default('balance'),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    source: text('source').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('money_balance_points_owner_idx').on(t.ownerId, t.at)],
);

/** Named parts of the debt kept on cards on purpose (spec 0034 §6); each change a new row from its day. */
export const moneyStable = pgTable(
  'money_stable_parts',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    key: uuid('key').notNull(),
    name: text('name').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    from: text('from_day').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('money_stable_parts_owner_idx').on(t.ownerId)],
);

/** Money that will come (spec 0034 §6). Never part of In hand. */
export const moneyExpected = pgTable(
  'money_expected',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    name: text('name').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    by: text('by_day'),
    doneAt: ts('done_at'),
    txId: uuid('tx_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('money_expected_owner_idx').on(t.ownerId)],
);

/** A statement read and maybe brought in (spec 0034 §7): counts and dates, never the file. Synced. */
export const moneyImports = pgTable(
  'money_imports',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    name: text('name').notNull(),
    fileHash: text('file_hash').notNull(),
    accountId: uuid('account_id'),
    kind: text('kind').notNull().default('bank'),
    last4: text('last4'),
    from: text('from_day'),
    to: text('to_day'),
    state: text('state').notNull().default('read'),
    rows: integer('rows').notNull().default(0),
    added: integer('added').notNull().default(0),
    joined: integer('joined').notNull().default(0),
    toCheck: integer('to_check').notNull().default(0),
    proved: boolean('proved'),
    broughtInAt: ts('brought_in_at'),
    undoUntil: ts('undo_until'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('money_imports_owner_hash_idx').on(t.ownerId, t.fileHash)],
);

/**
 * The rows of a statement as read, matched, suggested and answered (spec 0034 §7). Not synced; removed 30 days after
 * bringing in. Long digit runs are cut to their last 4 before a row is stored.
 */
export const moneyImportRows = pgTable(
  'money_import_rows',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    importId: uuid('import_id').notNull(),
    n: integer('n').notNull(),
    row: jsonb('row').$type<Record<string, unknown>>().notNull(),
    /** the payment it became or joined, and how that payment was before (for undo) */
    txId: uuid('tx_id'),
    outcome: text('outcome'),
    before: jsonb('before').$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('money_import_rows_import_idx').on(t.importId, t.n)],
);

/** One day, kept (spec 0034 §8): as known that night, and corrected. Written by the server only. */
export const moneyDays = pgTable(
  'money_days',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    day: text('day').notNull(),
    known: jsonb('known').$type<Record<string, unknown>>().notNull(),
    corrected: jsonb('corrected').$type<Record<string, unknown>>().notNull(),
    correctedAt: ts('corrected_at'),
    via: text('via').notNull().default('night'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [uniqueIndex('money_days_owner_day_idx').on(t.ownerId, t.day)],
);

/** Cash taken from a card (spec 0034 §5): the charge, the arrival, the cost between them. Synced; server-written. */
export const moneyGroups = pgTable(
  'money_groups',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    kind: text('kind').notNull().default('cash'),
    /** what it was taken for (spec 0035 §7): 'ipo', or null */
    purpose: text('purpose'),
    state: text('state').notNull().default('on_the_way'),
    chargeIds: jsonb('charge_ids').$type<string[]>().notNull().default([]),
    arrivalIds: jsonb('arrival_ids').$type<string[]>().notNull().default([]),
    toAccountId: uuid('to_account_id'),
    expectedMinor: bigint('expected_minor', { mode: 'number' }).notNull(),
    payee: text('payee').notNull().default(''),
    chargedAt: ts('charged_at').notNull(),
    auto: boolean('auto').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('money_groups_owner_idx').on(t.ownerId)],
);

/** Someone money is with (spec 0035 §3, ADR-0026). Synced. */
export const moneyPeople = pgTable(
  'money_people',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    name: text('name').notNull(),
    phone: text('phone').notNull().default(''),
    upi: text('upi').notNull().default(''),
    relation: text('relation').notNull().default(''),
    sure: boolean('sure').notNull().default(true),
    archived: boolean('archived').notNull().default(false),
    quickMinor: bigint('quick_minor', { mode: 'number' }).notNull().default(1_500_000),
    aliases: jsonb('aliases').$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('money_people_owner_idx').on(t.ownerId)],
);

/** One movement with a person; a balance is the sum of these. Synced; IPO's are server-written. */
export const moneyPeopleEntries = pgTable(
  'money_people_entries',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    personId: uuid('person_id').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    on: ts('on').notNull(),
    kind: text('kind').notNull().default('sent'),
    tag: text('tag'),
    roundId: uuid('round_id'),
    forPersonId: uuid('for_person_id'),
    paidBy: text('paid_by').notNull().default(''),
    note: text('note').notNull().default(''),
    txId: uuid('tx_id'),
    ipoEntryId: uuid('ipo_entry_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    index('money_people_entries_owner_idx').on(t.ownerId, t.personId),
    uniqueIndex('money_people_entries_ipo_uq').on(t.ownerId, t.ipoEntryId),
  ],
);

/** "Always for Ravi": a name bank messages use, filed as this person without asking (with an Undo). */
export const moneyPeopleRules = pgTable(
  'money_people_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    /** the payee as bank messages write it, normalised */
    key: text('key').notNull(),
    personId: uuid('person_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('money_people_rules_uq').on(t.ownerId, t.key)],
);

/** Money blocked in an account for an IPO bid, read from the bank's SMS (spec 0035 §6). Synced. */
export const moneyHolds = pgTable(
  'money_holds',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    accountId: uuid('account_id'),
    accountHint: jsonb('account_hint').$type<AccountHint>(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    purpose: text('purpose').notNull().default('ipo'),
    label: text('label').notNull().default(''),
    state: text('state').notNull().default('blocked'),
    at: ts('at').notNull(),
    endedAt: ts('ended_at'),
    source: text('source').notNull().default('sms'),
    issueId: uuid('issue_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('money_holds_owner_idx').on(t.ownerId, t.state)],
);
