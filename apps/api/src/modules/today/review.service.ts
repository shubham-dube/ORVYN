import { Inject, Injectable } from '@nestjs/common';
import { type SkipReason } from '@orvyn/contracts';
import { buildReview, outcomeOf, shiftDay, taskDayIn, type TodayReview } from '@orvyn/today-plan';
import { wallIn } from '@orvyn/today-parse';
import { and, desc, eq, gt, gte, isNull } from 'drizzle-orm';
import { DB, type Db } from '../../db/db.module';
import { todayOutcomes, todaySettings, todayTasks } from './today.schema';

const dayIn = (d: Date, tz: string) => {
  const w = wallIn(d, tz);
  return `${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
};

/** How tasks ended (spec 0033): keeps one row per closed task or occurrence, and reads them back as the Review. */
@Injectable()
export class ReviewService {
  /** tests set this */
  now: () => number = Date.now;

  constructor(@Inject(DB) private readonly db: Db) {}

  private async zone(ownerId: string): Promise<string | null> {
    const [s] = await this.db
      .select({ tz: todaySettings.timeZone })
      .from(todaySettings)
      .where(eq(todaySettings.ownerId, ownerId));
    return s?.tz ?? null;
  }

  /**
   * Makes the history agree with the task as it is now: closed → a row for this occurrence; open again → that row
   * goes. A deleted task keeps its history (the Review stops naming it). Safe to run any number of times.
   */
  async record(ownerId: string, taskId: string): Promise<void> {
    const [t] = await this.db
      .select()
      .from(todayTasks)
      .where(and(eq(todayTasks.id, taskId), eq(todayTasks.ownerId, ownerId), isNull(todayTasks.deletedAt)));
    if (!t) return;
    const tz = (await this.zone(ownerId)) ?? t.timeZone;
    const planned = taskDayIn(
      {
        ...t,
        dueAt: t.dueAt?.toISOString() ?? null,
        scheduledStart: t.scheduledStart?.toISOString() ?? null,
        completedAt: null,
      },
      tz,
    );
    const dueDay = planned ?? t.deadline;
    if (!t.completedAt) {
      await this.db
        .update(todayOutcomes)
        .set({ deletedAt: new Date(this.now()) })
        .where(
          and(
            eq(todayOutcomes.ownerId, ownerId),
            eq(todayOutcomes.taskId, taskId),
            isNull(todayOutcomes.deletedAt),
            // a repeat that went back to an occurrence reopened it; the ones before it stay closed
            t.rrule && dueDay ? gte(todayOutcomes.occurrence, dueDay) : undefined,
          ),
        );
      return;
    }
    const closedDay = dayIn(t.completedAt, tz);
    const w = wallIn(t.scheduledStart ?? t.dueAt ?? t.completedAt, tz);
    const values = {
      outcome: outcomeOf({ skipped: t.skipped, closedDay, dueDay }),
      reason: t.skipped ? t.skipReason : null,
      closedAt: t.completedAt,
      closedDay,
      dueDay,
      minute: w.h * 60 + w.mi,
      moves: t.moves,
      deletedAt: null,
    };
    await this.db
      .insert(todayOutcomes)
      .values({ ownerId, taskId, occurrence: t.rrule ? (dueDay ?? closedDay) : '', ...values })
      .onConflictDoUpdate({
        target: [todayOutcomes.ownerId, todayOutcomes.taskId, todayOutcomes.occurrence],
        set: values,
      });
  }

  async review(ownerId: string): Promise<TodayReview> {
    const today = dayIn(new Date(this.now()), (await this.zone(ownerId)) ?? 'Asia/Kolkata');
    const [rows, moved] = await Promise.all([
      this.db
        .select({
          taskId: todayOutcomes.taskId,
          outcome: todayOutcomes.outcome,
          reason: todayOutcomes.reason,
          closedDay: todayOutcomes.closedDay,
          minute: todayOutcomes.minute,
          title: todayTasks.title,
          projectId: todayTasks.projectId,
          gone: todayTasks.deletedAt,
        })
        .from(todayOutcomes)
        .leftJoin(
          todayTasks,
          and(eq(todayTasks.id, todayOutcomes.taskId), eq(todayTasks.ownerId, todayOutcomes.ownerId)),
        )
        .where(
          and(
            eq(todayOutcomes.ownerId, ownerId),
            isNull(todayOutcomes.deletedAt),
            gte(todayOutcomes.closedDay, shiftDay(today, -111)),
          ),
        ),
      this.db
        .select({ taskId: todayTasks.id, title: todayTasks.title, moves: todayTasks.moves })
        .from(todayTasks)
        .where(
          and(
            eq(todayTasks.ownerId, ownerId),
            isNull(todayTasks.deletedAt),
            isNull(todayTasks.completedAt),
            gt(todayTasks.moves, 0),
          ),
        )
        .orderBy(desc(todayTasks.moves))
        .limit(5),
    ]);
    return buildReview({
      today,
      closings: rows.map(({ gone, ...r }) => ({
        ...r,
        title: gone ? null : r.title,
        reason: r.reason as SkipReason | null,
      })),
      moved,
    });
  }
}
