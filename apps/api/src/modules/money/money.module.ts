import { Injectable, Module, type OnModuleInit } from '@nestjs/common';
import {
  AccountFields,
  BillFields,
  BudgetFields,
  MONEY_BILL,
  CategoryFields,
  MONEY_ACCOUNT,
  MONEY_IOU,
  IouFields,
  MONEY_BUDGET,
  MONEY_RECURRING,
  RecurringFields,
  MONEY_CATEGORY,
  MONEY_TRANSACTION,
  TransactionFields,
  ExpectedFields,
  MONEY_EXPECTED,
  MONEY_POINT,
  MONEY_POOL,
  MONEY_STABLE,
  PointFields,
  PoolFields,
  StableFields,
  DayFields,
  MONEY_DAY,
  ImportFields,
  MONEY_IMPORT,
  MONEY_GROUP,
  MONEY_PERSON,
  MONEY_PERSON_ENTRY,
  MONEY_HOLD,
  HoldFields,
  PersonEntryFields,
  PersonFields,
  GroupFields,
} from '@orvyn/contracts';
import { mergeSighting } from '@orvyn/money';
import { and, eq, isNull, ne, type SQL } from 'drizzle-orm';
import { type PgColumn, type PgTable } from 'drizzle-orm/pg-core';
import { Rejected, SyncRegistry, type Tx } from '../sync/sync.registry';
import { SyncModule } from '../sync/sync.module';
import { AccessService } from '../access/access.service';
import { ConnectionsModule } from '../connections/connections.module';
import { InboxModule } from '../inbox/inbox.module';
import { AccountsService } from './accounts.service';
import { StandingService } from './standing.service';
import { MailCaptureService } from './mail.service';
import { findRecorded, last4Of, mergeTargetOf } from './sightings';
import { tableEntity } from '../sync/table-entity';
import { MoneyController } from './money.controller';
import {
  moneyAccounts,
  moneyBills,
  moneyBudgets,
  moneyCategories,
  moneyIous,
  moneyRecurring,
  moneyTransactions,
  moneyExpected,
  moneyPoints,
  moneyPools,
  moneyStable,
  moneyDays,
  moneyImports,
  moneyGroups,
  moneyPeople,
  moneyPeopleEntries,
  moneyHolds,
} from './money.schema';
import { PeopleService } from './people.service';
import { StatementsService } from './statements.service';
import { CardsService } from './cards.service';
import { HoldsService } from './holds.service';
import { DaysService } from './days.service';
import { ReviewService } from './review.service';
import { SERVER_DEVICE, serverOrigin, SyncService } from '../sync/sync.service';

type Owned = PgTable & { id: PgColumn; ownerId: PgColumn; deletedAt: PgColumn };

/** A referenced row must be the person's own (rule 5: cross-user access only through sharing objects). */
async function mine(tx: Tx, table: Owned, ownerId: string, id: unknown, what: string) {
  if (typeof id !== 'string') return;
  const [r] = await tx
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, id), eq(table.ownerId, ownerId), isNull(table.deletedAt)) as SQL);
  if (!r) throw new Rejected(`unknown ${what}`);
}

@Injectable()
class MoneyEntities implements OnModuleInit {
  constructor(
    private readonly registry: SyncRegistry,
    private readonly sync: SyncService,
    private readonly access: AccessService,
  ) {}

  /**
   * A payment a device recorded that the server already has (spec 0027 §B): the sighting is merged into the server's
   * row once the device's write is refused as `duplicate` with `existingId`; the device drops its copy and pulls.
   */
  private async sameAsRecorded(tx: Tx, ownerId: string, f: Record<string, unknown>, id: string) {
    if (typeof f.amountMinor !== 'number' || typeof f.occurredAt !== 'string') return;
    const source = typeof f.source === 'string' ? f.source : 'manual';
    const candidate = {
      id,
      source,
      direction: (f.direction as 'debit' | 'credit') ?? 'debit',
      amountMinor: f.amountMinor,
      occurredAt: f.occurredAt,
      refNo: (f.refNo as string | null) ?? null,
      dedupeKey: (f.dedupeKey as string | null) ?? null,
      last4: await last4Of(tx, ownerId, f.accountId),
      merchant: (f.merchant as string) || (f.rawMerchant as string) || null,
      title: (f.title as string) || null,
      seenIn: (f.seenIn as string[] | undefined) ?? [source],
    };
    const existing = await findRecorded(tx, ownerId, candidate);
    if (!existing) return;
    const patch = mergeSighting(mergeTargetOf(existing), {
      source,
      seenIn: candidate.seenIn,
      refNo: candidate.refNo,
      dedupeKey: candidate.dedupeKey,
      rawMerchant: (f.rawMerchant as string) || null,
      merchant: (f.merchant as string) || null,
      accountId: (f.accountId as string | null) ?? null,
      categoryId: (f.categoryId as string | null) ?? null,
      note: (f.note as string) || null,
    });
    throw new Rejected('duplicate', { existingId: existing.id }, async () => {
      if (!Object.keys(patch).length) return;
      const p = await this.access.principal(ownerId);
      if (!p) return;
      await this.sync.pushAsServer(
        { userId: ownerId, deviceId: SERVER_DEVICE, role: p.role, entitlements: p.entitlements },
        [{ entity: MONEY_TRANSACTION, entityId: existing.id, op: 'upsert', fields: { ...patch } }],
      );
    });
  }

