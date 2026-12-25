import type { ApplyMailKind, ApplyNeed, ApplyPlatform, ApplySettings, ApplyState } from '@orvyn/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, ts, updatedAt } from '../../db/columns';
import { users } from '../auth/auth.schema';

const owner = () =>
  uuid('owner_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

/** One press of Start: which links came together, and whether the Vault may sign in for them. */
export const applyBatches = pgTable(
  'apply_batches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: owner(),
    links: integer('links').notNull(),
    signIn: boolean('sign_in').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('apply_batches_owner_idx').on(t.ownerId, t.createdAt)],
);

/** One job link and where it stands (spec 0036). What was asked and written is one blob, sealed per person. */
export const applyApplications = pgTable(
  'apply_applications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: owner(),
    batchId: uuid('batch_id').references(() => applyBatches.id, { onDelete: 'set null' }),
    url: text('url').notNull(),
    /** the same job, whatever tracking words the link had */
    key: text('key').notNull(),
    platform: text('platform').$type<ApplyPlatform>().notNull(),
    company: text('company').notNull().default(''),
    role: text('role').notNull().default(''),
    location: text('location').notNull().default(''),
    country: text('country').notNull().default(''),
    state: text('state').$type<ApplyState>().notNull().default('queued'),
    need: text('need').$type<ApplyNeed>(),
    reason: text('reason').notNull().default(''),
    step: text('step').notNull().default(''),
    /** open questions now; asked in all; answers I corrected */
    questions: integer('questions').notNull().default(0),
    asked: integer('asked').notNull().default(0),
    changed: integer('changed').notNull().default(0),
    aiLong: integer('ai_long').notNull().default(0),
    aiShort: integer('ai_short').notNull().default(0),
    aiUsd: doublePrecision('ai_usd').notNull().default(0),
    mySeconds: integer('my_seconds').notNull().default(0),
    stops: jsonb('stops')
      .$type<ApplyNeed[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    sealed: text('sealed').notNull(),
    signIn: boolean('sign_in').notNull().default(true),
    startedAt: ts('started_at'),
    /** who pressed Submit: me, or my rules */
    sentBy: text('sent_by').$type<'me' | 'rules'>(),
    sendAt: ts('send_at'),
    /** the one permit was used: Submit is never pressed again */
    permitAt: ts('permit_at'),
    confirmed: boolean('confirmed').notNull().default(false),
    submittedAt: ts('submitted_at'),
    leaseBy: text('lease_by'),
    leaseUntil: ts('lease_until'),
    reply: text('reply').$type<ApplyMailKind>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('apply_applications_owner_state_idx').on(t.ownerId, t.state),
    uniqueIndex('apply_applications_owner_key_idx').on(t.ownerId, t.key),
  ],
);

/** What I answered before (question, answer, where it holds), sealed. */
export const applyAnswers = pgTable(
  'apply_answers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: owner(),
    sealed: text('sealed').notNull(),
    uses: integer('uses').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('apply_answers_owner_idx').on(t.ownerId, t.updatedAt)],
);

/** The master .md, preferences and resumes, as one blob sealed per person. The facts read from it live in `fill`. */
export const applyProfiles = pgTable('apply_profiles', {
  ownerId: uuid('owner_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  sealed: text('sealed').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const applySettings = pgTable('apply_settings', {
  ownerId: uuid('owner_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  data: jsonb('data').$type<Partial<ApplySettings>>().notNull(),
  /** when a Chrome of mine last asked for work */
  chromeAt: ts('chrome_at'),
  /** the last day (my clock) the evening summary was sent for */
  dayTold: text('day_told'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Mail from employers (ADR-0032): what it is and one line, never the mail itself. */
export const applyMails = pgTable(
  'apply_mails',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: owner(),
    /** the mailbox's own id for it: read once */
    messageId: text('message_id').notNull(),
    applicationId: uuid('application_id').references(() => applyApplications.id, { onDelete: 'set null' }),
    kind: text('kind').$type<ApplyMailKind>().notNull(),
    /** not about a job: remembered only so it is not read again */
    hidden: boolean('hidden').notNull().default(false),
    company: text('company').notNull().default(''),
    /** { subject, from, line, link }, sealed */
    sealed: text('sealed'),
    whenAt: ts('when_at'),
    at: ts('at').notNull(),
    seen: boolean('seen').notNull().default(false),
    taskId: uuid('task_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('apply_mails_owner_message_idx').on(t.ownerId, t.messageId),
    index('apply_mails_owner_at_idx').on(t.ownerId, t.at),
  ],
);
