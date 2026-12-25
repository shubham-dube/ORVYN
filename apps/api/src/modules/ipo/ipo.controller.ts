import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  ApplicationForSet,
  ApplicationNoSet,
  BookMappingSet,
  BookPersonSet,
  CaptchaAnswer,
  CaptchaAsk,
  BookQuery,
  ApplicationUpdate,
  IpoSettings,
  LedgerEntryInput,
  IpoDecisionBody,
  type IpoDecision,
  ManualFigures,
  MySale,
  NewIssue,
  NewRound,
  PartnerAction,
  PartnerFields,
  PartnersImport,
  PanSet,
  PlanRound,
  PoolMessageRequest,
  PoolTemplates,
  RosterSet,
  SourceFields,
} from '@orvyn/contracts';
import { z } from 'zod';
import { badRequest, notFound, tooMany } from '../../common/errors';
import { RateLimiter } from '../../common/redis.module';
import { Client, type ClientInfo } from '../../common/request';
import { ZodPipe } from '../../common/zod.pipe';
import { Auth, type AuthContext, Public, RequireEntitlement } from '../auth/auth.decorators';
import { IpoService } from './ipo.service';
import { PoolService } from './pool.service';
import { MineService } from './mine.service';
import { ChecksService } from './checks.service';
import { BookService } from './book.service';
import { MonthService } from './month.service';
import { ScreensService } from './screens.service';
import { SourcesService } from './sources.service';

const id = new ParseUUIDPipe();

/** The IPO desk (spec 0010 part A). */
@Controller('ipo')
@RequireEntitlement('ipo')
export class IpoController {
  constructor(
    private readonly ipo: IpoService,
    private readonly pool: PoolService,
    private readonly mine: MineService,
    private readonly checks: ChecksService,
    private readonly limiter: RateLimiter,
    private readonly months: MonthService,
    private readonly researcher: SourcesService,
    private readonly books: BookService,
    private readonly screens: ScreensService,
  ) {}

  // ---------------------------------------------------------------- the screens (spec 0035 §12)

  @Get('desk')
  desk(@Auth() a: AuthContext) {
    return this.screens.desk(a.userId);
  }

  @Get('people')
  peopleList(@Auth() a: AuthContext) {
    return this.screens.peopleList(a.userId);
  }

  @Get('people/:id')
  person(@Auth() a: AuthContext, @Param('id', id) pid: string) {
    return this.screens.person(a.userId, pid);
  }

  @Get('settle')
  settleScreen(@Auth() a: AuthContext) {
    return this.screens.settle(a.userId);
  }

  /** My round on this IPO's page; null without one. */
  @Get('issues/:id/round')
  async roundCard(@Auth() a: AuthContext, @Param('id', id) issueId: string) {
    return { round: await this.screens.roundCard(a.userId, issueId) };
  }

  @Get('issues/:id/allotment')
  allotment(@Auth() a: AuthContext, @Param('id', id) issueId: string) {
    return this.screens.allotment(a.userId, issueId);
  }

  /** Check allotment now, for everyone still without a result (me alone when there's no round). */
  @Post('issues/:id/allotment')
  @HttpCode(200)
  async checkAllotment(@Auth() a: AuthContext, @Param('id', id) issueId: string) {
    await this.ipo.visible(a.userId, issueId);
    if (!(await this.limiter.hit(`ipo:checks:${a.userId}`, 6, 3600)))
      throw tooMany('Checked a lot this hour. ORVYN keeps checking every 2 hours by itself.');
    await this.checks.runFor(a.userId, issueId);
    return this.screens.allotment(a.userId, issueId);
  }

  /** The registrar's captcha for one person: its picture, for me to read. */
  @Post('issues/:id/captcha')
  @HttpCode(200)
  async captcha(
    @Auth() a: AuthContext,
    @Param('id', id) issueId: string,
    @Body(new ZodPipe(CaptchaAsk)) b: CaptchaAsk,
  ) {
    await this.ipo.visible(a.userId, issueId);
    if (!(await this.limiter.hit(`ipo:captcha:${a.userId}`, 40, 3600))) throw tooMany();
    return this.checks.captcha(a.userId, issueId, b.applicationId);
  }

  @Post('issues/:id/captcha/answer')
  @HttpCode(200)
  async answerCaptcha(
    @Auth() a: AuthContext,
    @Param('id', id) issueId: string,
    @Body(new ZodPipe(CaptchaAnswer)) b: CaptchaAnswer,
  ) {
    await this.ipo.visible(a.userId, issueId);
    if (!(await this.limiter.hit(`ipo:captcha:${a.userId}`, 40, 3600))) throw tooMany();
    return this.checks.answerCaptcha(a.userId, issueId, b);
  }

