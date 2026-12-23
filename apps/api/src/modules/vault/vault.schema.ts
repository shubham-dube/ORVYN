import { index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, ts, updatedAt } from '../../db/columns';

/**
 * The Vault (ADR-0004, spec 0004). Zero-knowledge: these tables hold strings the server cannot read — the wrapped vault
 * keys, and one opaque encrypted blob per item. No titles, kinds or field names are stored in readable form.
 */
export const vaultKeys = pgTable('vault_keys', {
  /** the person's own id: exactly one record each */
  id: uuid('id').primaryKey(),
  ownerId: uuid('owner_id').notNull().unique(),
  pass: text('pass').notNull(),
  recovery: text('recovery').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: ts('deleted_at'),
});

export const vaultItems = pgTable(
  'vault_items',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    blob: text('blob').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('vault_items_owner_idx').on(t.ownerId)],
);

/**
 * A secure link to card details (ADR-0025, spec 0034 §4). Not synced. No names and no contents: the sealed parts sit
 * in `vault_link_parts` and are deleted when the link ends. The check value comes from the link key and the password
 * together, so the server can't test passwords without the link's fragment.
 */
export const vaultLinks = pgTable(
  'vault_links',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    salt: text('salt').notNull(),
    kdf: jsonb('kdf').$type<{ ops: number; memKiB: number }>().notNull(),
    check: text('check_value').notNull(),
    cardIds: jsonb('card_ids').$type<string[]>().notNull(),
    /** who it's for, as the owner calls them */
    label: text('label').notNull().default(''),
    endsAt: ts('ends_at').notNull(),
    viewMinutes: integer('view_minutes').notNull(),
    tries: integer('tries').notNull().default(0),
    /** open, closed (5 wrong passwords), ended (its time, or the owner) */
    state: text('state').notNull().default('open'),
    endedBy: text('ended_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('vault_links_owner_idx').on(t.ownerId)],
);

/** One sealed detail of one card. Deleted when the link ends. */
export const vaultLinkParts = pgTable(
  'vault_link_parts',
  {
    id: uuid('id').primaryKey(),
    linkId: uuid('link_id').notNull(),
    ownerId: uuid('owner_id').notNull(),
    card: uuid('card').notNull(),
    field: text('field').notNull(),
    blob: text('blob').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('vault_link_parts_field_idx').on(t.linkId, t.card, t.field)],
);

/** A browser that gave the right password: only a hash of its session is kept. */
export const vaultLinkSessions = pgTable(
  'vault_link_sessions',
  {
    id: uuid('id').primaryKey(),
    linkId: uuid('link_id').notNull(),
    ownerId: uuid('owner_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    browser: text('browser').notNull().default(''),
    place: text('place'),
    createdAt: createdAt(),
  },
  (t) => [index('vault_link_sessions_link_idx').on(t.linkId)],
);

/** Who asked to see what, and the owner's answer. Kept 90 days, with no card data; browser and place go with it. */
export const vaultLinkAsks = pgTable(
  'vault_link_asks',
  {
    id: uuid('id').primaryKey(),
    linkId: uuid('link_id').notNull(),
    ownerId: uuid('owner_id').notNull(),
    sessionId: uuid('session_id').notNull(),
    /** null: all cards */
    cards: jsonb('cards').$type<string[] | null>(),
    browser: text('browser').notNull().default(''),
    place: text('place'),
    state: text('state').notNull().default('asking'),
    allowed: jsonb('allowed').$type<{ card: string; field: string }[]>().notNull().default([]),
    shownUntil: ts('shown_until'),
    answeredAt: ts('answered_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('vault_link_asks_owner_idx').on(t.ownerId, t.createdAt)],
);
