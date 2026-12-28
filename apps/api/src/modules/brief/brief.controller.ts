import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import {
  BriefPlan,
  BriefSettings,
  HomeActBody,
  HomeCloseBody,
  HomeLeftBody,
  HomeSettings,
  HomeSnoozeBody,
} from '@orvyn/contracts';
import { ZodPipe } from '../../common/zod.pipe';
import { Auth, type AuthContext, RequireEntitlement } from '../auth/auth.decorators';
import { BriefService } from './brief.service';
import { HomeService } from './home.service';

/** The Brief (spec 0009). Every call is the person's own; each section also checks its module. */
@Controller('brief')
@RequireEntitlement('brief')
export class BriefController {
  constructor(private readonly brief: BriefService) {}

  @Get('today')
  today(@Auth() a: AuthContext) {
    return this.brief.today(a.userId);
  }

  @Post('today/refresh')
  @HttpCode(200)
  refresh(@Auth() a: AuthContext) {
    return this.brief.today(a.userId, true);
  }

  @Get('history')
  history(@Auth() a: AuthContext, @Query('days') days?: string) {
    return this.brief.history(a.userId, Math.min(Math.max(Number(days) || 7, 1), 31));
  }

  /** Plan it: a focus task into its free slot (spec 0016 B1). */
  @Post('plan')
  @HttpCode(200)
  plan(@Auth() a: AuthContext, @Body(new ZodPipe(BriefPlan)) b: BriefPlan) {
    return this.brief.plan(a.userId, b);
  }

  /** Places for the weather (Open-Meteo geocoding). */
  @Get('places')
  places(@Query('q') q?: string) {
    return this.brief.places((q ?? '').slice(0, 80));
  }

  @Get('settings')
  settings(@Auth() a: AuthContext) {
    return this.brief.settings(a.userId);
  }

  @Put('settings')
  save(@Auth() a: AuthContext, @Body(new ZodPipe(BriefSettings)) body: BriefSettings) {
    return this.brief.saveSettings(a.userId, body);
  }
}

/**
 * Home in one call (spec 0017 A, Home v2 spec 0029): each part checks its own module; every act checks the module of
 * the item it acts on. Item ids are URI-encoded (`due:bill:<id>` …).
 */
@Controller('home')
export class HomeController {
  constructor(private readonly home: HomeService) {}

  @Get()
  view(@Auth() a: AuthContext) {
    return this.home.home(a.userId);
  }

  @Get('settings')
  settings(@Auth() a: AuthContext) {
    return this.home.settings(a.userId);
  }

  @Put('settings')
  save(@Auth() a: AuthContext, @Body(new ZodPipe(HomeSettings)) body: HomeSettings) {
    return this.home.saveSettings(a.userId, body);
  }

  /** Close the day (spec 0038 §3): what was picked is tomorrow's. */
  @Post('close')
  @HttpCode(200)
  close(@Auth() a: AuthContext, @Body(new ZodPipe(HomeCloseBody)) b: HomeCloseBody) {
    return this.home.close(a.userId, b.picks);
  }

  @Post('left/:taskId')
  @HttpCode(200)
  left(
    @Auth() a: AuthContext,
    @Param('taskId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(HomeLeftBody)) b: HomeLeftBody,
  ) {
    return this.home.leftOver(a.userId, id, b.to);
  }

  @Post('items/:id/act')
  @HttpCode(200)
  act(@Auth() a: AuthContext, @Param('id') id: string, @Body(new ZodPipe(HomeActBody)) b: HomeActBody) {
    return this.home.act(a.userId, id, b);
  }

  @Post('items/:id/snooze')
  @HttpCode(200)
  snooze(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Body(new ZodPipe(HomeSnoozeBody)) b: HomeSnoozeBody,
  ) {
    return this.home.snooze(a.userId, id, b.until);
  }

  /** undo a snooze or a dismissal */
  @Post('items/:id/restore')
  @HttpCode(200)
  restore(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.home.restore(a.userId, id);
  }

  @Post('items/:id/dismiss')
  @HttpCode(200)
  dismiss(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.home.dismiss(a.userId, id);
  }
}
