import { Module } from '@nestjs/common';
import { ConnectionsModule } from '../connections/connections.module';
import { InboxModule } from '../inbox/inbox.module';
import { DropModule } from '../drop/drop.module';
import { IpoModule } from '../ipo/ipo.module';
import { MoneyModule } from '../money/money.module';
import { BriefOutside } from './brief.outside';
import { SyncModule } from '../sync/sync.module';
import { BriefController, HomeController } from './brief.controller';
import { BriefService } from './brief.service';
import { HomeService } from './home.service';

/** The Brief (spec 0009) and Home (spec 0017 A, 0029): owns brief_settings, briefs, brief_nudges, home_item_state, home_settings. */
@Module({
  imports: [SyncModule, ConnectionsModule, IpoModule, InboxModule, MoneyModule, DropModule],
  providers: [BriefService, BriefOutside, HomeService],
  controllers: [BriefController, HomeController],
})
export class BriefModule {}
