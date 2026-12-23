import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { SettingsModule } from '../settings/settings.module';
import { StockModule } from '../stock/stock.module';
import { FinishedIssueController } from './finished-issue.controller';
import { FinishedIssueTaskProvider } from './finished-issue-task.provider';
import { FinishedIssueService } from './finished-issue.service';
import { FinishedReceiptsController } from './finished-receipts.controller';
import { FinishedReceiptsService } from './finished-receipts.service';
import { OrderIssueTaskProvider } from './order-issue-task.provider';
import { SeriesController } from './series.controller';
import { SeriesService } from './series.service';

@Module({
  imports: [StockModule, DocumentsModule, SettingsModule],
  controllers: [FinishedReceiptsController, SeriesController, FinishedIssueController],
  providers: [
    FinishedReceiptsService,
    SeriesService,
    FinishedIssueService,
    FinishedIssueTaskProvider,
    OrderIssueTaskProvider,
  ],
  exports: [
    FinishedReceiptsService,
    SeriesService,
    FinishedIssueService,
    FinishedIssueTaskProvider,
    OrderIssueTaskProvider,
  ],
})
export class FinishedModule {}
