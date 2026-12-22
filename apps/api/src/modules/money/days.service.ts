import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  type DayFields,
  MONEY_DAY,
  MONEY_POINT,
  MONEY_STABLE,
  type SheetImport,
  type SheetImportResult,
} from '@orvyn/contracts';
import { type DayFigures, dayFigures } from '@orvyn/money';
import { instantAt, wallIn } from '@orvyn/today-parse';
import { Queue, Worker } from 'bullmq';
import { and, eq, gte, isNull } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from '../../db/db.module';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.decorators';
import { SERVER_DEVICE, serverOrigin, type SyncApplied, SyncService } from '../sync/sync.service';
import { todaySettings } from '../today/today.schema';
import { moneyAccounts, moneyDays } from './money.schema';
import { StandingService } from './standing.service';

const QUEUE = 'money-days';
const pad = (n: number) => String(n).padStart(2, '0');
/** how far back the night looks for days an import or an edit changed */
const CORRECT_DAYS = 35;
const CHUNK = 200;
type DayWrite = Partial<Omit<DayFields, 'known' | 'corrected'>> & {
  day: string;
  known?: DayFigures;
  corrected?: DayFigures;
};

/** A deterministic id, so the same thing written twice is one row. */
const idOf = (s: string) => {
  const h = createHash('sha256').update(s).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
/** The same figures written the same way: Postgres keeps jsonb keys in its own order. */
const same = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(
          Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
        )
      : x,
  );
const nextDay = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * Every day, kept (spec 0034 §8). At 23:55 in the person's time zone, and soon after they tell figures (Check balances),
 * the day's picture is written: "as known that night", which never changes once the day is over, and "corrected",
 * worked out again when a later import or edit changes it. It is written here, so a day is kept with no phone, no
 * internet and no SMS. Owner-scoped throughout.
 */
