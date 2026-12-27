import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  ClaimRequest,
  DEFAULT_CATEGORIES,
  JoinRequest,
  MONEY_CATEGORY,
  MoneySettings,
  SheetImport,
  SpendRequest,
  BringInRequest,
  CashArrivedRequest,
  CashGroupRequest,
  CashPurposeRequest,
  PersonMatchAnswer,
  SettleDirectRequest,
} from '@orvyn/contracts';
import { and, desc, eq, gte, isNull, lt, sql } from 'drizzle-orm';
import { instantAt, wallIn } from '@orvyn/today-parse';
import { v5 } from 'uuid';
import { DB, type Db } from '../../db/db.module';
import { ZodPipe } from '../../common/zod.pipe';
import { Auth, type AuthContext, RequireEntitlement } from '../auth/auth.decorators';
import { SERVER_DEVICE, SyncService } from '../sync/sync.service';
import { moneyInsights, occurredAtFor, parseSpend, spendChange } from '@orvyn/money';
import { moneyAccounts, moneyBudgets, moneyCategories, moneyTransactions } from './money.schema';
import { AccountsService } from './accounts.service';
import { DaysService } from './days.service';
import { StatementsService } from './statements.service';
import { CardsService } from './cards.service';
import { MailCaptureService } from './mail.service';
import { todaySettings } from '../today/today.schema';
import { ReviewService } from './review.service';
import { PeopleService } from './people.service';
import { badRequest, notFound } from '../../common/errors';

const NS = '8f3b2c1d-4e5a-4b6c-9d7e-0f1a2b3c4d5e';
const ClaimAccount = z.object({ accountId: z.string().uuid() });
/** "What was it?" answered in Money (spec 0034 §11): remember how this merchant is filed. */
const Remember = z.object({
  merchant: z.string().trim().min(1).max(120),
  action: z.enum(['category', 'transfer', 'person']),
  categoryId: z.string().uuid().nullable().optional(),
  always: z.boolean().default(false),
});