  /** Someone applies for themselves: OK, or ask someone else in their place. */
  @Post('pool/applications/:id/own-ok')
  @HttpCode(200)
  ownOk(@Auth() a: AuthContext, @Param('id', id) aid: string) {
    return this.screens.ackOwn(a.userId, aid);
  }

  @Post('pool/applications/:id/instead')
  @HttpCode(200)
  instead(
    @Auth() a: AuthContext,
    @Param('id', id) aid: string,
    @Body(new ZodPipe(z.object({ partnerId: z.string().uuid() }))) b: { partnerId: string },
  ) {
    return this.screens.instead(a.userId, aid, b.partnerId);
  }

  /** Applied for a backer with their money, or mine again (spec 0035 §3). */
  @Put('pool/applications/:id/for')
  setFor(
    @Auth() a: AuthContext,
    @Param('id', id) aid: string,
    @Body(new ZodPipe(ApplicationForSet)) b: ApplicationForSet,
  ) {
    return this.pool.setFor(a.userId, aid, b.forPartnerId);
  }

  // ---------------------------------------------------------------- the Book (spec 0035 §10, ADR-0029)

  @Get('book')
  book(@Auth() a: AuthContext, @Query(new ZodPipe(BookQuery)) q: BookQuery) {
    return this.books.book(a.userId, q);
  }

  /** The Book as an Excel file, with the same filters. */
  @Get('book/export')
  async exportBook(
    @Auth() a: AuthContext,
    @Query(new ZodPipe(BookQuery)) q: BookQuery,
    @Res() res: FastifyReply,
  ) {
    const bytes = await this.books.exportXlsx(a.userId, q);
    return res
      .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header(
        'content-disposition',
        `attachment; filename="orvyn-ipo-book${q.year ? `-${q.year}` : ''}.xlsx"`,
      )
      .header('cache-control', 'no-store')
      .send(bytes);
  }

  /** A sheet's bytes as the body, its name in `x-file-name`: read in memory; the answer is a preview. */
  @Post('book/imports')
  @HttpCode(200)
  async importBook(
    @Auth() a: AuthContext,
    @Req() req: FastifyRequest,
    @Headers('x-file-name') name: string | undefined,
  ) {
    if (!(await this.limiter.hit(`ipo:book:${a.userId}`, 20, 3600)))
      throw tooMany('Many sheets this hour. Try again later.');
    const body = req.body;
    if (!(body instanceof Buffer) || !body.length)
      throw badRequest('file_expected', 'Send the sheet’s bytes as the request body.');
    let decoded = 'sheet.xlsx';
    try {
      decoded = decodeURIComponent(name ?? decoded);
    } catch {
      /* keep the default */
    }
    return this.books.read(a.userId, new Uint8Array(body), decoded);
  }

  @Get('book/imports/:id')
  importPreview(@Auth() a: AuthContext, @Param('id', id) importId: string) {
    return this.books.preview(a.userId, importId);
  }

  @Put('book/imports/:id/mapping')
  importMapping(
    @Auth() a: AuthContext,
    @Param('id', id) importId: string,
    @Body(new ZodPipe(BookMappingSet)) b: BookMappingSet,
  ) {
    return this.books.setMapping(a.userId, importId, b.mapping);
  }

  /** Who a name in the sheet is: someone new, or this partner. */
  @Put('book/imports/:id/person')
  importPerson(
    @Auth() a: AuthContext,
    @Param('id', id) importId: string,
    @Body(new ZodPipe(BookPersonSet)) b: BookPersonSet,
  ) {
    return this.books.setPerson(a.userId, importId, b);
  }

  @Post('book/imports/:id/confirm')
  @HttpCode(200)
  confirmImport(@Auth() a: AuthContext, @Param('id', id) importId: string) {
    return this.books.confirm(a.userId, importId);
  }

  /** Drop a preview, or take back a confirmed import. */
  @Delete('book/imports/:id')
  discardImport(@Auth() a: AuthContext, @Param('id', id) importId: string) {
    return this.books.discard(a.userId, importId);
  }

  // ---------------------------------------------------------------- decide (spec 0035 §8)

  /** Plan the next 30 days (or a calendar month) on one timeline: the peak and the card cash it needs. */
  @Get('month')
  month(@Auth() a: AuthContext, @Query('month') month?: string, @Query('who') who?: string) {
    return this.months.month(
      a.userId,
      month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : undefined,
      who === 'ready' ? 'ready' : 'all',
    );
  }

