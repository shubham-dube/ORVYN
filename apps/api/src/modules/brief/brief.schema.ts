import type { BriefSettings, BriefView, HomeSettings } from '@orvyn/contracts';
import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, updatedAt } from '../../db/columns';

/** The Brief (spec 0009). Server-side only; every query is the person's own. */
export const briefSettings = pgTable('brief_settings', {
  ownerId: uuid('owner_id').primaryKey(),
  settings: jsonb('settings').$type<BriefSettings>().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** One Brief a day per person: what it said, and when it was sent. */
export const briefs = pgTable(
  'briefs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    day: text('day').notNull(),
    content: jsonb('content').$type<BriefView>().notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('briefs_owner_day_uq').on(t.ownerId, t.day)],
);

/** Nudges sent: the daily cap counts these, and a reason is never nudged twice. */
export const briefNudges = pgTable(
  'brief_nudges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    day: text('day').notNull(),
    kind: text('kind').notNull(),
    reason: text('reason').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('brief_nudges_reason_uq').on(t.ownerId, t.reason),
    index('brief_nudges_day_idx').on(t.ownerId, t.day),
  ],
);

/** Home (spec 0029): a Needs-you item snoozed or dismissed, per person (kept 30 days). */
export const homeItemState = pgTable(
  'home_item_state',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    itemId: text('item_id').notNull(),
    snoozedUntil: timestamp('snoozed_until', { withTimezone: true }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('home_item_state_owner_item_uq').on(t.ownerId, t.itemId)],
);

/** Home's own settings (spec 0029): card order and hidden cards, the weather's place, the evening switch time. */
export const homeSettings = pgTable('home_settings', {
  ownerId: uuid('owner_id').primaryKey(),
  cards: jsonb('cards').$type<HomeSettings['cards']>().notNull(),
  place: jsonb('place').$type<HomeSettings['place']>(),
  eveningAt: text('evening_at').notNull().default('18:00'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** A closed day (spec 0038 §3): what was picked for the next one. */
export const homeDays = pgTable(
  'home_days',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    day: text('day').notNull(),
    picks: jsonb('picks').$type<string[]>().notNull().default([]),
    closedAt: timestamp('closed_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('home_days_owner_day_uq').on(t.ownerId, t.day)],
);