  onModuleInit(): void {
    this.registry.register(
      tableEntity({
        name: MONEY_ACCOUNT,
        entitlement: 'money',
        table: moneyAccounts,
        schema: AccountFields,
        timestamps: ['balanceAt'],
        validate: (tx, ownerId, f) => mine(tx, moneyPools, ownerId, f.poolId, 'limit'),
      }),
    );
    // spec 0034 step 2: shared limits, balance points, stable debt, expected money
    this.registry.register(
      tableEntity({ name: MONEY_POOL, entitlement: 'money', table: moneyPools, schema: PoolFields }),
    );
    this.registry.register(
      tableEntity({
        name: MONEY_POINT,
        entitlement: 'money',
        table: moneyPoints,
        schema: PointFields,
        timestamps: ['at'],
        validate: async (tx, ownerId, f) => {
          if ('accountId' in f || 'poolId' in f) {
            const a = typeof f.accountId === 'string';
            const p = typeof f.poolId === 'string';
            if (a === p) throw new Rejected('a figure is for one account or one limit');
          }
          await mine(tx, moneyAccounts, ownerId, f.accountId, 'account');
          await mine(tx, moneyPools, ownerId, f.poolId, 'limit');
        },
      }),
    );
    this.registry.register(
      tableEntity({ name: MONEY_STABLE, entitlement: 'money', table: moneyStable, schema: StableFields }),
    );
    this.registry.register(
      tableEntity({
        name: MONEY_EXPECTED,
        entitlement: 'money',
        table: moneyExpected,
        schema: ExpectedFields,
        timestamps: ['doneAt'],
        validate: (tx, ownerId, f) => mine(tx, moneyTransactions, ownerId, f.txId, 'payment'),
      }),
    );
    // a statement brought in (spec 0034 §7): only the server writes one
    this.registry.register(
      tableEntity({
        name: MONEY_IMPORT,
        entitlement: 'money',
        table: moneyImports,
        schema: ImportFields,
        timestamps: ['broughtInAt', 'undoUntil'],
        validate: async () => {
          if (!serverOrigin.getStore()) throw new Rejected('imports are written by the server');
        },
      }),
    );
    // cash taken from a card (spec 0034 §5): the server writes it when the person says yes
    this.registry.register(
      tableEntity({
        name: MONEY_GROUP,
        entitlement: 'money',
        table: moneyGroups,
        schema: GroupFields,
        timestamps: ['chargedAt'],
        validate: async () => {
          if (!serverOrigin.getStore()) throw new Rejected('cash groups are written by the server');
        },
      }),
    );
    // a day kept (spec 0034 §8): only the server writes one
    this.registry.register(
      tableEntity({
        name: MONEY_DAY,
        entitlement: 'money',
        table: moneyDays,
        schema: DayFields,
        timestamps: ['correctedAt'],
        validate: async () => {
          if (!serverOrigin.getStore()) throw new Rejected('days are written by the server');
        },
      }),
    );
    this.registry.register(
      tableEntity({
        name: MONEY_IOU,
        entitlement: 'money',
        table: moneyIous,
        schema: IouFields,
        timestamps: ['settledAt', 'startedAt'],
      }),
    );
    this.registry.register(
      tableEntity({
        name: MONEY_CATEGORY,
        entitlement: 'money',
        table: moneyCategories,
        schema: CategoryFields,
      }),
    );
    this.registry.register(
      tableEntity({
        name: MONEY_BUDGET,
        entitlement: 'money',
        table: moneyBudgets,
        schema: BudgetFields,
        validate: (tx, ownerId, f) => mine(tx, moneyCategories, ownerId, f.categoryId, 'category'),
      }),
    );
    // Repeating entries and bills are removed (spec 0034 §10). Their tables stay one release, synced as they are so
    // older apps don't fail, and are in the export; nothing reads them. Dropped in the next release.
    this.registry.register(
      tableEntity({
        name: MONEY_RECURRING,
        entitlement: 'money',
        table: moneyRecurring,
        schema: RecurringFields,
        validate: async (tx, ownerId, f) => {
          await mine(tx, moneyCategories, ownerId, f.categoryId, 'category');
          await mine(tx, moneyAccounts, ownerId, f.accountId, 'account');
          if (!serverOrigin.getStore() && 'lastRunOn' in f && f.lastRunOn !== null)
            throw new Rejected('lastRunOn is the server’s');
          if (typeof f.rrule === 'string' && !/^(RRULE:)?FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)\b/i.test(f.rrule))
            throw new Rejected('not a repeat rule');
        },
      }),
    );
    this.registry.register(
      tableEntity({
        name: MONEY_TRANSACTION,
        entitlement: 'money',
        table: moneyTransactions,
        schema: TransactionFields,
        timestamps: ['occurredAt'],
        validate: async (tx, ownerId, f, id, isNew) => {
          await mine(tx, moneyCategories, ownerId, f.categoryId, 'category');
          await mine(tx, moneyAccounts, ownerId, f.accountId, 'account');
          await mine(tx, moneyAccounts, ownerId, f.toAccountId, 'account');
          await mine(tx, moneyIous, ownerId, f.iouId, 'debt');
          await mine(tx, moneyTransactions, ownerId, f.refundOf, 'payment');
          if (isNew) {
            // where it was seen: at least where it came from (spec 0027 §B)
            const src = typeof f.source === 'string' ? f.source : 'manual';
            const seen = Array.isArray(f.seenIn) ? (f.seenIn as string[]) : [];
            if (!seen.includes(src)) f.seenIn = [src, ...seen];
            // the server's own capture (mail, recurring) matched before writing
            if (!serverOrigin.getStore()) await this.sameAsRecorded(tx, ownerId, f, id);
          }
          if (typeof f.dedupeKey === 'string') {
            const [dup] = await tx
              .select({ id: moneyTransactions.id })
              .from(moneyTransactions)
              .where(
                and(
                  eq(moneyTransactions.ownerId, ownerId),
                  eq(moneyTransactions.dedupeKey, f.dedupeKey),
                  isNull(moneyTransactions.deletedAt),
                  ne(moneyTransactions.id, id),
                ),
              );
            if (dup) throw new Rejected('duplicate', { existingId: dup.id }); // already recorded (AC2)
          }
        },
      }),
    );
    this.registry.register(
      tableEntity({
        name: MONEY_BILL,
        entitlement: 'money',
        table: moneyBills,
        schema: BillFields,
        validate: async (tx, ownerId, f) => {
          await mine(tx, moneyAccounts, ownerId, f.accountId, 'account');
          await mine(tx, moneyTransactions, ownerId, f.paidTxId, 'payment');
        },
      }),
    );
    // money with people (spec 0035 §3): anyone can write people; IPO's entries are the server's alone
    this.registry.register(
      tableEntity({ name: MONEY_PERSON, entitlement: 'money', table: moneyPeople, schema: PersonFields }),
    );
    const isIpo = async (tx: Tx, ownerId: string, id: string) => {
      const [r] = await tx
        .select({ tag: moneyPeopleEntries.tag })
        .from(moneyPeopleEntries)
        .where(and(eq(moneyPeopleEntries.id, id), eq(moneyPeopleEntries.ownerId, ownerId)));
      return r?.tag === 'ipo';
    };
    const entries = tableEntity({
      name: MONEY_PERSON_ENTRY,
      entitlement: 'money',
      table: moneyPeopleEntries,
      schema: PersonEntryFields,
      timestamps: ['on'],
      validate: async (tx, ownerId, f, id, isNew) => {
        await mine(tx, moneyPeople, ownerId, f.personId, 'person');
        await mine(tx, moneyPeople, ownerId, f.forPersonId, 'person');
        await mine(tx, moneyTransactions, ownerId, f.txId, 'payment');
        if (serverOrigin.getStore()) return;
        if (f.tag === 'ipo' || f.ipoEntryId || (!isNew && (await isIpo(tx, ownerId, id))))
          throw new Rejected('IPO entries are written by IPO');
      },
    });
    // money blocked for an IPO (spec 0035 §6): the phone writes it from the bank's SMS; IPO says which IPO it is
    this.registry.register(
      tableEntity({
        name: MONEY_HOLD,
        entitlement: 'money',
        table: moneyHolds,
        schema: HoldFields,
        timestamps: ['at', 'endedAt'],
        validate: (tx, ownerId, f) => mine(tx, moneyAccounts, ownerId, f.accountId, 'account'),
      }),
    );
    this.registry.register({
      ...entries,
      async remove(tx, ownerId, id) {
        if (!serverOrigin.getStore() && (await isIpo(tx, ownerId, id)))
          throw new Rejected('IPO entries are written by IPO');
        return entries.remove(tx, ownerId, id);
      },
    });
  }
}

@Module({
  imports: [SyncModule, ConnectionsModule, InboxModule],
  providers: [
    StandingService,
    DaysService,
    StatementsService,
    CardsService,
    MoneyEntities,
    AccountsService,
    ReviewService,
    PeopleService,
    HoldsService,
    MailCaptureService,
  ],
  controllers: [MoneyController],
  exports: [
    ReviewService,
    AccountsService,
    StandingService,
    DaysService,
    PeopleService,
    CardsService,
    HoldsService,
  ],
})
export class MoneyModule {}