  /** Research it now (the card is otherwise written once its prospectus is found, and again on its close day). */
  @Post('issues/:id/research')
  @HttpCode(200)
  async research(@Auth() a: AuthContext, @Param('id', id) issueId: string) {
    if (!(await this.limiter.hit(`ipo:research:${a.userId}`, 5, 3600)))
      throw tooMany('Researched a lot this hour. Try again later.');
    const r = await this.researcher.research(issueId);
    if (!r) throw notFound();
    return r;
  }

  @Get('issues')
  list(@Auth() a: AuthContext, @Query('when') when?: string, @Query('type') type?: string) {
    return this.ipo.list(
      a.userId,
      when === 'closed' || when === 'listed' ? when : 'current',
      type === 'mainboard' || type === 'sme' || type === 'all' ? type : undefined,
    );
  }

  /** I'll apply · Skip · Applied · Allotted · Not allotted (spec 0016 A5); null takes it back. */
  @Put('issues/:id/decision')
  async decide(
    @Auth() a: AuthContext,
    @Param('id', id) issueId: string,
    @Body(new ZodPipe(IpoDecisionBody)) b: { decision: IpoDecision | null },
  ) {
    await this.ipo.visible(a.userId, issueId);
    return this.ipo.decide(a.userId, issueId, b.decision);
  }

  @Get('issues/:id')
  detail(@Auth() a: AuthContext, @Param('id', id) issueId: string) {
    return this.ipo.detail(a.userId, issueId);
  }

  @Post('issues')
  add(@Body(new ZodPipe(NewIssue)) b: NewIssue) {
    return this.ipo.addIssue(b);
  }

  @Put('issues/:id/figures')
  async figures(
    @Auth() a: AuthContext,
    @Param('id', id) issueId: string,
    @Body(new ZodPipe(ManualFigures)) b: ManualFigures,
  ) {
    await this.ipo.visible(a.userId, issueId);
    return this.ipo.setFigures(issueId, b);
  }

  @Delete('issues/:id/figures')
  async clear(@Auth() a: AuthContext, @Param('id', id) issueId: string) {
    await this.ipo.visible(a.userId, issueId);
    await this.ipo.clearFigures(issueId);
    return { ok: true };
  }

  /** My own application's lots, allotment and sale, for the Book (spec 0035 §10). */
  @Put('issues/:id/mine')
  async mySale(
    @Auth() a: AuthContext,
    @Param('id', id) issueId: string,
    @Body(new ZodPipe(MySale)) b: MySale,
  ) {
    await this.ipo.visible(a.userId, issueId);
    return this.ipo.setMine(a.userId, issueId, b);
  }

  @Put('issues/:id/star')
  async star(
    @Auth() a: AuthContext,
    @Param('id', id) issueId: string,
    @Body(new ZodPipe(z.object({ on: z.boolean() }))) b: { on: boolean },
  ) {
    await this.ipo.visible(a.userId, issueId);
    await this.ipo.star(a.userId, issueId, b.on);
    return { ok: true };
  }

  @Get('open')
  open(@Auth() a: AuthContext) {
    return this.ipo.open(a.userId);
  }

  @Get('settings')
  settings(@Auth() a: AuthContext) {
    return this.ipo.settings(a.userId);
  }

  @Put('settings')
  save(@Auth() a: AuthContext, @Body(new ZodPipe(IpoSettings)) b: IpoSettings) {
    return this.ipo.saveSettings(a.userId, b);
  }

  // ------------------------------------------------------------------ the Pool (part B)

  @Get('pool/summary')
  summary(@Auth() a: AuthContext) {
    return this.pool.summary(a.userId);
  }

  @Get('pool/partners')
  partners(@Auth() a: AuthContext) {
    return this.pool.partnersView(a.userId);
  }

  /** Several people at once, from contacts or a .vcf (spec 0035 §9). */
  @Post('pool/partners/import')
  @HttpCode(200)
  importPartners(@Auth() a: AuthContext, @Body(new ZodPipe(PartnersImport)) b: PartnersImport) {
    return this.pool.importPartners(a.userId, b);
  }

  /** ORVYN suggested Quiet: agree, or not now. */
  @Post('pool/partners/:id/quiet')
  @HttpCode(200)
  quiet(
    @Auth() a: AuthContext,
    @Param('id', id) pid: string,
    @Body(new ZodPipe(z.object({ agree: z.boolean() }))) b: { agree: boolean },
  ) {
    return this.pool.answerQuiet(a.userId, pid, b.agree);
  }

