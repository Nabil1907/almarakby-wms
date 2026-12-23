import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { SettingsModule } from '../settings/settings.module';
import { StockModule } from '../stock/stock.module';
import { ReceiptsController } from './receipts.controller';
import { ReceiptsTaskProvider } from './receipts-task.provider';
import { ReceiptsService } from './receipts.service';

@Module({
  imports: [DocumentsModule, StockModule, SettingsModule],
  controllers: [ReceiptsController],
  providers: [ReceiptsService, ReceiptsTaskProvider],
  exports: [ReceiptsService, ReceiptsTaskProvider],
})
export class ReceiptsModule {}
