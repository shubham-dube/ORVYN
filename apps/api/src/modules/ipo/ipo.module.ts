import { Module } from '@nestjs/common';
import { ENV, type Env } from '../../config/env';
import { AiModule } from '../ai/ai.module';
import { MoneyModule } from '../money/money.module';
import { SyncModule } from '../sync/sync.module';
import { IpoFeed, IpoGuruFeed, NoFeed } from './feed';
import { IpoController, PartnerLinkController } from './ipo.controller';
import { IpoService } from './ipo.service';
import { PoolService } from './pool.service';
import { MineService } from './mine.service';
import { ChecksService } from './checks.service';
import { SourcesService } from './sources.service';
import { BookService } from './book.service';
import { MonthService } from './month.service';
import { ScreensService } from './screens.service';

/** The IPO desk and the IPO Pool (spec 0010). Owns every ipo_* table. */
@Module({
  imports: [SyncModule, MoneyModule, AiModule],
  providers: [
    IpoService,
    PoolService,
    MineService,
    ChecksService,
    SourcesService,
    MonthService,
    BookService,
    ScreensService,
    {
      provide: IpoFeed,
      inject: [ENV],
      useFactory: (env: Env) => (env.IPO_FEED === 'ipoguru' ? new IpoGuruFeed(env) : new NoFeed()),
    },
  ],
  controllers: [IpoController, PartnerLinkController],
  exports: [IpoService, PoolService, ScreensService],
})
export class IpoModule {}
