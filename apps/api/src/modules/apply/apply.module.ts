import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApplyAnswerInput,
  ApplyAnswerRequest,
  ApplyBatchRequest,
  ApplyChangedRequest,
  ApplyCodeRequest,
  ApplyEditRequest,
  ApplyFactRequest,
  ApplyFilledRequest,
  ApplyLastRequest,
  ApplyMdRequest,
  ApplyNextRequest,
  ApplyPageRequest,
  ApplyPermitRequest,
  ApplyPrefs,
  ApplyResume,
  ApplyRewriteRequest,
  ApplySentRequest,
  type ApplySettings,
  ApplySettingsPatch,
  ApplySettleRequest,
  ApplyStepRequest,
  ApplyStopRequest,
  ApplyWayRequest,
} from '@orvyn/contracts';
import { z } from 'zod';
import { Seal } from '../../common/seal';
import { ZodPipe } from '../../common/zod.pipe';
import { Auth, type AuthContext, RequireEntitlement } from '../auth/auth.decorators';
import { ConnectionsModule } from '../connections/connections.module';
import { FillModule } from '../fill/fill.module';
import { SyncModule } from '../sync/sync.module';
import { ApplyMail } from './apply.mail';
import { ApplyResolver } from './apply.resolver';
import { ApplyService } from './apply.service';
import { ApplyStore } from './apply.store';
import { ApplyWork } from './apply.work';

const Id = () => Param('id', new ParseUUIDPipe());
const Yes = z.object({ yes: z.boolean() });
const MatchBody = z.object({ applicationId: z.string().uuid().nullable() });

/** Apply, my half (spec 0036): web and phone, and the extension's side panel. */
@Controller('apply')
@RequireEntitlement('jobs')
export class ApplyController {
  constructor(
    private readonly apply: ApplyService,
    private readonly mail: ApplyMail,
  ) {}

  @Get()
  home(@Auth() a: AuthContext) {
    return this.apply.home(a.userId);
  }
  @Post('batches')
  @HttpCode(200)
  batch(@Auth() a: AuthContext, @Body(new ZodPipe(ApplyBatchRequest)) b: ApplyBatchRequest) {
    return this.apply.batch(a.userId, b);
  }

  @Get('applications/:id')
  view(@Auth() a: AuthContext, @Id() id: string) {
    return this.apply.view(a.userId, id);
  }
  @Post('applications/:id/answer')
  @HttpCode(200)
  answer(
    @Auth() a: AuthContext,
    @Id() id: string,
    @Body(new ZodPipe(ApplyAnswerRequest)) b: ApplyAnswerRequest,
  ) {
    return this.apply.answer(a.userId, id, b);
  }
  @Post('applications/:id/edit')
  @HttpCode(200)
  edit(@Auth() a: AuthContext, @Id() id: string, @Body(new ZodPipe(ApplyEditRequest)) b: ApplyEditRequest) {
    return this.apply.edit(a.userId, id, b.key, b.value);
  }
  @Post('applications/:id/rewrite')
  @HttpCode(200)
  rewrite(
    @Auth() a: AuthContext,
    @Id() id: string,
    @Body(new ZodPipe(ApplyRewriteRequest)) b: ApplyRewriteRequest,
  ) {
    return this.apply.rewrite(a.userId, id, b.key, b.how);
  }
  @Post('applications/:id/submit')
  @HttpCode(200)
  submit(@Auth() a: AuthContext, @Id() id: string) {
    return this.apply.submit(a.userId, id);
  }
  @Post('applications/:id/stop')
  @HttpCode(200)
  stop(@Auth() a: AuthContext, @Id() id: string) {
    return this.apply.stop(a.userId, id);
  }
  @Post('applications/:id/continue')
  @HttpCode(200)
  resume(@Auth() a: AuthContext, @Id() id: string) {
    return this.apply.resume(a.userId, id);
  }
  @Post('applications/:id/skip')
  @HttpCode(200)
  skip(@Auth() a: AuthContext, @Id() id: string) {
    return this.apply.skip(a.userId, id);
  }
  @Post('applications/:id/sent')
  @HttpCode(200)
  sent(@Auth() a: AuthContext, @Id() id: string) {
    return this.apply.markSent(a.userId, id);
  }
  @Delete('applications/:id')
  remove(@Auth() a: AuthContext, @Id() id: string) {
    return this.apply.remove(a.userId, id);
  }

