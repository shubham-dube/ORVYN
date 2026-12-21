import { Injectable, Module, type OnModuleInit } from '@nestjs/common';
import {
  CalendarFields,
  EventFields,
  FilterFields,
  eventProblem,
  ProjectFields,
  TaskFields,
  TODAY_CALENDAR,
  TODAY_EVENT,
  TODAY_PROJECT,
  TODAY_FILTER,
  TODAY_SETTINGS,
  TODAY_TASK,
  TodaySettingsFields,
} from '@orvyn/contracts';
import { taskDayIn } from '@orvyn/today-plan';
import { and, eq, isNull } from 'drizzle-orm';
import { Rejected, SyncRegistry, type Tx } from '../sync/sync.registry';
import { serverOrigin } from '../sync/sync.service';
import { tableEntity } from '../sync/table-entity';

const serverWrite = {
  get active() {
    return serverOrigin.getStore() === true;
  },
};
import { SyncModule } from '../sync/sync.module';
import { RecurrenceService } from './recurrence.service';
import { RemindersService } from './reminders.service';
import { ReviewService } from './review.service';
import { TodayController } from './today.controller';
import {
  todayCalendars,
  todayEvents,
  todayFilters,
  todayProjects,
  todaySettings,
  todayTasks,
} from './today.schema';

const isoOf = (v: unknown) =>
  v instanceof Date ? v.toISOString() : ((v as string | null | undefined) ?? null);

/** One more move when an open task's day goes later; undoing one (back to an earlier day) gives it back. */
async function countMove(
  tx: Tx,
  ownerId: string,
  f: Record<string, unknown>,
  id: string,
  undoTo: number | null,
): Promise<void> {
  const [t] = await tx
    .select()
    .from(todayTasks)
    .where(and(eq(todayTasks.id, id), eq(todayTasks.ownerId, ownerId)));
  if (!t || t.completedAt || f.completedAt) return;
  const dayWith = (x: Record<string, unknown>) =>
    taskDayIn(
      { ...x, dueAt: isoOf(x.dueAt), scheduledStart: isoOf(x.scheduledStart), completedAt: null } as never,
      t.timeZone,
    );
  const from = dayWith(t);
  const to = dayWith({ ...t, ...f });
  if (from && to && to > from) f.moves = t.moves + 1;
  else if (undoTo !== null && undoTo < t.moves && to !== from) f.moves = undoTo;
}

/** Today (spec 0002): projects and tasks as synced entities behind the `today` feature switch. */
@Injectable()
class TodayEntities implements OnModuleInit {
  constructor(private readonly registry: SyncRegistry) {}

  onModuleInit(): void {
    this.registry.register(
      tableEntity({
        name: TODAY_SETTINGS,
        entitlement: 'today',
        table: todaySettings,
        schema: TodaySettingsFields,
        // exactly one record per person, addressed by their own id
        validate: async (_tx, ownerId, _f, id) => {
          if (id !== ownerId) throw new Rejected('settings id must be your own id');
        },
      }),
    );
    this.registry.register(
      tableEntity({ name: TODAY_FILTER, entitlement: 'today', table: todayFilters, schema: FilterFields }),
    );
    this.registry.register(
      tableEntity({
        name: TODAY_CALENDAR,
        entitlement: 'today',
        table: todayCalendars,
        schema: CalendarFields,
        validate: async (tx, ownerId, f, id) => {
          // provider calendars are made by the server's calendar sync, never by a device
          const [existing] = await tx
            .select({ provider: todayCalendars.provider })
            .from(todayCalendars)
            .where(and(eq(todayCalendars.id, id), eq(todayCalendars.ownerId, ownerId)));
          const provider = (f.provider as string | undefined) ?? existing?.provider ?? 'orvyn';
          if (provider !== 'orvyn' && !serverWrite.active) {
            const deviceMay = new Set(['visible', 'colour', 'primary']);
            if (!existing || Object.keys(f).some((k) => !deviceMay.has(k)))
              throw new Rejected('connected calendars are managed by their account');
          }
        },
      }),
    );
    this.registry.register(
      tableEntity({
        name: TODAY_EVENT,
        entitlement: 'today',
        table: todayEvents,
        schema: EventFields,
        timestamps: ['start', 'end'],
        validate: async (tx, ownerId, f, id) => {
          const [row] = await tx
            .select()
            .from(todayEvents)
            .where(and(eq(todayEvents.id, id), eq(todayEvents.ownerId, ownerId)));
          const merged = {
            ...(row
              ? { ...row, start: row.start?.toISOString() ?? null, end: row.end?.toISOString() ?? null }
              : {}),
            ...f,
          } as Partial<EventFields>;
          if (!merged.cancelled) {
            const problem = eventProblem(merged);
            if (problem) throw new Rejected(problem);
          }
          if (typeof f.calendarId === 'string') {
            const [c] = await tx
              .select({ writable: todayCalendars.writable })
              .from(todayCalendars)
              .where(
                and(
                  eq(todayCalendars.id, f.calendarId),
                  eq(todayCalendars.ownerId, ownerId),
                  isNull(todayCalendars.deletedAt),
                ),
              );
            if (!c) throw new Rejected('unknown calendar');
            if (!c.writable && !serverWrite.active) throw new Rejected('that calendar is read-only');
          }
          if (typeof f.recurringEventId === 'string') {
            const [m] = await tx
              .select({ id: todayEvents.id })
              .from(todayEvents)
              .where(and(eq(todayEvents.id, f.recurringEventId), eq(todayEvents.ownerId, ownerId)));
            if (!m) throw new Rejected('unknown series');
          }
        },
      }),
    );
    this.registry.register(
      tableEntity({ name: TODAY_PROJECT, entitlement: 'today', table: todayProjects, schema: ProjectFields }),
    );
    this.registry.register(
      tableEntity({
        name: TODAY_TASK,
        entitlement: 'today',
        table: todayTasks,
        schema: TaskFields,
        timestamps: ['dueAt', 'scheduledStart', 'completedAt', 'lastDoneAt'],
        validate: async (tx, ownerId, f, id, isNew) => {
          // opening or doing a task clears a skip, also from a device that doesn't know about skipping yet
          if ('completedAt' in f && !('skipped' in f)) Object.assign(f, { skipped: false, skipReason: null });
          // the server counts how often a task is pushed to a later day (spec 0033), whichever device did it
          if (!serverWrite.active) {
            const asked = f.moves;
            delete f.moves;
            if (!isNew && ('dueDate' in f || 'dueAt' in f || 'scheduledStart' in f))
              await countMove(tx, ownerId, f, id, typeof asked === 'number' ? asked : null);
          }
          if (typeof f.projectId !== 'string') return;
          const [p] = await tx
            .select({ id: todayProjects.id })
            .from(todayProjects)
            .where(
              and(
                eq(todayProjects.id, f.projectId),
                eq(todayProjects.ownerId, ownerId),
                isNull(todayProjects.deletedAt),
              ),
            );
          if (!p) throw new Rejected('unknown project');
        },
      }),
    );
  }
}

@Module({
  imports: [SyncModule],
  providers: [TodayEntities, RemindersService, RecurrenceService, ReviewService],
  controllers: [TodayController],
  exports: [RemindersService],
})
export class TodayModule {}
