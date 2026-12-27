import type {
  BookMapping,
  CheckState,
  IpoCheckView,
  IpoDecision,
  IpoDetails,
  IpoEstimate,
  IpoGmpSources,
  IpoResearch,
  IpoSettings,
  IpoSubscription,
  PartnerRole,
  PartnerWay,
  ShareRule,
} from '@orvyn/contracts';
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, ts, updatedAt } from '../../db/columns';

// ------------------------------------------------------------------ market data (public, no owner — ADR-0013)

export const ipoIssues = pgTable(
  'ipo_issues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    type: text('type', { enum: ['mainboard', 'sme'] }).notNull(),
    status: text('status', { enum: ['upcoming', 'open', 'closed', 'listed'] }).notNull(),
    openDate: text('open_date'),
    closeDate: text('close_date'),
    allotmentDate: text('allotment_date'),
    refundDate: text('refund_date'),
    listingDate: text('listing_date'),
    priceMin: doublePrecision('price_min'),
    priceMax: doublePrecision('price_max'),
    lotSize: integer('lot_size'),
    issueSizeCr: doublePrecision('issue_size_cr'),
    gmp: doublePrecision('gmp'),
    gmpUpdatedAt: ts('gmp_updated_at'),
    subscription: jsonb('subscription').$type<IpoSubscription>(),
    listingPrice: doublePrecision('listing_price'),
    // spec 0016: the calendar's other facts, and the detail endpoint's extras
    logo: text('logo'),
    minInvestment: doublePrecision('min_investment'),
    faceValue: doublePrecision('face_value'),
    listingOn: text('listing_on'),
    saleType: text('sale_type'),
    listingGainPct: doublePrecision('listing_gain_pct'),
    cmp: doublePrecision('cmp'),
    kostak: doublePrecision('kostak'),
    sauda: doublePrecision('sauda'),
    details: jsonb('details').$type<IpoDetails>(),
    source: text('source').notNull(),
    sourceUrl: text('source_url'),
    /** fields typed in by hand, which the feed must not overwrite */
    manual: jsonb('manual').$type<string[]>().notNull().default([]),
    detailAt: ts('detail_at'),
    /** who runs the allotment (spec 0035 §5), from the details' registrar name */
    registrar: text('registrar'),
    /** spec 0035 §8 (ADR-0028): the exchange's symbol, the offer documents, each source's GMP, research, estimate */
    nseSymbol: text('nse_symbol'),
    rhpUrl: text('rhp_url'),
    abridgedUrl: text('abridged_url'),
    gmpSources: jsonb('gmp_sources').$type<IpoGmpSources>(),
    research: jsonb('research').$type<IpoResearch>(),
    estimate: jsonb('estimate').$type<IpoEstimate>(),
    /** an IPO brought in from one person's sheet (spec 0035 §10, ADR-0029): only they see it; null = everyone's */
    privateOwnerId: uuid('private_owner_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('ipo_issues_slug_uq').on(t.slug), index('ipo_issues_status_idx').on(t.status)],
);

/** GMP and subscription as they moved (ORVYN's own history, one row per change). */
export const ipoSnapshots = pgTable(
  'ipo_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    issueId: uuid('issue_id').notNull(),
    gmp: doublePrecision('gmp'),
    subscription: jsonb('subscription').$type<IpoSubscription>(),
    createdAt: createdAt(),
  },
  (t) => [index('ipo_snapshots_issue_idx').on(t.issueId, t.createdAt)],
);

// ------------------------------------------------------------------ the desk, per person

export const ipoStars = pgTable(
  'ipo_stars',
  { ownerId: uuid('owner_id').notNull(), issueId: uuid('issue_id').notNull(), createdAt: createdAt() },
  (t) => [primaryKey({ columns: [t.ownerId, t.issueId] })],
);

