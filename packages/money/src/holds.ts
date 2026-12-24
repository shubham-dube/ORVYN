import { institutionOf } from './accounts';
import { amountOf, last4Of } from './parse';

/**
 * Money blocked for an IPO, read from the bank's SMS (spec 0035 §6): an ASBA block or a UPI mandate, its release when
 * nothing is allotted, and the debit when something is. Rules only — no AI — and only messages that say IPO or ASBA:
 * a hotel's card pre-authorisation or a Netflix autopay mandate is not one. The Dart reader in
 * apps/mobile/lib/money/holds.dart implements the same rules against the same fixtures (fixtures/holds.json).
 */
export interface HoldMessage {
  kind: 'block' | 'release' | 'debit';
  amountMinor: number;
  last4: string | null;
  institution: string | null;
  /** the company as the bank wrote it ("NEXA LTD"), or '' */
  label: string;
}

const NOT = /\bOTP\b|one[- ]time password|verification code|\bdo not share\b|\bdeclined\b|\bfailed\b/i;
const COMPANY =
  /([A-Z][A-Za-z0-9&.'-]*(?:\s+[A-Z][A-Za-z0-9&.'-]*)*?\s+(?:LTD|LIMITED|Ltd|Limited))(?![A-Za-z])/;

/** The company a message names: capitalised words ending in Ltd or Limited, without a leading "IPO" or "ASBA". */
export function companyOf(t: string): string {
  const m = COMPANY.exec(t);
  if (!m) return '';
  return m[1]!.replace(/^(?:(?:IPO|ASBA|UPI|NSE|BSE)\s+)+/, '').trim();
}

export function readHold(text: string): HoldMessage | null {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!/\bIPO\b|\bASBA\b/i.test(t) || NOT.test(t)) return null;
  const amountMinor = amountOf(t);
  if (!amountMinor) return null;
  let kind: HoldMessage['kind'] | null = null;
  if (/\bun-?blocked\b|\breleased\b|\brevoked\b/i.test(t)) kind = 'release';
  else if (/\bblocked\b|\bmandate\b.*\b(?:created|approved|accepted|successful)\b/i.test(t)) kind = 'block';
  else if (/\bdebited\b/i.test(t)) kind = 'debit';
  if (!kind) return null;
  return { kind, amountMinor, last4: last4Of(t), institution: institutionOf(t), label: companyOf(t) };
}

/** How close a label the bank wrote is to an IPO's name: 1 = same words, 0 = nothing in common. */
export function labelScore(label: string, name: string): number {
  const words = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9 ]/g, ' ')
        .split(/\s+/)
        .filter((w) => w && !['ltd', 'limited', 'ipo', 'the', 'and', 'india', 'sme'].includes(w)),
    );
  const a = words(label);
  const b = words(name);
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const w of a) if (b.has(w)) common++;
  return common / Math.min(a.size, b.size);
}
