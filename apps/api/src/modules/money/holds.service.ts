import { Inject, Injectable } from '@nestjs/common';
import { MONEY_HOLD } from '@orvyn/contracts';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DB, type Db } from '../../db/db.module';
import { AccessService } from '../access/access.service';
import { SERVER_DEVICE, SyncService } from '../sync/sync.service';
import { moneyAccounts, moneyHolds } from './money.schema';

export type Hold = typeof moneyHolds.$inferSelect & { accountName: string | null; last4: string | null };

/**
 * Money blocked in an account for an IPO bid (spec 0035 §6). The phone writes these from the bank's SMS; IPO reads them
 * and says which IPO each one is for. Still my money, but not free until released or used. Owner-scoped.
 */
@Injectable()
export class HoldsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly sync: SyncService,
    private readonly access: AccessService,
  ) {}

  async list(ownerId: string, ids?: string[]): Promise<Hold[]> {
    const rows = await this.db
      .select()
      .from(moneyHolds)
      .where(
        and(
          eq(moneyHolds.ownerId, ownerId),
          isNull(moneyHolds.deletedAt),
          ...(ids
            ? [inArray(moneyHolds.id, ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])]
            : []),
        ),
      );
    const accIds = [...new Set(rows.map((r) => r.accountId).filter((x): x is string => !!x))];
    const accounts = accIds.length
      ? await this.db
          .select({ id: moneyAccounts.id, name: moneyAccounts.name, last4: moneyAccounts.last4 })
          .from(moneyAccounts)
          .where(and(eq(moneyAccounts.ownerId, ownerId), inArray(moneyAccounts.id, accIds)))
      : [];
    return rows.map((r) => {
      const a = accounts.find((x) => x.id === r.accountId);
      return { ...r, accountName: a?.name ?? null, last4: a?.last4 ?? r.accountHint?.last4 ?? null };
    });
  }

  async get(ownerId: string, id: string): Promise<Hold | null> {
    return (await this.list(ownerId, [id]))[0] ?? null;
  }

  /** IPO says which IPO it is for (or none). */
  async setIssue(ownerId: string, id: string, issueId: string | null): Promise<boolean> {
    const p = await this.access.principal(ownerId);
    if (!p) return false;
    const r = await this.sync.pushAsServer(
      { userId: ownerId, deviceId: SERVER_DEVICE, role: p.role, entitlements: p.entitlements },
      [{ entity: MONEY_HOLD, entityId: id, op: 'upsert', fields: { issueId } }],
    );
    return r.rejected.length === 0;
  }
}
