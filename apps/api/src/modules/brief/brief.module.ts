import { Module } from '@nestjs/common';
import { ConnectionsModule } from '../connections/connections.module';
import { InboxModule } from '../inbox/inbox.module';
import { DropModule } from '../drop/drop.module';
import { IpoModule } from '../ipo/ipo.module';
import { MoneyModule } from '../money/money.module';
import { BriefOutside } from './brief.outside';
import { ActivityModule } from '../activity/activity.module';
import { CalendarModule } from '../calendar/calendar.module';
import { ChatModule } from '../chat/chat.module';
import { SyncModule } from '../sync/sync.module';
import { BriefController, HomeController } from './brief.controller';
import { BriefService } from './brief.service';
import { DashService } from './dash.service';
import { HomeService } from './home.service';

/**
 * The morning message (spec 0009) and Home, the dashboard (specs 0017 A, 0029, 0038): owns brief_settings, briefs,
 * brief_nudges, home_item_state, home_settings, home_days.
 */
@Module({
  imports: [
    SyncModule,
    ConnectionsModule,
    IpoModule,
    InboxModule,
    MoneyModule,
    DropModule,
    ChatModule,
    ActivityModule,
    CalendarModule,
  ],
  providers: [BriefService, BriefOutside, DashService, HomeService],
  controllers: [BriefController, HomeController],
})
export class BriefModule {}