  @Post('pool/partners')
  addPartner(@Auth() a: AuthContext, @Body(new ZodPipe(PartnerFields)) b: PartnerFields) {
    return this.pool.savePartner(a.userId, null, b);
  }

  @Put('pool/partners/:id')
  editPartner(
    @Auth() a: AuthContext,
    @Param('id', id) pid: string,
    @Body(new ZodPipe(PartnerFields)) b: PartnerFields,
  ) {
    return this.pool.savePartner(a.userId, pid, b);
  }

  @Post('pool/partners/:id/link')
  @HttpCode(200)
  link(@Auth() a: AuthContext, @Param('id', id) pid: string) {
    return this.pool.createLink(a.userId, pid);
  }

  @Delete('pool/partners/:id/link')
  async unlink(@Auth() a: AuthContext, @Param('id', id) pid: string) {
    await this.pool.revokeLinks(a.userId, pid);
    return { ok: true };
  }

  @Get('pool/sources')
  sources(@Auth() a: AuthContext) {
    return this.pool.sources(a.userId);
  }

  @Post('pool/sources')
  addSource(@Auth() a: AuthContext, @Body(new ZodPipe(SourceFields)) b: SourceFields) {
    return this.pool.saveSource(a.userId, null, b);
  }

  @Put('pool/sources/:id')
  editSource(
    @Auth() a: AuthContext,
    @Param('id', id) sid: string,
    @Body(new ZodPipe(SourceFields)) b: SourceFields,
  ) {
    return this.pool.saveSource(a.userId, sid, b);
  }