@Injectable()
export class DaysService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('money.days');
  private queue?: Queue;
  private worker?: Worker;
  private readonly waiting = new Map<string, NodeJS.Timeout>();
  now: () => number = Date.now;
  /** how long after the last figure told the day is written again (Check balances saves several at once) */
  checkDelayMs = 5_000;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly sync: SyncService,
    private readonly access: AccessService,
    private readonly standing: StandingService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.env.PROCESS_ROLE === 'api') return;
    const connection = { url: this.env.REDIS_URL };
    this.queue = new Queue(QUEUE, {
      connection,
      defaultJobOptions: { removeOnComplete: 50, removeOnFail: 100 },
    });
    this.worker = new Worker(QUEUE, () => this.tick(), { connection, concurrency: 1 });
    this.worker.on('failed', (j, e) => this.log.warn(`job ${j?.id} failed: ${e.message}`));
    // every 5 minutes: each person's day is written between 23:55 and midnight their time
    await this.queue
      .upsertJobScheduler('money-days-tick', { every: 5 * 60_000 }, { name: 'tick', data: {} })
      .catch((e: Error) => this.log.warn(`scheduler: ${e.message}`));
  }

  async onModuleDestroy(): Promise<void> {
    for (const t of this.waiting.values()) clearTimeout(t);
    await this.worker?.close();
    await this.queue?.close();
  }

  // ------------------------------------------------------------------ the person's clock

  private async tz(ownerId: string) {
    const [s] = await this.db
      .select({ tz: todaySettings.timeZone })
      .from(todaySettings)
      .where(eq(todaySettings.ownerId, ownerId));
    return s?.tz ?? 'Asia/Kolkata';
  }

  /** The person's clock: today, now, which day a moment falls on, a day's last moment. */
  async clockOf(ownerId: string) {
    return this.clock(await this.tz(ownerId));
  }

  private clock(tz: string) {
    const memo = new Map<string, string>();
    const dayOf = (iso: string) => {
      let d = memo.get(iso);
      if (!d) {
        const w = wallIn(new Date(iso), tz);
        d = `${w.y}-${pad(w.m)}-${pad(w.d)}`;
        memo.set(iso, d);
      }
      return d;
    };
    /** the last moment of a day, the person's time */
    const endOf = (day: string) => {
      const [y, m, d] = day.split('-').map(Number) as [number, number, number];
      return new Date(instantAt(y, m, d + 1, 0, 0, tz).getTime() - 1);
    };
    const now = new Date(this.now());
    const w = wallIn(now, tz);
    return { tz, now, today: dayOf(now.toISOString()), hhmm: `${pad(w.h)}:${pad(w.mi)}`, dayOf, endOf };
  }

  private async auth(ownerId: string): Promise<AuthContext | null> {
    const p = await this.access.principal(ownerId);
    if (!p || p.disabled || !p.entitlements.has('money')) return null;
    return { userId: ownerId, deviceId: SERVER_DEVICE, role: p.role, entitlements: p.entitlements };
  }

  private async rows(ownerId: string, from?: string) {
    return this.db
      .select()
      .from(moneyDays)
      .where(
        and(
          eq(moneyDays.ownerId, ownerId),
          isNull(moneyDays.deletedAt),
          from ? gte(moneyDays.day, from) : undefined,
        ),
      );
  }

  private async write(auth: AuthContext, days: DayWrite[]) {
    for (let i = 0; i < days.length; i += CHUNK)
      await this.sync.pushAsServer(
        auth,
        days.slice(i, i + CHUNK).map(({ day, ...fields }) => ({
          entity: MONEY_DAY,
          entityId: idOf(`${auth.userId}|day|${day}`),
          op: 'upsert' as const,
          fields: { day, ...fields },
        })),
      );
  }

  // ------------------------------------------------------------------ writing a day

  /**
   * Today as it stands now. Until the day is over both versions are rewritten; the night's snapshot is its last word.
   * Returns the figures, or null when the person has no Money.
   */
  async snapshot(ownerId: string, via: 'night' | 'check' = 'night'): Promise<DayFigures | null> {
    const auth = await this.auth(ownerId);
    if (!auth) return null;
    const c = this.clock(await this.tz(ownerId));
    const input = await this.standing.inputs(ownerId, { allTxs: true });
    const f = dayFigures({ ...input, asOf: c.now.toISOString() }, c.today, c.dayOf);
    const [had] = (await this.rows(ownerId, c.today)).filter((r) => r.day === c.today);
    // a day the spreadsheet filled keeps saying so; the night beats a check
    const keep = had?.via === 'night' && via === 'check' ? 'night' : via;
    await this.write(auth, [
      { day: c.today, known: f, corrected: f, correctedAt: null, via: had?.via === 'sheet' ? 'sheet' : keep },
    ]);
    return f;
  }

  /**
   * Work out again every kept day from `from` (default: the last 35) up to yesterday, and every missing day since the
   * first one kept. "As known" is never touched; a day whose figures moved says when.
   */
  async correct(ownerId: string, from?: string): Promise<number> {
    const auth = await this.auth(ownerId);
    if (!auth) return 0;
    const c = this.clock(await this.tz(ownerId));
    const since =
      from ??
      new Date(Date.parse(`${c.today}T00:00:00Z`) - CORRECT_DAYS * 86_400_000).toISOString().slice(0, 10);
    const kept = new Map((await this.rows(ownerId)).map((r) => [r.day, r]));
    if (!kept.size) return 0;
    const first = [...kept.keys()].sort()[0]!;
    const input = await this.standing.inputs(ownerId, { allTxs: true });
    const out: DayWrite[] = [];
    for (let day = since < first ? first : since; day < c.today; day = nextDay(day)) {
      const f = dayFigures({ ...input, asOf: c.endOf(day).toISOString() }, day, c.dayOf);
      const had = kept.get(day);
      if (!had) out.push({ day, known: f, corrected: f, correctedAt: null, via: 'night' });
      else if (same(had.corrected) !== same(f))
        out.push({ day, corrected: f, correctedAt: c.now.toISOString() });
    }
    await this.write(auth, out);
    return out.length;
  }

  /** The 5-minute job: the day of everyone whose clock reads 23:55 or later, and any day missed while we were down. */
  async tick(): Promise<number> {
    const owners = await this.db
      .selectDistinct({ ownerId: moneyAccounts.ownerId })
      .from(moneyAccounts)
      .where(isNull(moneyAccounts.deletedAt));
    let n = 0;
    for (const { ownerId } of owners) {
      try {
        const c = this.clock(await this.tz(ownerId));
        if (c.hhmm >= '23:55') {
          if (await this.snapshot(ownerId, 'night')) n++;
          await this.correct(ownerId);
        } else {
          // a missed night: yesterday is written from what is known now
          const yesterday = c.dayOf(new Date(c.now.getTime() - 86_400_000).toISOString());
          const [had] = (await this.rows(ownerId, yesterday)).filter((r) => r.day === yesterday);
          const [any] = await this.rows(ownerId);
          if (!had && any) n += await this.correct(ownerId, yesterday);
        }
      } catch (e) {
        this.log.warn(`day failed: ${(e as Error).message}`);
      }
    }
    return n;
  }

  /** Figures told by the person (Check balances, an account's balance): today is written again shortly after. */
  @OnEvent('sync.applied', { async: true, promisify: true })
  async onSync(e: SyncApplied): Promise<void> {
    if (e.entity !== MONEY_POINT || e.op !== 'upsert' || serverOrigin.getStore()) return;
    clearTimeout(this.waiting.get(e.ownerId));
    const t = setTimeout(() => {
      this.waiting.delete(e.ownerId);
      this.snapshot(e.ownerId, 'check').catch((err: Error) => this.log.warn(`check day: ${err.message}`));
    }, this.checkDelayMs);
    t.unref?.();
    this.waiting.set(e.ownerId, t);
  }

  // ------------------------------------------------------------------ the old spreadsheet

  /**
   * The old spreadsheet, brought in once (spec 0034 §8): each figure becomes a balance point told by the sheet (at 9 pm
   * that day), each stable part a change on the day it changed, and every day from the first row on is kept. The same
   * sheet brought in twice changes nothing.
   */
  async bringInSheet(a: AuthContext, sheet: SheetImport): Promise<SheetImportResult> {
    const auth = (await this.auth(a.userId)) ?? a;
    const c = this.clock(await this.tz(a.userId));
    const at = (day: string) => {
      const [y, m, d] = day.split('-').map(Number) as [number, number, number];
      return instantAt(y, m, d, 21, 0, c.tz).toISOString();
    };
    const points = sheet.points
      .filter((p) => p.day < c.today && (p.accountId ? !p.poolId : !!p.poolId))
      .map((p) => ({
        entity: MONEY_POINT,
        entityId: idOf(`${a.userId}|sheet|${p.accountId ?? p.poolId}|${p.day}|${p.kind}`),
        op: 'upsert' as const,
        fields: {
          accountId: p.accountId,
          poolId: p.poolId,
          at: at(p.day),
          kind: p.kind,
          amountMinor: p.amountMinor,
          source: 'sheet',
        },
      }));
    // a stable part is kept only on the days it changed
    const stable: { entity: string; entityId: string; op: 'upsert'; fields: Record<string, unknown> }[] = [];
    const byKey = new Map<string, SheetImport['stable']>();
    for (const s of sheet.stable) byKey.set(s.key, [...(byKey.get(s.key) ?? []), s]);
    for (const [key, rows] of byKey) {
      let last: number | null = null;
      for (const s of [...rows].sort((x, y) => x.day.localeCompare(y.day))) {
        if (s.amountMinor === last) continue;
        last = s.amountMinor;
        stable.push({
          entity: MONEY_STABLE,
          entityId: idOf(`${a.userId}|sheet|${key}|${s.day}`),
          op: 'upsert',
          fields: { key, name: s.name, amountMinor: s.amountMinor, from: s.day },
        });
      }
    }
    let applied = 0;
    const all = [...stable, ...points];
    for (let i = 0; i < all.length; i += CHUNK) {
      const r = await this.sync.pushAsServer(auth, all.slice(i, i + CHUNK));
      applied += r.applied.length;
      if (r.rejected.length) this.log.warn(`sheet: ${r.rejected.length} rows rejected`);
    }
    const days = [...sheet.points.map((p) => p.day), ...sheet.stable.map((s) => s.day)].sort();
    let n = 0;
    if (days.length) {
      const first = days[0]!;
      const before = new Set((await this.rows(a.userId, first)).map((r) => r.day));
      // the first day is kept so the rest follow from it
      const input = await this.standing.inputs(a.userId, { allTxs: true });
      const [had] = (await this.rows(a.userId, first)).filter((r) => r.day === first);
      if (!had && first < c.today) {
        const f = dayFigures({ ...input, asOf: c.endOf(first).toISOString() }, first, c.dayOf);
        await this.write(auth, [{ day: first, known: f, corrected: f, correctedAt: null, via: 'sheet' }]);
        n++;
      }
      n += await this.correct(a.userId, first);
      // the sheet's own days say where they came from; the days between are worked out from them
      const sheetDays = new Set(days);
      const fresh = (await this.rows(a.userId, first)).filter(
        (r) => sheetDays.has(r.day) && !before.has(r.day) && r.via !== 'sheet',
      );
      await this.write(
        auth,
        fresh.map((r) => ({ day: r.day, via: 'sheet' as const })),
      );
    }
    if (applied < all.length) this.log.warn(`sheet: ${all.length - applied} rows not applied`);
    return { points: points.length, stable: stable.length, days: n };
  }
}