  @Get('settings')
  settings(@Auth() a: AuthContext) {
    return this.apply.settings(a.userId);
  }
  @Put('settings')
  save(@Auth() a: AuthContext, @Body(new ZodPipe(ApplySettingsPatch)) b: Partial<ApplySettings>) {
    return this.apply.saveSettings(a.userId, b);
  }

  @Get('profile')
  profile(@Auth() a: AuthContext) {
    return this.apply.profile(a.userId);
  }
  @Post('profile/md')
  @HttpCode(200)
  md(@Auth() a: AuthContext, @Body(new ZodPipe(ApplyMdRequest)) b: ApplyMdRequest) {
    return this.apply.upload(a.userId, b.name ?? 'profile.md', b.text);
  }
  @Post('profile/confirm')
  @HttpCode(200)
  confirm(@Auth() a: AuthContext, @Body(new ZodPipe(Yes)) b: { yes: boolean }) {
    return this.apply.confirm(a.userId, b.yes);
  }
  @Put('profile/fact')
  fact(@Auth() a: AuthContext, @Body(new ZodPipe(ApplyFactRequest)) b: ApplyFactRequest) {
    return this.apply.fact(a.userId, b);
  }
  @Post('profile/settle')
  @HttpCode(200)
  settle(@Auth() a: AuthContext, @Body(new ZodPipe(ApplySettleRequest)) b: ApplySettleRequest) {
    return this.apply.settle(a.userId, b.key, b.value);
  }
  @Put('profile/prefs')
  prefs(@Auth() a: AuthContext, @Body(new ZodPipe(ApplyPrefs)) b: ApplyPrefs) {
    return this.apply.prefs(a.userId, b);
  }
  @Put('profile/resumes')
  resumeFile(@Auth() a: AuthContext, @Body(new ZodPipe(ApplyResume)) b: ApplyResume) {
    return this.apply.resumeFile(a.userId, b);
  }
  @Delete('profile/resumes/:id')
  removeResume(@Auth() a: AuthContext, @Id() id: string) {
    return this.apply.removeResume(a.userId, id);
  }

  @Get('answers')
  answers(@Auth() a: AuthContext) {
    return this.apply.answers(a.userId);
  }
  @Post('answers')
  @HttpCode(200)
  addAnswer(@Auth() a: AuthContext, @Body(new ZodPipe(ApplyAnswerInput)) b: ApplyAnswerInput) {
    return this.apply.saveAnswer(a.userId, null, b);
  }
  @Put('answers/:id')
  saveAnswer(
    @Auth() a: AuthContext,
    @Id() id: string,
    @Body(new ZodPipe(ApplyAnswerInput)) b: ApplyAnswerInput,
  ) {
    return this.apply.saveAnswer(a.userId, id, b);
  }
  @Delete('answers/:id')
  removeAnswer(@Auth() a: AuthContext, @Id() id: string) {
    return this.apply.removeAnswer(a.userId, id);
  }

  @Get('numbers')
  numbers(@Auth() a: AuthContext, @Query('days') days?: string) {
    return this.apply.numbers(a.userId, Math.min(365, Math.max(1, Number(days) || 30)));
  }

  @Post('mails/check')
  @HttpCode(200)
  async check(@Auth() a: AuthContext) {
    return { found: await this.mail.read(a.userId) };
  }
  @Post('mails/:id/seen')
  @HttpCode(200)
  seen(@Auth() a: AuthContext, @Id() id: string) {
    return this.mail.seen(a.userId, id);
  }
  @Post('mails/:id/today')
  @HttpCode(200)
  today(@Auth() a: AuthContext, @Id() id: string) {
    return this.mail.toToday(a.userId, id);
  }
  @Post('mails/:id/match')
  @HttpCode(200)
  match(
    @Auth() a: AuthContext,
    @Id() id: string,
    @Body(new ZodPipe(MatchBody)) b: { applicationId: string | null },
  ) {
    return this.mail.match(a.userId, id, b.applicationId);
  }
}

