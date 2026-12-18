import { matchPayment, type MergeTarget, type Sighting2 } from '@orvyn/money';
import { and, eq, gte, isNull, lte, ne, type SQL } from 'drizzle-orm';
import { type Db } from '../../db/db.module';
import { moneyAccounts, moneyTransactions } from './money.schema';

/** The widest window a pair of sightings can be apart (a recurring add: ± 3 days), plus a margin. */
const AROUND_MS = 3 * 86_400_000 + 3_600_000;

export type TxRow = typeof moneyTransactions.$inferSelect;

/** A recorded payment as `matchPayment` reads it (with its account's last digits). */
export function sightingOf(t: TxRow, last4: string | null): Sighting2 {
  return {
    id: t.id,
    source: t.source,
    direction: t.direction as 'debit' | 'credit',
    amountMinor: t.amountMinor,
    occurredAt: t.occurredAt.toISOString(),
    refNo: t.refNo,
    dedupeKey: t.dedupeKey,
    last4,
    merchant: t.merchant || t.rawMerchant,
    title: t.title,
    seenIn: t.seenIn,
  };
}

export const mergeTargetOf = (t: TxRow): MergeTarget => ({
  source: t.source,
  seenIn: t.seenIn,
  refNo: t.refNo,
  dedupeKey: t.dedupeKey,
  rawMerchant: t.rawMerchant,
  merchant: t.merchant,
  accountId: t.accountId,
  categoryId: t.categoryId,
  note: t.note,
  reviewed: t.reviewed,
});

/** The person's live payments around an instant (owner-scoped), each with its account's last digits. */
export async function paymentsAround(
  db: Db,
  ownerId: string,
  at: Date,
  excludeId?: string,
): Promise<{ row: TxRow; sighting: Sighting2 }[]> {
  const rows = await db
    .select({ t: moneyTransactions, last4: moneyAccounts.last4 })
    .from(moneyTransactions)
    .leftJoin(
      moneyAccounts,
      and(eq(moneyAccounts.id, moneyTransactions.accountId), eq(moneyAccounts.ownerId, ownerId)),
    )
    .where(
      and(
        eq(moneyTransactions.ownerId, ownerId),
        isNull(moneyTransactions.deletedAt),
        gte(moneyTransactions.occurredAt, new Date(at.getTime() - AROUND_MS)),
        lte(moneyTransactions.occurredAt, new Date(at.getTime() + AROUND_MS)),
        ...(excludeId ? [ne(moneyTransactions.id, excludeId)] : []),
      ) as SQL,
    )
    .limit(500);
  return rows.map((r) => ({ row: r.t, sighting: sightingOf(r.t, r.last4) }));
}

/** The last digits of one of the person's accounts. */
export async function last4Of(db: Db, ownerId: string, accountId: unknown): Promise<string | null> {
  if (typeof accountId !== 'string') return null;
  const [a] = await db
    .select({ last4: moneyAccounts.last4 })
    .from(moneyAccounts)
    .where(and(eq(moneyAccounts.id, accountId), eq(moneyAccounts.ownerId, ownerId)));
  return a?.last4 ?? null;
}

/** The recorded payment a new sighting is, if any (spec 0027 §B). */
export async function findRecorded(db: Db, ownerId: string, candidate: Sighting2): Promise<TxRow | null> {
  const recent = await paymentsAround(db, ownerId, new Date(candidate.occurredAt), candidate.id);
  const m = matchPayment(
    candidate,
    recent.map((r) => r.sighting),
  );
  return m ? (recent.find((r) => r.row.id === m.id)?.row ?? null) : null;
}