export const ipoSettings = pgTable('ipo_settings', {
  ownerId: uuid('owner_id').primaryKey(),
  settings: jsonb('settings').$type<IpoSettings>().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** The Pool's own settings: the WhatsApp messages in the owner's words (spec 0018 D). */
export const ipoPoolSettings = pgTable('ipo_pool_settings', {
  ownerId: uuid('owner_id').primaryKey(),
  templates: jsonb('templates').$type<Record<string, string>>().notNull().default({}),
  /** my own PAN, sealed (spec 0035 §5); never logged, never sent to the AI */
  panEnc: text('pan_enc'),
  panMask: text('pan_mask'),
  panVaultOnly: boolean('pan_vault_only').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Notifications sent, so each IPO and event pings once; `value` remembers the GMP % last told. */
export const ipoAlerts = pgTable(
  'ipo_alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    issueId: uuid('issue_id'),
    day: text('day').notNull(),
    reason: text('reason').notNull(),
    value: doublePrecision('value'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('ipo_alerts_reason_uq').on(t.ownerId, t.reason),
    index('ipo_alerts_day_idx').on(t.ownerId, t.day),
  ],
);

/** "Will you apply?" and how it went, per person and IPO (spec 0016 A5). */
export const ipoDecisions = pgTable(
  'ipo_decisions',
  {
    ownerId: uuid('owner_id').notNull(),
    issueId: uuid('issue_id').notNull(),
    decision: text('decision').$type<IpoDecision>().notNull(),
    /** the Today task "Apply for …" */
    taskId: uuid('task_id'),
    // my own application's figures, for the Book (spec 0035 §10): lots bid, allotted, the sale
    lots: integer('lots'),
    allottedLots: integer('allotted_lots'),
    soldPrice: doublePrecision('sold_price'),
    saleCostsMinor: bigint('sale_costs_minor', { mode: 'number' }).notNull().default(0),
    /** a gain typed in an imported sheet, paise: used only when there's no sale to work it out from */
    importedGainMinor: bigint('imported_gain_minor', { mode: 'number' }),
    note: text('note').notNull().default(''),
    /** brought in from a sheet (ADR-0029) */
    importId: uuid('import_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.issueId] })],
);

// ------------------------------------------------------------------ the Pool (owner's own)

export const ipoPartners = pgTable(
  'ipo_partners',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    name: text('name').notNull(),
    phone: text('phone').notNull().default(''),
    upi: text('upi').notNull().default(''),
    relation: text('relation').notNull().default(''),
    categories: jsonb('categories').$type<string[]>().notNull().default(['retail']),
    share: jsonb('share').$type<ShareRule>().notNull(),
    active: boolean('active').notNull().default(true),
    /** how they work (spec 0035 §9): ready, ask, quiet, archived; archived keeps `active` false */
    way: text('way').$type<PartnerWay>().notNull().default('ask'),
    /** applies for me, gives me money to apply for them, or is only checked (spec 0035 §1) */
    role: text('role').$type<PartnerRole>().notNull().default('partner'),
    /** when ORVYN last suggested Quiet, so it isn't suggested again for the same run of no replies */
    quietAskedAt: ts('quiet_asked_at'),
    notes: text('notes').notNull().default(''),
    /** the same person in Money (spec 0035 §3); their balance lives there */
    personId: uuid('person_id'),
    /** their PAN, sealed (spec 0035 §5); shown masked, never logged, never sent to the AI */
    panEnc: text('pan_enc'),
    /** ABCDE····F, what is ever shown */
    panMask: text('pan_mask'),
    /** "keep PAN in Vault only": no PAN here and no automatic checks */
    panVaultOnly: boolean('pan_vault_only').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('ipo_partners_owner_idx').on(t.ownerId)],
);

export const ipoSources = pgTable(
  'ipo_sources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['self', 'family', 'card', 'other'] }).notNull(),
    feePct: doublePrecision('fee_pct').notNull().default(0),
    repay: boolean('repay').notNull().default(false),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('ipo_sources_owner_idx').on(t.ownerId)],
);

export const ipoRounds = pgTable(
  'ipo_rounds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    issueId: uuid('issue_id').notNull(),
    note: text('note').notNull().default(''),
    /** bidding closed and the round was summed up (spec 0018 C) */
    closedAt: ts('closed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('ipo_rounds_owner_idx').on(t.ownerId),
    uniqueIndex('ipo_rounds_issue_uq').on(t.ownerId, t.issueId),
  ],
);

export const ipoApplications = pgTable(
  'ipo_applications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    roundId: uuid('round_id').notNull(),
    partnerId: uuid('partner_id').notNull(),
    /** done for this backer with their money: the profit is theirs (spec 0035 §3) */
    forPartnerId: uuid('for_partner_id'),
    category: text('category', { enum: ['retail', 'snii'] }).notNull(),
    lots: integer('lots').notNull(),
    /** paise blocked for the bid */
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    status: text('status').notNull().default('planned'),
    allottedLots: integer('allotted_lots'),
    soldPrice: doublePrecision('sold_price'),
    saleCostsMinor: bigint('sale_costs_minor', { mode: 'number' }).notNull().default(0),
    /** the partner's share, paise; null = by their rule */
    shareMinor: bigint('share_minor', { mode: 'number' }),
    /** who said so last: 'owner' or 'partner' */
    reportedBy: text('reported_by').notNull().default('owner'),
    /** every status it went through, newest last, so a change can be undone (spec 0018 A) */
    history: jsonb('history')
      .$type<{ status: string; at: string; by: 'owner' | 'partner' | 'auto' }[]>()
      .notNull()
      .default([]),
    appliedAt: ts('applied_at'),
    soldAt: ts('sold_at'),
    settledAt: ts('settled_at'),
    /** the bid's application number, when known: the registrar can be asked by it instead of the PAN */
    applicationNo: text('application_no'),
    /** what the registrar said last (spec 0035 §5) */
    registrarResult: jsonb('registrar_result').$type<IpoCheckView>(),
    checkedAt: ts('checked_at'),
    /** a gain typed in an imported sheet, paise: used only when there is no sold price to work it out from */
    importedGainMinor: bigint('imported_gain_minor', { mode: 'number' }),
    /** brought in from a sheet (ADR-0029): history only, never part of who holds what */
    importId: uuid('import_id'),
    note: text('note').notNull().default(''),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('ipo_applications_round_idx').on(t.roundId),
    uniqueIndex('ipo_applications_partner_uq').on(t.roundId, t.partnerId),
  ],
);

/** Every movement of money in the Pool; balances are sums of this (D-0010-2). Amounts in paise. */
export const ipoLedger = pgTable(
  'ipo_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    at: ts('at').notNull(),
    kind: text('kind', { enum: ['fund', 'return', 'repay', 'cost', 'share', 'adjust'] }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    sourceId: uuid('source_id'),
    partnerId: uuid('partner_id'),
    roundId: uuid('round_id'),
    applicationId: uuid('application_id'),
    /** adjust: in (+ to the partner's float) or out */
    direction: text('direction', { enum: ['in', 'out'] })
      .notNull()
      .default('in'),
    method: text('method').notNull().default('UPI'),
    note: text('note').notNull().default(''),
    /** a cost written automatically for this fund entry (card fee) */
    forEntryId: uuid('for_entry_id'),
    createdAt: createdAt(),
  },
  (t) => [index('ipo_ledger_owner_idx').on(t.ownerId, t.at)],
);

/** Partner links: only the token's hash is kept (ADR-0013). */
export const ipoLinks = pgTable(
  'ipo_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    partnerId: uuid('partner_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    lastUsedAt: ts('last_used_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('ipo_links_hash_uq').on(t.tokenHash), index('ipo_links_partner_idx').on(t.partnerId)],
);

/** Every time ORVYN asked a registrar about one application (spec 0035 §5). Never holds the PAN. */
export const ipoChecks = pgTable(
  'ipo_checks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    issueId: uuid('issue_id').notNull(),
    /** null: my own application */
    applicationId: uuid('application_id'),
    by: text('by').$type<'pan' | 'application'>(),
    source: text('source'),
    state: text('state').$type<CheckState>().notNull(),
    appliedShares: integer('applied_shares'),
    allottedShares: integer('allotted_shares'),
    createdAt: createdAt(),
  },
  (t) => [
    index('ipo_checks_owner_idx').on(t.ownerId, t.issueId),
    index('ipo_checks_app_idx').on(t.applicationId),
  ],
);

/** An Excel sheet being brought into the Book (ADR-0029): only its parsed cells, until confirmed or discarded. */
export const ipoBookImports = pgTable(
  'ipo_book_imports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    fileName: text('file_name').notNull(),
    columns: jsonb('columns').$type<string[]>().notNull(),
    cells: jsonb('cells').$type<string[][]>().notNull(),
    mapping: jsonb('mapping').$type<BookMapping>().notNull(),
    /** names in the sheet I answered for: 'add', or the partner they are */
    people: jsonb('people').$type<Record<string, string>>().notNull().default({}),
    sheets: integer('sheets').notNull().default(1),
    mappedBy: text('mapped_by').$type<'headers' | 'ai'>().notNull().default('headers'),
    state: text('state').$type<'preview' | 'confirmed' | 'discarded'>().notNull().default('preview'),
    /** what Confirm did */
    result: jsonb('result').$type<{ added: number; same: number; skipped: number; waiting?: number }>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('ipo_book_imports_owner_idx').on(t.ownerId)],
);
