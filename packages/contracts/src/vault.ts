import { z } from 'zod';

/**
 * Vault (spec 0004, ADR-0004): the server holds only strings it cannot read. Item contents — title, kind, every field —
 * are inside `blob`; the keys record holds the vault key wrapped by the passphrase and by the recovery key.
 */
export const VAULT_KEYS = 'vault.keys';
export const VAULT_ITEM = 'vault.item';

/** Item kinds live inside the encrypted blob; this is what the apps put there. */
export const VAULT_KINDS = ['login', 'card', 'id', 'apikey', 'recovery', 'note'] as const;

/** One record per person, addressed by their own id. Two atomic strings so concurrent devices can't mix them. */
export const VaultKeysFields = z.object({
  pass: z.string().min(20).max(1500),
  recovery: z.string().min(20).max(800),
});
export type VaultKeysFields = z.infer<typeof VaultKeysFields>;

/** `v1.<nonce>.<ciphertext>` — about 1.4 MB at most (small attachments live inside it). */
export const VaultItemFields = z.object({
  blob: z
    .string()
    .min(20)
    .max(1_400_000)
    .regex(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/),
});
export type VaultItemFields = z.infer<typeof VaultItemFields>;

// ------------------------------------------------------------------ secure links to card details (ADR-0025)

/** how long a link lives, and how long an allowed view shows */
export const LINK_ENDS = ['15m', '1h', '1d'] as const;
export const LINK_VIEW_MINUTES = [2, 5, 15] as const;
/** 'label' (the card's title and last digits) opens with the password; every other field only when allowed */
export const LINK_FIELDS = ['label', 'name', 'number', 'expiry', 'cvv', 'front', 'back'] as const;
export type LinkField = (typeof LINK_FIELDS)[number];
/** an ask is answered within 2 minutes, or it lapses */
export const LINK_ASK_SECONDS = 120;
export const LINK_TRIES = 5;

const viewMinutes = z.union([z.literal(2), z.literal(5), z.literal(15)]);
const sealedBlob = z
  .string()
  .max(1_600_000)
  .regex(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
export const SealedLinkPart = z.object({
  card: z.string().uuid(),
  field: z.enum(LINK_FIELDS),
  blob: sealedBlob,
});
export type SealedLinkPart = z.infer<typeof SealedLinkPart>;

/** Made on the owner's device: only sealed parts, the salt, the check value and times. The link key never comes. */
export const MakeLinkRequest = z.object({
  id: z.string().uuid(),
  salt: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  kdf: z.object({ ops: z.number().int().min(1).max(10), memKiB: z.number().int().min(1024).max(65_536) }),
  check: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  ends: z.enum(LINK_ENDS),
  viewMinutes,
  cardIds: z.array(z.string().uuid()).min(1).max(20),
  /** who it's for, as the owner calls them ("Rohan"); shown only to the owner */
  label: z.string().trim().max(40).default(''),
  /** the text parts; photos follow one request each */
  parts: z.array(SealedLinkPart).max(200),
});
export type MakeLinkRequest = z.infer<typeof MakeLinkRequest>;
export const LinkPartsRequest = z.object({ parts: z.array(SealedLinkPart).min(1).max(4) });
export type LinkPartsRequest = z.infer<typeof LinkPartsRequest>;

/** The owner says yes to some of it (an empty list is no), for a few minutes. */
export const LinkAnswerRequest = z.object({
  allow: z.array(z.object({ card: z.string().uuid(), field: z.enum(LINK_FIELDS) })).max(200),
  minutes: viewMinutes.default(2),
});
export type LinkAnswerRequest = z.infer<typeof LinkAnswerRequest>;

export const LinkOpenRequest = z.object({ check: z.string().max(64) });
export const LinkAskRequest = z.object({
  session: z.string().regex(/^[A-Za-z0-9_-]{20,64}$/),
  /** null: ask for all */
  cards: z.array(z.string().uuid()).max(20).nullable(),
});
export type LinkAskRequest = z.infer<typeof LinkAskRequest>;

export type LinkAskState = 'asking' | 'allowed' | 'denied' | 'lapsed' | 'over';
export interface LinkAskView {
  id: string;
  /** null: all cards */
  cards: string[] | null;
  browser: string;
  place: string | null;
  state: LinkAskState;
  createdAt: string;
  /** until when the allowed pieces show */
  shownUntil: string | null;
  allowed: { card: string; field: LinkField }[];
}
export interface LinkView {
  id: string;
  /** who it's for, as the owner calls them; '' when not said */
  label: string;
  cardIds: string[];
  /** which fields each card has in the link (no contents) */
  fields: { card: string; field: LinkField }[];
  endsAt: string;
  viewMinutes: number;
  state: 'open' | 'closed' | 'ended';
  /** why it ended: its time, "End now", or 5 wrong passwords */
  endedBy: 'time' | 'owner' | 'tries' | null;
  tries: number;
  createdAt: string;
  asks: LinkAskView[];
}

/** What a link's page sees before the password (nothing about the cards). */
export interface LinkMeta {
  salt: string;
  kdf: { ops: number; memKiB: number };
  endsAt: string;
  /** wrong passwords left before the link closes */
  triesLeft: number;
  /** the sender's first name, '' when not set */
  from: string;
}
/** What the other person's page gets with the right password: card labels (sealed) and what could be asked for. */
export interface LinkOpened {
  session: string;
  endsAt: string;
  viewMinutes: number;
  labels: SealedLinkPart[];
  fields: { card: string; field: LinkField }[];
}
export interface LinkAskStatus {
  state: LinkAskState;
  shownUntil: string | null;
  parts: SealedLinkPart[];
}