@Controller('money')
@RequireEntitlement('money')
export class MoneyController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly sync: SyncService,
    private readonly review: ReviewService,
    private readonly mail: MailCaptureService,
    private readonly accounts: AccountsService,
    private readonly days: DaysService,
    private readonly statements: StatementsService,
    private readonly cardsSvc: CardsService,
    private readonly peopleSvc: PeopleService,
  ) {}

  /** Cards (spec 0034 §4, §5): cash from a card, cost of debt, dues for 30 days with the cheapest cover. */
  @Get('cards')
  cardsView(@Auth() a: AuthContext, @Query('loanRateBp') loanRateBp?: string) {
    const rate = loanRateBp && /^\d{1,5}$/.test(loanRateBp) ? Number(loanRateBp) : null;
    return this.cardsSvc.cards(a.userId, rate);
  }

  /** "Yes, this was cash from the card" (also made by hand). */
  @Post('cash')
  @HttpCode(200)
  makeCash(@Auth() a: AuthContext, @Body(new ZodPipe(CashGroupRequest)) b: CashGroupRequest) {
    return this.cardsSvc.makeCash(a, b);
  }

  /** "No, it wasn't": the suggestion stops. */
  @Post('cash/not/:chargeId')
  @HttpCode(204)
  async notCash(@Auth() a: AuthContext, @Param('chargeId', ParseUUIDPipe) chargeId: string) {
    await this.cardsSvc.notCash(a, chargeId);
  }

  @Post('cash/:id/arrived')
  @HttpCode(204)
  async cashArrived(
    @Auth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(CashArrivedRequest)) b: CashArrivedRequest,
  ) {
    await this.cardsSvc.arrived(a, id, b);
  }

  /** "For IPOs" (spec 0035 §7) */
  @Post('cash/:id/purpose')
  @HttpCode(204)
  async cashPurpose(
    @Auth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(CashPurposeRequest)) b: CashPurposeRequest,
  ) {
    await this.cardsSvc.setPurpose(a, id, b.purpose);
  }

  @Post('cash/:id/undo')
  @HttpCode(204)
  async undoCash(@Auth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.cardsSvc.undo(a, id);
  }

  /**
   * A statement (spec 0034 §7, ADR-0024): the file's bytes as the body, its name in `x-file-name` (URI-encoded), a
   * locked PDF's password in `x-statement-password` (used once, never kept). Read in memory and dropped; the answer is
   * what bringing it in would do.
   */
  @Post('statements')
  @HttpCode(200)
  readStatement(
    @Auth() a: AuthContext,
    @Req() req: FastifyRequest,
    @Headers('x-file-name') name: string | undefined,
    @Headers('x-statement-password') password: string | undefined,
  ) {
    const body = req.body;
    if (!(body instanceof Buffer))
      throw badRequest('file_expected', 'Send the statement’s bytes as the request body.');
    let decoded = 'statement';
    try {
      decoded = decodeURIComponent(name ?? 'statement');
    } catch {
      /* keep the default */
    }
    return this.statements.read(a, new Uint8Array(body), decoded, password || undefined);
  }

  /** Look again with another account chosen. */
  @Post('statements/:id/account')
  @HttpCode(200)
  statementAccount(
    @Auth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(ClaimAccount)) b: { accountId: string },
  ) {
    return this.statements.preview(a, id, b.accountId);
  }

  /** Bring it in, as answered. Unanswered rows take their suggestion; one that needed an answer is marked to check. */
  @Post('statements/:id/bring-in')
  @HttpCode(200)
  bringIn(
    @Auth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(BringInRequest)) b: BringInRequest,
  ) {
    return this.statements.bringIn(a, id, b);
  }

  /** Take the whole import back, unless something later depends on it (named). */
  @Post('statements/:id/undo')
  @HttpCode(200)
  undoStatement(@Auth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.statements.undo(a, id);
  }

  /** The old spreadsheet, brought in once (spec 0034 §8): figures and stable parts, then every day from its first row. */
  @Post('sheet')
  @HttpCode(200)
  bringInSheet(@Auth() a: AuthContext, @Body(new ZodPipe(SheetImport)) b: SheetImport) {
    return this.days.bringInSheet(a, b);
  }

  /** "Which account?" answered (spec 0034 §2): the account learns the hint and takes every payment waiting on it. */
  @Post('accounts/claim')
  @HttpCode(200)
  claim(@Auth() a: AuthContext, @Body(new ZodPipe(ClaimRequest)) b: ClaimRequest) {
    return this.accounts.claim(a, b);
  }

  /** What joining these accounts would do: payments moving, doubles becoming one. Nothing is changed. */
  @Post('accounts/join/preview')
  @HttpCode(200)
  joinPreview(@Auth() a: AuthContext, @Body(new ZodPipe(JoinRequest)) b: JoinRequest) {
    return this.accounts.preview(a.userId, b);
  }

  @Post('accounts/join')
  @HttpCode(200)
  join(@Auth() a: AuthContext, @Body(new ZodPipe(JoinRequest)) b: JoinRequest) {
    return this.accounts.join(a, b);
  }

  /** Joins of the last 30 days, for Undo. */
  @Get('accounts/joins')
  joins(@Auth() a: AuthContext) {
    return this.accounts.joins(a.userId);
  }

  @Post('accounts/joins/:id/undo')
  @HttpCode(204)
  async undoJoin(@Auth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.accounts.undo(a, id);
  }

  /** "Payments from mail" (spec 0027 §A): the switch, how the last run went, and the mailboxes there are. */
  @Get('settings')
  settings(@Auth() a: AuthContext) {
    return this.mail.settings(a.userId);
  }

  @Put('settings')
  saveSettings(@Auth() a: AuthContext, @Body(new ZodPipe(MoneySettings)) b: MoneySettings) {
    return this.mail.saveSettings(a.userId, b);
  }

  /**
   * This month at a glance, for small clients (the Chrome extension): spent and came in (transfers not counted),
   * the latest entries, and how many captured payments wait for a look (spec 0007 C4).
   */
  @Get('glance')
  async glance(@Auth() a: AuthContext) {
    const [s] = await this.db
      .select({ tz: todaySettings.timeZone })
      .from(todaySettings)
      .where(eq(todaySettings.ownerId, a.userId));
    const tz = s?.tz ?? 'Asia/Kolkata';
    const w = wallIn(new Date(), tz);
    const from = instantAt(w.y, w.m, 1, 0, 0, tz);
    const to = instantAt(w.y, w.m + 1, 1, 0, 0, tz);
    const mine = and(eq(moneyTransactions.ownerId, a.userId), isNull(moneyTransactions.deletedAt));
    const [totals] = await this.db
      .select({
        spent: sql<number>`coalesce(sum(case when ${moneyTransactions.direction} = 'debit' and not ${moneyTransactions.transfer} and ${moneyTransactions.counted} then ${moneyTransactions.amountMinor} end), 0)`,
        earned: sql<number>`coalesce(sum(case when ${moneyTransactions.direction} = 'credit' and not ${moneyTransactions.transfer} and ${moneyTransactions.counted} then ${moneyTransactions.amountMinor} end), 0)`,
      })
      .from(moneyTransactions)
      .where(and(mine, gte(moneyTransactions.occurredAt, from), lt(moneyTransactions.occurredAt, to)));
    const [fresh] = await this.db
      .select({ n: sql<number>`count(*)` })
      .from(moneyTransactions)
      .where(and(mine, eq(moneyTransactions.reviewed, false)));
    const recent = await this.db
      .select({
        id: moneyTransactions.id,
        amountMinor: moneyTransactions.amountMinor,
        currency: moneyTransactions.currency,
        direction: moneyTransactions.direction,
        merchant: moneyTransactions.merchant,
        occurredAt: moneyTransactions.occurredAt,
        reviewed: moneyTransactions.reviewed,
        source: moneyTransactions.source,
        seenIn: moneyTransactions.seenIn,
        category: moneyCategories.name,
      })
      .from(moneyTransactions)
      .leftJoin(
        moneyCategories,
        and(eq(moneyCategories.id, moneyTransactions.categoryId), eq(moneyCategories.ownerId, a.userId)),
      )
      .where(mine)
      .orderBy(desc(moneyTransactions.occurredAt))
      .limit(8);
    const categories = await this.db
      .select({ id: moneyCategories.id, name: moneyCategories.name, slug: moneyCategories.slug })
      .from(moneyCategories)
      .where(
        and(
          eq(moneyCategories.ownerId, a.userId),
          isNull(moneyCategories.deletedAt),
          eq(moneyCategories.archived, false),
        ),
      );
    return {
      categories,
      month: `${w.y}-${String(w.m).padStart(2, '0')}`,
      spentMinor: Number(totals?.spent ?? 0),
      earnedMinor: Number(totals?.earned ?? 0),
      toReview: Number(fresh?.n ?? 0),
      /** captured payments waiting for a look (spec 0027 §E "To check") */
      toCheck: Number(fresh?.n ?? 0),
      recent: recent.map((r) => ({
        ...r,
        seenIn: r.seenIn.length ? r.seenIn : [r.source],
        occurredAt: r.occurredAt.toISOString(),
      })),
    };
  }

  /**
   * The month, read for the person (spec 0013): pace and forecast, safe to spend, unusual charges, duplicates, price
   * changes, subscriptions not tracked yet, bills this week, top merchants, payments without a category. Rules only.
   */
  /** "spent 240 lunch" as an entry to save (spec 0021 #6); null when there is no amount in it. */
  @Post('parse')
  @HttpCode(200)
  async parse(@Auth() a: AuthContext, @Body(new ZodPipe(SpendRequest)) b: SpendRequest) {
    const [s] = await this.db
      .select({ tz: todaySettings.timeZone })
      .from(todaySettings)
      .where(eq(todaySettings.ownerId, a.userId));
    const timeZone = s?.tz ?? 'Asia/Kolkata';
    const now = b.at ? new Date(b.at) : new Date();
    const e = parseSpend(b.text, { now, timeZone });
    if (!e) return { fields: null, said: null };
    const [category] = e.category
      ? await this.db
          .select({ id: moneyCategories.id })
          .from(moneyCategories)
          .where(
            and(
              eq(moneyCategories.ownerId, a.userId),
              eq(moneyCategories.slug, e.category),
              isNull(moneyCategories.deletedAt),
            ),
          )
      : [];
    return {
      fields: {
        amountMinor: e.amountMinor,
        direction: e.direction,
        merchant: e.merchant,
        note: e.note,
        categoryId: category?.id ?? null,
        occurredAt: occurredAtFor(e, now, timeZone).toISOString(),
      },
      said: `${e.direction === 'credit' ? 'Received' : 'Spent'} ₹${(e.amountMinor / 100).toLocaleString('en-IN')}${e.merchant || e.note ? ` · ${e.merchant || e.note}` : ''}`,
    };
  }

  @Get('insights')
  async insights(@Auth() a: AuthContext, @Query('month') monthQ?: string) {
    const [s] = await this.db
      .select({ tz: todaySettings.timeZone })
      .from(todaySettings)
      .where(eq(todaySettings.ownerId, a.userId));
    const tz = s?.tz ?? 'Asia/Kolkata';
    const now = new Date();
    const w = wallIn(now, tz);
    const current = `${w.y}-${String(w.m).padStart(2, '0')}`;
    const month = monthQ ?? current;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw badRequest('bad_month', 'Month is YYYY-MM.');
    const [y, m] = month.split('-').map(Number) as [number, number];
    // this month and the five before it: usual amounts, subscriptions, and how spending changed over six months
    const from = instantAt(y, m - 5, 1, 0, 0, tz);
    const to = instantAt(y, m + 1, 1, 0, 0, tz);
    const rows = await this.db
      .select()
      .from(moneyTransactions)
      .where(
        and(
          eq(moneyTransactions.ownerId, a.userId),
          isNull(moneyTransactions.deletedAt),
          gte(moneyTransactions.occurredAt, from),
          lt(moneyTransactions.occurredAt, to),
        ),
      )
      .limit(5000);
    const budgets = await this.db
      .select()
      .from(moneyBudgets)
      .where(and(eq(moneyBudgets.ownerId, a.userId), isNull(moneyBudgets.deletedAt)));
    const overall = budgets
      .filter((b) => !b.archived && b.categoryId === null && b.from <= month)
      .sort((p, q) => q.from.localeCompare(p.from))[0];
    const cats = await this.db
      .select({ id: moneyCategories.id, slug: moneyCategories.slug, name: moneyCategories.name })
      .from(moneyCategories)
      .where(and(eq(moneyCategories.ownerId, a.userId), isNull(moneyCategories.deletedAt)));
    const refundsCat = cats.find((c) => c.slug === 'refunds')?.id;
    const cards = await this.db
      .select({ id: moneyAccounts.id })
      .from(moneyAccounts)
      .where(
        and(
          eq(moneyAccounts.ownerId, a.userId),
          eq(moneyAccounts.kind, 'card'),
          isNull(moneyAccounts.deletedAt),
        ),
      );
    const cardIds = new Set(cards.map((c) => c.id));
    const txs = rows.map((t) => ({
      id: t.id,
      amountMinor: t.amountMinor,
      direction: t.direction as 'debit' | 'credit',
      occurredAt: t.occurredAt.toISOString(),
      merchant: t.merchant,
      categoryId: t.categoryId,
      transfer: t.transfer,
      counted: t.counted,
      reviewed: t.reviewed,
      refundOf: t.refundOf,
      refund: !!refundsCat && t.categoryId === refundsCat,
      source: t.source,
      accountId: t.accountId,
      groupId: t.groupId,
      dedupeKey: t.dedupeKey,
    }));
    // six months up to the last full one (spec 0034 §9), the same card the web works out for itself
    const last =
      month === current ? (m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`) : month;
    const change = spendChange({ txs, month: last, timeZone: tz, categories: cats, cardIds });
    return {
      ...moneyInsights({
        txs,
        quietCategoryIds: cats.filter((c) => c.slug === 'rent' || c.slug === 'bills').map((c) => c.id),
        upcomingDays: 14,
        month,
        timeZone: tz,
        now,
        budgetMinor: overall?.amountMinor ?? null,
        // repeating entries and bills are gone (spec 0034 §10)
        upcoming: [],
        tracked: [],
      }),
      change,
    };
  }

  /** What ORVYN learned about merchants from the person's answers (spec 0007 C1). */
  @Get('rules')
  rules(@Auth() a: AuthContext) {
    return this.review.rules(a.userId);
  }

  @Post('rules')
  @HttpCode(204)
  async remember(@Auth() a: AuthContext, @Body(new ZodPipe(Remember)) b: z.infer<typeof Remember>) {
    if (b.action === 'category' && !b.categoryId) throw badRequest('category_needed', 'Pick a category.');
    if (!(await this.review.remember(a.userId, b.merchant, b.action, b.categoryId ?? null, b.always)))
      throw notFound();
  }

  // ------------------------------------------------------------------ money with people (spec 0035 §3–§4)

  /** Each person and what they hold of mine (+) or I hold of theirs (−): always the sum of their entries. */
  @Get('people')
  people(@Auth() a: AuthContext) {
    return this.peopleSvc.balances(a.userId);
  }

  /** "Settle directly": one person pays another what I'd otherwise pass along. */
  @Post('people/settle')
  settleDirect(@Auth() a: AuthContext, @Body(new ZodPipe(SettleDirectRequest)) b: SettleDirectRequest) {
    return this.peopleSvc.settleDirect(a.userId, b);
  }

  /** "Was this payment with Ravi?" answered in the app. */
  @Post('people/answer')
  @HttpCode(204)
  async answerPerson(@Auth() a: AuthContext, @Body(new ZodPipe(PersonMatchAnswer)) b: PersonMatchAnswer) {
    if (!(await this.peopleSvc.answer(a.userId, b))) throw notFound();
  }

  @Post('people/undo/:txId')
  @HttpCode(204)
  async undoPerson(@Auth() a: AuthContext, @Param('txId', ParseUUIDPipe) txId: string) {
    if (!(await this.peopleSvc.undoFiled(a.userId, txId))) throw notFound();
  }

  @Get('people/rules')
  peopleRules(@Auth() a: AuthContext) {
    return this.peopleSvc.rules(a.userId);
  }

  @Delete('people/rules/:id')
  @HttpCode(204)
  async removePeopleRule(@Auth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    if (!(await this.peopleSvc.removeRule(a.userId, id))) throw notFound();
  }

  @Delete('rules/:id')
  @HttpCode(204)
  async removeRule(@Auth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    if (!(await this.review.removeRule(a.userId, id))) throw notFound();
  }

  /**
   * The starting categories, once per person (ids derived from the person and the slug, so two devices asking at
   * the same moment converge on the same rows). Renamed, hidden or deleted ones are never brought back.
   */
  @Post('setup')
  @HttpCode(200)
  async setup(@Auth() a: AuthContext) {
    const ids = DEFAULT_CATEGORIES.map((c) => v5(`${a.userId}|${c.slug}`, NS));
    const [any] = await this.db
      .select({ id: moneyCategories.id })
      .from(moneyCategories)
      .where(and(eq(moneyCategories.ownerId, a.userId)));
    if (any) return { created: 0 };
    await this.sync.pushAsServer(
      { ...a, deviceId: SERVER_DEVICE },
      DEFAULT_CATEGORIES.map((c, i) => ({
        entity: MONEY_CATEGORY,
        entityId: ids[i]!,
        op: 'upsert' as const,
        fields: { name: c.name, kind: c.kind, icon: c.icon, colour: c.colour, order: i, slug: c.slug },
      })),
    );
    return { created: DEFAULT_CATEGORIES.length };
  }
}