  @Get('pool/ledger')
  ledger(
    @Auth() a: AuthContext,
    @Query('partnerId') partnerId?: string,
    @Query('sourceId') sourceId?: string,
    @Query('roundId') roundId?: string,
  ) {
    const uuid = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);
    return this.pool.ledger(a.userId, {
      partnerId: uuid(partnerId),
      sourceId: uuid(sourceId),
      roundId: uuid(roundId),
    });
  }

  @Post('pool/ledger')
  record(@Auth() a: AuthContext, @Body(new ZodPipe(LedgerEntryInput)) b: LedgerEntryInput) {
    return this.pool.record(a.userId, b);
  }

  @Delete('pool/ledger/:id')
  async unrecord(@Auth() a: AuthContext, @Param('id', id) eid: string) {
    if (!(await this.pool.unrecord(a.userId, eid))) throw notFound();
    return { ok: true };
  }

  @Get('pool/rounds')
  rounds(@Auth() a: AuthContext) {
    return this.pool.rounds(a.userId);
  }

  @Post('pool/rounds')
  createRound(@Auth() a: AuthContext, @Body(new ZodPipe(NewRound)) b: NewRound) {
    return this.pool.createRound(a.userId, b);
  }

  /** "Not this IPO" (spec 0035 §6): the blocked money read from my bank isn't for this one. */
  @Post('mine/holds/:id/not-this')
  @HttpCode(204)
  async notThis(@Auth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    if (!(await this.mine.notThis(a.userId, id))) throw notFound();
  }

  /** Plan it (spec 0035 §2): the round fills itself from each partner's way of working. */
  @Post('pool/plan')
  @HttpCode(200)
  plan(@Auth() a: AuthContext, @Body(new ZodPipe(PlanRound)) b: PlanRound) {
    return this.pool.planRound(a.userId, b);
  }

  /** Ask and tell: one queue, Apply now for whoever will apply, Ask for the rest. */
  @Post('pool/rounds/:id/ask')
  @HttpCode(200)
  ask(@Auth() a: AuthContext, @Param('id', id) rid: string) {
    return this.pool.askRound(a.userId, rid);
  }

  // ---------------------------------------------------------------- allotment checks (spec 0035 §5)

  /** A partner's PAN (kept sealed, shown masked) or Vault only. */
  @Put('pool/partners/:id/pan')
  partnerPan(@Auth() a: AuthContext, @Param('id', id) pid: string, @Body(new ZodPipe(PanSet)) b: PanSet) {
    return this.checks.setPartnerPan(a.userId, pid, b);
  }

  @Get('pool/me/pan')
  myPan(@Auth() a: AuthContext) {
    return this.checks.myPan(a.userId);
  }

  @Put('pool/me/pan')
  setMyPan(@Auth() a: AuthContext, @Body(new ZodPipe(PanSet)) b: PanSet) {
    return this.checks.setMyPan(a.userId, b);
  }

  @Put('pool/applications/:id/number')
  applicationNo(
    @Auth() a: AuthContext,
    @Param('id', id) appId: string,
    @Body(new ZodPipe(ApplicationNoSet)) b: ApplicationNoSet,
  ) {
    return this.checks.setApplicationNo(a.userId, appId, b);
  }

  @Get('pool/rounds/:id/checks')
  roundChecks(@Auth() a: AuthContext, @Param('id', id) rid: string) {
    return this.checks.roundChecks(a.userId, rid);
  }

  /** Check allotment now: asks the registrar for everyone in the round still without a result. */
  @Post('pool/rounds/:id/checks')
  @HttpCode(200)
  async runChecks(@Auth() a: AuthContext, @Param('id', id) rid: string) {
    if (!(await this.limiter.hit(`ipo:checks:${a.userId}`, 6, 3600)))
      throw tooMany('Checked a lot this hour. ORVYN keeps checking every 2 hours by itself.');
    return this.checks.runRound(a.userId, rid);
  }

  @Get('pool/rounds/:id')
  round(@Auth() a: AuthContext, @Param('id', id) rid: string) {
    return this.pool.roundView(a.userId, rid);
  }

  /** Add people or move them, one or many (spec 0018 A). */
  @Put('pool/rounds/:id/partners')
  roster(@Auth() a: AuthContext, @Param('id', id) rid: string, @Body(new ZodPipe(RosterSet)) b: RosterSet) {
    return this.pool.setRoster(a.userId, rid, b);
  }

  @Delete('pool/rounds/:id/partners/:partnerId')
  unroster(@Auth() a: AuthContext, @Param('id', id) rid: string, @Param('partnerId', id) pid: string) {
    return this.pool.removeFromRound(a.userId, rid, pid);
  }

  /** The WhatsApp message for each person, in my words (spec 0018 D). */
  @Post('pool/rounds/:id/messages')
  @HttpCode(200)
  messages(
    @Auth() a: AuthContext,
    @Param('id', id) rid: string,
    @Body(new ZodPipe(PoolMessageRequest)) b: PoolMessageRequest,
  ) {
    return this.pool.messages(a.userId, rid, b);
  }

  @Get('pool/templates')
  templates(@Auth() a: AuthContext) {
    return this.pool.templates(a.userId);
  }

  @Put('pool/templates')
  saveTemplates(@Auth() a: AuthContext, @Body(new ZodPipe(PoolTemplates)) b: PoolTemplates) {
    return this.pool.saveTemplates(a.userId, b);
  }

  @Post('pool/applications/:id/undo')
  @HttpCode(200)
  undo(@Auth() a: AuthContext, @Param('id', id) aid: string) {
    return this.pool.undo(a.userId, aid);
  }

  @Put('pool/applications/:id')
  update(
    @Auth() a: AuthContext,
    @Param('id', id) aid: string,
    @Body(new ZodPipe(ApplicationUpdate)) b: ApplicationUpdate,
  ) {
    return this.pool.updateApplication(a.userId, aid, b);
  }

  @Post('pool/applications/:id/settle')
  @HttpCode(200)
  settle(
    @Auth() a: AuthContext,
    @Param('id', id) aid: string,
    @Body(
      new ZodPipe(
        z.object({
          returned: z.number().min(0).max(100_000_000).default(0),
          method: z.string().max(30).default('UPI'),
          sourceId: z.string().uuid().nullable().default(null),
        }),
      ),
    )
    b: { returned: number; method: string; sourceId: string | null },
  ) {
    return this.pool.settle(a.userId, aid, b);
  }
}

/** A partner's private page (ADR-0013): no account, one partner's own items, rate-limited. */
@Controller('pool-links')
export class PartnerLinkController {
  constructor(
    private readonly pool: PoolService,
    private readonly limiter: RateLimiter,
  ) {}

  private async guard(c: ClientInfo) {
    if (!(await this.limiter.hit(`pool-link:${c.ip}`, 60, 600))) throw tooMany();
  }

  @Public()
  @Get(':token')
  async page(@Param('token') token: string, @Client() c: ClientInfo) {
    await this.guard(c);
    const p = await this.pool.partnerPage(token);
    if (!p) throw notFound('link_gone', 'This link has expired or was turned off. Ask for a new one.');
    return p;
  }

  @Public()
  @Post(':token/applications/:id')
  @HttpCode(200)
  async act(
    @Param('token') token: string,
    @Param('id', id) aid: string,
    @Body(new ZodPipe(PartnerAction)) b: PartnerAction,
    @Client() c: ClientInfo,
  ) {
    await this.guard(c);
    const p = await this.pool.partnerAct(token, aid, b);
    if (!p) throw notFound('link_gone', 'This link has expired or was turned off. Ask for a new one.');
    return p;
  }
}
