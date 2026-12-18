import { merchantKey } from './review';

/**
 * One payment, many sightings (spec 0027 §B). The bank SMS, the UPI app's notification, the alert mail, a statement
 * row, a recurring "add" and a hand-typed entry for the same payment must end up as one row. `matchPayment` decides
 * whether a new sighting is a payment already recorded; `mergeSighting` says what the recorded row gains.
 * The Dart port (apps/mobile/lib/money/match.dart) is tested against the same fixtures (fixtures/match.json).
 */
export interface Sighting2 {
  id: string;
  /** a TX_SOURCES value ('sms', 'notification', 'email', 'statement', 'recurring', 'manual', …) */
  source: string;
  direction: 'debit' | 'credit';
  amountMinor: number;
  occurredAt: string;
  /** UPI / RRN / UTR reference */
  refNo?: string | null;
  /** `ref:<refNo>` or an import key */
  dedupeKey?: string | null;
  /** the account's last digits, when the sighting knows them */
  last4?: string | null;
  merchant?: string | null;
  /** a recurring row's title */
  title?: string | null;
  /** sources this row already absorbed */
  seenIn?: string[] | null;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const CAPTURED = new Set(['sms', 'notification', 'email', 'statement']);
const BY_HAND = new Set(['manual', 'drop', 'receipt', 'voice', 'assistant']);

const refOf = (s: Sighting2): string | null =>
  s.refNo?.trim() || (s.dedupeKey?.startsWith('ref:') ? s.dedupeKey.slice(4) : null) || null;

/** How far apart in time two sightings of one payment can be, by the kinds of source; null = never the same. */
export function matchWindowMs(a: string, b: string): number | null {
  const pair = new Set([a, b]);
  if (pair.has('recurring')) return 3 * 24 * HOUR;
  if (pair.has('statement')) return 36 * HOUR;
  if (pair.has('email')) return 6 * HOUR;
  if ((BY_HAND.has(a) && CAPTURED.has(b)) || (BY_HAND.has(b) && CAPTURED.has(a))) return 2 * HOUR;
  if (pair.has('sms') && pair.has('notification')) return 10 * MIN;
  return null;
}

/** Loosely the same payee: one key holds the other, or they share a word of 3+ letters. */
function looselySame(a: string, b: string): boolean {
  const x = merchantKey(a);
  const y = merchantKey(b);
  if (!x || !y) return false;
  if (x.includes(y) || y.includes(x)) return true;
  const ws = new Set(x.split(' ').filter((w) => w.length >= 3));
  return y.split(' ').some((w) => w.length >= 3 && ws.has(w));
}

const sourcesOf = (s: Sighting2) => new Set([s.source, ...(s.seenIn ?? [])]);

/**
 * The recorded payment this sighting is, or null. Same direction, then:
 *  1. both have a reference: equal → the same; different → never;
 *  2. the same amount (within 2 % against a recurring add), the same last 4 when both know it, and within the
 *     window for the pair of sources (a recurring add also needs the payee to match loosely);
 *  3. the closest in time wins; a row that already absorbed a sighting from this source is skipped.
 */
export function matchPayment(candidate: Sighting2, recent: Sighting2[]): { id: string } | null {
  const at = Date.parse(candidate.occurredAt);
  const cRef = refOf(candidate);
  let best: { id: string; gap: number } | null = null;
  for (const r of recent) {
    if (r.id === candidate.id || r.direction !== candidate.direction) continue;
    const rRef = refOf(r);
    if (cRef && rRef) {
      if (cRef === rRef) return { id: r.id };
      continue;
    }
    if (candidate.dedupeKey && r.dedupeKey && candidate.dedupeKey === r.dedupeKey) return { id: r.id };
    if (sourcesOf(r).has(candidate.source)) continue;
    const recurring = candidate.source === 'recurring' || r.source === 'recurring';
    const amountOk = recurring
      ? Math.abs(r.amountMinor - candidate.amountMinor) <=
        Math.max(r.amountMinor, candidate.amountMinor) * 0.02
      : r.amountMinor === candidate.amountMinor;
    if (!amountOk) continue;
    if (candidate.last4 && r.last4 && candidate.last4 !== r.last4) continue;
    // the row carries the time of its first sighting, so its own source sets the window
    const window = matchWindowMs(candidate.source, r.source);
    if (window === null) continue;
    const gap = Math.abs(Date.parse(r.occurredAt) - at);
    if (Number.isNaN(gap) || gap > window) continue;
    if (recurring) {
      const names = (s: Sighting2) => [s.merchant, s.title].filter((x): x is string => !!x?.trim());
      if (!names(candidate).some((a) => names(r).some((b) => looselySame(a, b)))) continue;
    }
    if (!best || gap < best.gap) best = { id: r.id, gap };
  }
  return best ? { id: best.id } : null;
}

export interface MergeTarget {
  source: string;
  seenIn?: string[] | null;
  refNo?: string | null;
  dedupeKey?: string | null;
  rawMerchant?: string | null;
  merchant?: string | null;
  accountId?: string | null;
  categoryId?: string | null;
  note?: string | null;
  reviewed?: boolean;
}

export interface MergePatch {
  seenIn?: string[];
  refNo?: string;
  dedupeKey?: string;
  rawMerchant?: string;
  merchant?: string;
  accountId?: string;
  categoryId?: string;
  note?: string;
}

/**
 * What the recorded row gains from another sighting of it: the source in `seenIn`, and the reference, key, raw
 * merchant and account it lacked. A category or note is only filled on a row nobody has looked at yet — what the
 * person chose is never overwritten. Only changed fields are in the patch ({} = nothing to write).
 */
export function mergeSighting(existing: MergeTarget, candidate: MergeTarget): MergePatch {
  const patch: MergePatch = {};
  const had = existing.seenIn?.length ? existing.seenIn : [existing.source];
  const seen = [...new Set([...had, existing.source, ...(candidate.seenIn ?? []), candidate.source])];
  const before = existing.seenIn ?? [];
  if (seen.length !== before.length || seen.some((s) => !before.includes(s))) patch.seenIn = seen;
  if (!existing.refNo && candidate.refNo) patch.refNo = candidate.refNo;
  if (!existing.dedupeKey && candidate.dedupeKey) patch.dedupeKey = candidate.dedupeKey;
  if (!existing.rawMerchant && candidate.rawMerchant) patch.rawMerchant = candidate.rawMerchant;
  if (!existing.merchant && candidate.merchant) patch.merchant = candidate.merchant;
  if (!existing.accountId && candidate.accountId) patch.accountId = candidate.accountId;
  if (existing.reviewed !== true) {
    if (!existing.categoryId && candidate.categoryId) patch.categoryId = candidate.categoryId;
    if (!existing.note && candidate.note) patch.note = candidate.note;
  }
  return patch;
}
