import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SettingsModule } from '../settings/settings.module';
import { StockModule } from '../stock/stock.module';
import { CountService } from './count.service';
import { CountsController } from './counts.controller';

@Module({
  imports: [StockModule, DocumentsModule, SettingsModule, NotificationsModule],
  controllers: [CountsController],
  providers: [CountService],
})
export class CountsModule {}
