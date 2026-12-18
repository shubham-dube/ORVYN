import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { readByRules } from './rules';
import {
  type AssistantProposal,
  DROP_ITEM,
  type DropHint,
  type DropProposal,
  DropProposal as ProposalSchema,
  formatMoney,
  LIBRARY_CATEGORIES,
  LIBRARY_DOC,
} from '@orvyn/contracts';
import { instantAt, wallIn } from '@orvyn/today-parse';
import { Queue, Worker } from 'bullmq';
import { and, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import { v5 } from 'uuid';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from '../../db/db.module';
import { AccessService } from '../access/access.service';
import { AiBadAnswer, AiOff, AiPaused, AiService, type Part } from '../ai/ai.service';
import { AssistantService } from '../assistant/assistant.service';
import type { AuthContext } from '../auth/auth.decorators';
import { fileParts, TEXT_LIKE } from '../files/file-parts';
import { FilesService } from '../files/files.service';
import { LibraryService } from '../library/library.service';
import { type NotifyAction, NotifyService } from '../notify/notify.service';
import { moneyCategories } from '../money/money.schema';
import { SERVER_DEVICE, serverOrigin, type SyncApplied, SyncService } from '../sync/sync.service';
import { todaySettings } from '../today/today.schema';
import { dropItems } from './drop.schema';

type Job =
  | { kind: 'understand'; ownerId: string; itemId: string }
  /** a minute after a photo or file was read: still not looked at → a notification with Add / Open (spec 0028 §C) */
  | { kind: 'nudge'; ownerId: string; itemId: string };
type Item = typeof dropItems.$inferSelect;
const QUEUE = 'drop';
/** Ids of what confirming creates, derived from the item: a second press lands on the same object. */
const RESULT_NS = '5b1e0c7a-2d4f-4c1b-9a8e-3f6d2c1b0a99';
const REF = 'drop.item:';
const NUDGE_AFTER_MS = 60_000;
const HINT_WORDS: Record<DropHint, string> = {
  task: 'a task',
  expense: 'an expense',
  event: 'an event',
  note: 'a note',
};

/**
 * Drop (spec 0003): something dropped → the AI proposes what it is (task / event / expense / note) with the fields
 * filled → the person confirms on a device (AC3). The AI only ever proposes; nothing is created here. The person's
 * recent corrections go along as examples. When the day's AI cap is reached the item waits for tomorrow (AC4).
 */
@Injectable()
export class DropService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('drop');
  private queue!: Queue<Job>;
  private worker?: Worker<Job>;
  now: () => number = Date.now;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly ai: AiService,
    private readonly files: FilesService,
    private readonly sync: SyncService,
    private readonly access: AccessService,
    private readonly assistant: AssistantService,
    private readonly library: LibraryService,
    private readonly notify: NotifyService,
  ) {}

  onModuleInit(): void {
    const connection = { url: this.env.REDIS_URL };
    this.queue = new Queue<Job>(QUEUE, {
      connection,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'fixed', delay: 15_000 },
        removeOnComplete: 200,
        removeOnFail: 500,
      },
    });
    if (this.env.PROCESS_ROLE !== 'api') {
      this.worker = new Worker<Job>(QUEUE, (j) => this.run(j.data), {
        connection,
        concurrency: 3,
      });
      this.worker.on('failed', (j, e) => this.log.warn(`understand ${j?.id} failed: ${e.message}`));
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }

  /** Tests (no worker): run whatever is due now. */
  async drain(): Promise<number> {
    let n = 0;
    for (;;) {
      const jobs = (await this.queue.getJobs(['waiting', 'prioritized'], 0, 50, true)).filter(
        (j) => !j.opts.delay,
      );
      if (!jobs.length) return n;
      for (const j of jobs) {
        await j.remove().catch(() => undefined);
        await this.run(j.data);
        n++;
      }
    }
  }

  private run(j: Job): Promise<void> {
    return j.kind === 'nudge' ? this.nudge(j.ownerId, j.itemId) : this.understand(j.ownerId, j.itemId);
  }

  /** Waiting jobs scheduled for later (tests check the retry is lined up). */
  delayed() {
    return this.queue.getDelayed();
  }

  @OnEvent('sync.applied', { async: true, promisify: true })
  async onSync(e: SyncApplied): Promise<void> {
    if (e.entity !== DROP_ITEM || e.op !== 'upsert' || serverOrigin.getStore()) return;
    const item = await this.item(e.ownerId, e.entityId);
    if (item && ['done', 'kept', 'dismissed'].includes(item.status)) {
      // looked at on a device: the "read your bill" notification has done its job
      await this.notify.dismissByKey(e.ownerId, `drop:proposed:${item.id}`).catch(() => undefined);
      // a note or file confirmed on a device: the server files it in Library (spec 0028 §C)
      if (item.status === 'done' && !item.resultRef) await this.fileConfirmed(item);
      return;
    }
    if (item?.status !== 'new') return;
    await this.queue.add(
      'understand',
      { kind: 'understand', ownerId: e.ownerId, itemId: item.id },
      { jobId: `u-${item.id}-${Date.now()}` },
    );
  }

  private async item(ownerId: string, id: string): Promise<Item | null> {
    const [r] = await this.db
      .select()
      .from(dropItems)
      .where(and(eq(dropItems.id, id), eq(dropItems.ownerId, ownerId), isNull(dropItems.deletedAt)));
    return r ?? null;
  }

  private async write(ownerId: string, id: string, fields: Record<string, unknown>): Promise<void> {
    const p = await this.access.principal(ownerId);
    if (!p) return;
    await this.sync.pushAsServer(
      { userId: ownerId, deviceId: SERVER_DEVICE, role: p.role, entitlements: p.entitlements },
      [{ entity: DROP_ITEM, entityId: id, op: 'upsert', fields }],
    );
  }

  async understand(ownerId: string, itemId: string): Promise<void> {
    const item = await this.item(ownerId, itemId);
    if (!item || !['new', 'waiting', 'thinking'].includes(item.status)) return; // confirmed or dismissed meanwhile
    const p = await this.access.principal(ownerId);
    if (!p) return;
    await this.write(ownerId, itemId, { status: 'thinking', problem: null });

    const has = (k: string) => p.role === 'owner' || p.entitlements.has(k as never);
    const kinds = [
      'note',
      ...(has('today') ? ['task', 'event'] : []),
      ...(has('money') ? ['expense'] : []),
      // a file can be kept in Library as it is
      ...(item.fileId && has('library') ? ['file'] : []),
    ];
    const hint = (item.hint as DropHint | null) ?? null;
    const [settings] = await this.db
      .select({ tz: todaySettings.timeZone })
      .from(todaySettings)
      .where(eq(todaySettings.ownerId, ownerId));
    const tz = settings?.tz ?? 'Asia/Kolkata';
    const cats = has('money')
      ? await this.db
          .select({ name: moneyCategories.name, slug: moneyCategories.slug })
          .from(moneyCategories)
          .where(
            and(
              eq(moneyCategories.ownerId, ownerId),
              isNull(moneyCategories.deletedAt),
              eq(moneyCategories.archived, false),
            ),
          )
      : [];
    const categories = cats.map((c) => c.name);

    // ORVYN's own parsers first: short typed text they understand costs nothing (spec 0007 C3)
    if (item.text && !item.fileId && !item.url) {
      const ruled = readByRules(item.text, {
        now: new Date(this.now()),
        timeZone: tz,
        kinds,
        categories: cats,
        hint,
      });
      if (ruled) {
        await this.write(ownerId, itemId, {
          status: 'proposed',
          proposal: this.fit(ruled, kinds, tz, item),
          problem: null,
        });
        return;
      }
    }
    const corrections = await this.db
      .select({ text: dropItems.text, proposal: dropItems.proposal, correction: dropItems.correction })
      .from(dropItems)
      .where(and(eq(dropItems.ownerId, ownerId), isNotNull(dropItems.correction)))
      .orderBy(desc(dropItems.updatedAt))
      .limit(8);

    let data: Part[];
    let readable: boolean;
    try {
      ({ parts: data, readable } = await this.parts(ownerId, item));
    } catch {
      await this.write(ownerId, itemId, { status: 'failed', problem: 'The file couldn’t be read.' });
      return;
    }
    // a file the model can't read (a zip, a spreadsheet…): offered to keep in Library as it is, no AI spent
    if (!readable && item.fileId && item.kind === 'file' && !item.text.trim()) {
      const title = (item.fileName ?? 'File')
        .replace(/\.[a-z0-9]{1,6}$/i, '')
        .replace(/[-_]+/g, ' ')
        .trim();
      await this.write(ownerId, itemId, {
        status: 'proposed',
        proposal: this.fit(
          { kind: 'file', title: title || 'File', category: 'Other', why: 'A file to keep as it is.' },
          kinds,
          tz,
          item,
        ),
        problem: null,
      });
      await this.lineUpNudge(ownerId, itemId);
      return;
    }
    if (corrections.length)
      data.push({
        type: 'text',
        text: `\nEarlier, this person corrected proposals like this (what was dropped → what they chose):\n${corrections
          .map((c) => `- "${c.text.slice(0, 120)}" → ${JSON.stringify(c.correction)}`)
          .join('\n')}`,
      });

    const now = new Date(this.now());
    const wall = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      dateStyle: 'full',
      timeStyle: 'short',
    }).format(now);
    try {
      const proposal = await this.ai.complete({
        ownerId,
        task: 'drop.understand',
        system: `You sort what a person in India dropped into their personal app. It is now ${wall} (${tz}).
Decide what it is — one of: ${kinds.join(', ')} — and fill the fields:
- task: {"kind":"task","title","dueDate":"YYYY-MM-DD"|null,"dueAt":ISO-8601 with offset|null,"durationMin"|null,"priority":0-3,"notes","why"}
- event: {"kind":"event","title","start":ISO-8601 with offset,"end":ISO-8601 with offset,"location","notes","why"}
- expense: {"kind":"expense","amount": number in rupees,"currency":"INR","direction":"debit"|"credit","merchant","category": one of [${categories.join(', ')}],"occurredAt": ISO|null,"note","why"}
- note: {"kind":"note","title","text","why"}${
          kinds.includes('file')
            ? `
- file: {"kind":"file","title","category": one of [${LIBRARY_CATEGORIES.join(', ')}],"why"} — a document to keep as it is (an ID, a policy, a certificate, a statement, a manual)`
            : ''
        }
"why" is one short line saying why you chose it. A receipt or bill photo is an expense with its total. Use the
person's earlier corrections as guidance. If unsure, choose note.${
          hint && kinds.includes(hint)
            ? `
The person said this is ${HINT_WORDS[hint]}: choose that kind unless it clearly cannot be.${
                hint === 'expense' && item.fileId
                  ? ' It is a bill or receipt they scanned: propose an expense with its total and the merchant.'
                  : ''
              }`
            : ''
        }`,
        data,
        schema: ProposalSchema,
        maxTokens: 600,
        // a photo or file read as a plain note usually means the cheap read missed it (spec 0007 C3)
        unsure: (a) => a.kind === 'note' && !!item.fileId,
      });
      const fixed = this.fit(proposal, kinds, tz, item);
      await this.write(ownerId, itemId, { status: 'proposed', proposal: fixed, problem: null });
      if (item.fileId) await this.lineUpNudge(ownerId, itemId);
    } catch (e) {
      if (e instanceof AiPaused) {
        await this.write(ownerId, itemId, {
          status: 'waiting',
          problem:
            e.scope === 'day'
              ? `AI is paused for today (the $${this.env.AI_DAILY_BUDGET_USD} daily limit). It continues tomorrow.`
              : 'Your share of today’s AI is used. It continues tomorrow.',
        });
        await this.queue.add(
          'understand',
          { kind: 'understand', ownerId, itemId },
          { jobId: `u-${itemId}-tomorrow`, delay: this.untilTomorrow() },
        );
        return;
      }
      const problem =
        e instanceof AiOff
          ? 'AI isn’t set up on this server yet. Choose what it is yourself.'
          : e instanceof AiBadAnswer
            ? 'Couldn’t tell what this is. Choose what it is yourself.'
            : 'Something went wrong reading this. Try again, or choose what it is yourself.';
      if (!(e instanceof AiOff || e instanceof AiBadAnswer))
        this.log.warn(`understand failed: ${(e as Error).message}`);
      await this.write(ownerId, itemId, { status: 'failed', problem });
    }
  }

  /**
   * What's sent: the text, the link, and the file as Library reads it (the image, the PDF, the start of a text-like
   * file). `readable` is false for a file the model can't read.
   */
  private async parts(ownerId: string, item: Item): Promise<{ parts: Part[]; readable: boolean }> {
    const out: Part[] = [];
    let readable = true;
    if (item.text) out.push({ type: 'text', text: item.text.slice(0, 8000) });
    if (item.url) out.push({ type: 'text', text: `Link: ${item.url}` });
    if (item.fileId) {
      const f = await this.files.read(ownerId, item.fileId);
      const r = fileParts(f, { maxText: 8000, isText: TEXT_LIKE });
      out.push(...r.parts);
      readable = r.readable;
    }
    if (!out.length) out.push({ type: 'text', text: '(empty)' });
    return { parts: out, readable };
  }

  /** Keep proposals inside what the person has (no expense without Money) and times in their zone. */
  private fit(p: DropProposal, kinds: string[], tz: string, item?: Pick<Item, 'fileId'>): DropProposal {
    if (p.kind === 'file') {
      if (!item?.fileId || !kinds.includes('file'))
        return { kind: 'note', title: p.title, text: '', why: p.why };
      const category = (LIBRARY_CATEGORIES as readonly string[]).includes(p.category) ? p.category : 'Other';
      return { ...p, category };
    }
    if (!kinds.includes(p.kind)) {
      const title = 'title' in p ? p.title : 'merchant' in p ? p.merchant || 'Note' : 'Note';
      return { kind: 'note', title: title || 'Note', text: '', why: p.why };
    }
    if (p.kind === 'task' && p.dueDate && !p.dueAt) {
      // a day only: fine as is
      return p;
    }
    if (p.kind === 'event' && Date.parse(p.end) <= Date.parse(p.start)) {
      return { ...p, end: new Date(Date.parse(p.start) + 3_600_000).toISOString() };
    }
    void tz;
    return p;
  }

  // ------------------------------------------------------------------ read in place, then nudged (spec 0028 §C)

  private async lineUpNudge(ownerId: string, itemId: string): Promise<void> {
    await this.queue.add(
      'nudge',
      { kind: 'nudge', ownerId, itemId },
      { jobId: `n-${itemId}`, delay: NUDGE_AFTER_MS },
    );
  }

  /**
   * A photo, bill or file was read and is still waiting a minute later (the person left the sheet): one notification
   * says what it is, with Add (makes it now) and Open. Sent once per item (dedupe key).
   */
  async nudge(ownerId: string, itemId: string): Promise<void> {
    const item = await this.item(ownerId, itemId);
    if (!item || item.status !== 'proposed' || !item.proposal) return;
    const parsed = ProposalSchema.safeParse(item.proposal);
    if (!parsed.success) return;
    const key = `drop:proposed:${item.id}`;
    if (await this.notify.hasKey(ownerId, key)) return;
    const p = parsed.data;
    const title =
      p.kind === 'expense'
        ? `Read your ${item.kind === 'photo' ? 'bill' : 'file'}: ${formatMoney(Math.round(p.amount * 100), p.currency)}${p.merchant ? ` ${p.direction === 'credit' ? 'from' : 'to'} ${p.merchant}` : ''}`
        : p.kind === 'file'
          ? `Keep in Library: ${p.title}`
          : p.kind === 'note'
            ? `Read as a note: ${p.title}`
            : `Read as ${p.kind === 'event' ? 'an event' : 'a task'}: ${p.title}`;
    await this.notify.send({
      userId: ownerId,
      module: 'drop',
      kind: 'proposed',
      type: 'drop.proposed',
      title: title.slice(0, 120),
      body: p.why || 'Add it, or open it to change something first.',
      url: `/drop?item=${item.id}`,
      ref: `${REF}${item.id}`,
      dedupeKey: key,
      actions: [
        { id: 'add', label: p.kind === 'file' ? 'Keep' : 'Add' },
        { id: 'open', label: 'Open', open: `/drop?item=${item.id}` },
      ],
    });
  }

  /** Add on the notification: the person's press is the confirmation (money included, AGENTS rule 4). */
  @OnEvent('notify.action', { async: true, promisify: true })
  async onAction(e: NotifyAction): Promise<void> {
    if (e.notification.module !== 'drop' || !e.notification.ref?.startsWith(REF)) return;
    if (e.actionId !== 'add') return;
    await this.add(e.ownerId, e.notification.ref.slice(REF.length));
  }

  /**
   * Confirm an item's proposal on the server, as it was proposed: creates the task, event, payment, note or Library file
   * through the same code the Assistant's confirm uses, then marks the item done. Idempotent: an item already done is
   * left alone, and the created object's id comes from the item's. Returns the resultRef, or null when nothing was made.
   */
  async add(ownerId: string, itemId: string): Promise<string | null> {
    const item = await this.item(ownerId, itemId);
    if (!item) return null;
    if (item.status === 'done') return item.resultRef;
    if (item.status !== 'proposed' || !item.proposal) return null;
    const parsed = ProposalSchema.safeParse(item.proposal);
    if (!parsed.success) return null;
    let ref: string;
    try {
      ref = await this.create(ownerId, item, parsed.data);
    } catch (e) {
      await this.write(ownerId, itemId, { problem: (e as Error).message.slice(0, 300) });
      return null;
    }
    await this.write(ownerId, itemId, { status: 'done', resultRef: ref, problem: null });
    await this.notify.dismissByKey(ownerId, `drop:proposed:${itemId}`).catch(() => undefined);
    return ref;
  }

  /** A note or file confirmed on a device (status done, nothing made yet): file it in Library and say where. */
  private async fileConfirmed(item: Item): Promise<void> {
    const chosen = ProposalSchema.safeParse(item.correction ?? item.proposal);
    if (!chosen.success || (chosen.data.kind !== 'note' && chosen.data.kind !== 'file')) return;
    try {
      const ref = await this.create(item.ownerId, item, chosen.data);
      await this.write(item.ownerId, item.id, { resultRef: ref, problem: null });
    } catch (e) {
      await this.write(item.ownerId, item.id, { problem: (e as Error).message.slice(0, 300) });
    }
  }

  /** Makes what the proposal says; throws a plain reason when it can't (feature off, couldn't be saved). */
  private async create(ownerId: string, item: Item, p: DropProposal): Promise<string> {
    const pr = await this.access.principal(ownerId);
    if (!pr) throw new Error('It couldn’t be saved.');
    const a: AuthContext = {
      userId: ownerId,
      deviceId: SERVER_DEVICE,
      role: pr.role,
      entitlements: pr.entitlements,
    };
    const id = v5(`${item.id}|result`, RESULT_NS);
    if (p.kind === 'file') {
      if (!(pr.role === 'owner' || pr.entitlements.has('library')))
        throw new Error('Library isn’t on for you.');
      if (!item.fileId) throw new Error('The file is gone.');
      const f = await this.files.meta(ownerId, item.fileId);
      const r = await this.sync.pushAsServer(a, [
        {
          entity: LIBRARY_DOC,
          entityId: id,
          op: 'upsert',
          fields: {
            kind: 'file',
            title: p.title,
            category: p.category,
            fileId: item.fileId,
            fileName: f.name,
            mime: f.mime,
            size: f.size,
            // Library reads it (summary, dates, amounts) like one added there
            status: 'new',
            source: 'drop',
          },
        },
      ]);
      if (r.rejected.length) throw new Error('It couldn’t be saved.');
      await this.library.readSoon(ownerId, id);
      return `${LIBRARY_DOC}:${id}`;
    }
    const receipt = !!item.fileId && p.kind === 'expense';
    const [proposal, extra]: [AssistantProposal, Record<string, unknown>] =
      p.kind === 'task'
        ? [
            {
              type: 'create_task',
              title: p.title,
              dueDate: p.dueDate,
              dueAt: p.dueAt,
              priority: p.priority,
              remindVia: [],
            },
            { notes: p.notes, durationMin: p.durationMin, source: 'drop' },
          ]
        : p.kind === 'event'
          ? [
              { type: 'create_event', title: p.title, start: p.start, end: p.end, location: p.location },
              { notes: p.notes },
            ]
          : p.kind === 'expense'
            ? [
                {
                  type: 'add_expense',
                  amount: p.amount,
                  direction: p.direction,
                  merchant: p.merchant,
                  category: p.category,
                  occurredAt: p.occurredAt,
                  note: p.note.slice(0, 500),
                },
                {
                  currency: p.currency,
                  source: receipt ? 'receipt' : 'drop',
                  receiptFileId: receipt ? item.fileId : null,
                  dropItemId: item.id,
                },
              ]
            : [{ type: 'save_note', title: p.title, text: p.text || item.text }, { source: 'drop' }];
    return this.assistant.apply(a, proposal, { id, extra });
  }

  /** Milliseconds to 00:05 tomorrow in the cap's time zone. */
  private untilTomorrow(): number {
    const w = wallIn(new Date(this.now()), this.env.AI_BUDGET_TZ);
    const next = instantAt(w.y, w.m, w.d + 1, 0, 5, this.env.AI_BUDGET_TZ);
    return Math.max(60_000, next.getTime() - this.now());
  }
}