/** The extension's half: each call names the application it holds; another Chrome's is refused. */
@Controller('apply/work')
@RequireEntitlement('jobs')
export class ApplyWorkController {
  constructor(
    private readonly work: ApplyWork,
    private readonly apply: ApplyService,
    private readonly mail: ApplyMail,
  ) {}

  @Post('next')
  @HttpCode(200)
  next(@Auth() a: AuthContext, @Body(new ZodPipe(ApplyNextRequest)) b: ApplyNextRequest) {
    return this.work.next(a.userId, a.deviceId, b);
  }
  @Post(':id/page')
  @HttpCode(200)
  page(@Auth() a: AuthContext, @Id() id: string, @Body(new ZodPipe(ApplyPageRequest)) b: ApplyPageRequest) {
    return this.work.page(a.userId, a.deviceId, id, b.page);
  }
  @Post(':id/filled')
  @HttpCode(200)
  filled(
    @Auth() a: AuthContext,
    @Id() id: string,
    @Body(new ZodPipe(ApplyFilledRequest)) b: ApplyFilledRequest,
  ) {
    return this.work.filled(a.userId, a.deviceId, id, b);
  }
  @Post(':id/last')
  @HttpCode(200)
  last(@Auth() a: AuthContext, @Id() id: string, @Body(new ZodPipe(ApplyLastRequest)) b: ApplyLastRequest) {
    return this.work.last(a.userId, a.deviceId, id, b);
  }
  @Post(':id/permit')
  @HttpCode(200)
  permit(
    @Auth() a: AuthContext,
    @Id() id: string,
    @Body(new ZodPipe(ApplyPermitRequest)) b: ApplyPermitRequest,
  ) {
    return this.work.permit(a.userId, a.deviceId, id, b.page);
  }
  @Post(':id/sent')
  @HttpCode(200)
  sent(@Auth() a: AuthContext, @Id() id: string, @Body(new ZodPipe(ApplySentRequest)) b: ApplySentRequest) {
    return this.work.sent(a.userId, id, b);
  }
  @Post(':id/stop')
  @HttpCode(200)
  stop(@Auth() a: AuthContext, @Id() id: string, @Body(new ZodPipe(ApplyStopRequest)) b: ApplyStopRequest) {
    return this.work.stop(a.userId, a.deviceId, id, b);
  }
  @Post(':id/changed')
  @HttpCode(200)
  async changed(
    @Auth() a: AuthContext,
    @Id() id: string,
    @Body(new ZodPipe(ApplyChangedRequest)) b: ApplyChangedRequest,
  ) {
    const mine = await this.work.changed(a.userId, id, b);
    for (const m of mine) await this.apply.learn(a.userId, m.label, m.value, m.company, m.country);
    return { learned: mine.length };
  }
  @Post(':id/step')
  @HttpCode(200)
  step(@Auth() a: AuthContext, @Id() id: string, @Body(new ZodPipe(ApplyStepRequest)) b: ApplyStepRequest) {
    return this.work.step(a.userId, a.deviceId, id, b);
  }
  @Post(':id/way')
  @HttpCode(200)
  way(@Auth() a: AuthContext, @Id() id: string, @Body(new ZodPipe(ApplyWayRequest)) b: ApplyWayRequest) {
    return this.work.way(a.userId, a.deviceId, id, b.page);
  }
  @Post(':id/code')
  @HttpCode(200)
  code(@Auth() a: AuthContext, @Id() id: string, @Body(new ZodPipe(ApplyCodeRequest)) b: ApplyCodeRequest) {
    return this.mail.code(a.userId, a.deviceId, id, b.host);
  }
}

/** Apply (spec 0036, ADR-0031, ADR-0032). Owns the apply_* tables; my facts stay in `fill`. */
@Module({
  imports: [FillModule, ConnectionsModule, SyncModule],
  providers: [ApplyStore, ApplyResolver, ApplyWork, ApplyService, ApplyMail, Seal],
  controllers: [ApplyWorkController, ApplyController],
})
export class ApplyModule {}
