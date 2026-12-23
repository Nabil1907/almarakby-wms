import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { SettingsModule } from '../settings/settings.module';
import { StockModule } from '../stock/stock.module';
import { TransferTaskProvider } from './transfer-task.provider';
import { TransfersController } from './transfers.controller';
import { TransfersService } from './transfers.service';

/** إذن تحويل between Warraq and Shubra, through transit (Sprint 6, section 7). */
@Module({
  imports: [StockModule, DocumentsModule, SettingsModule],
  controllers: [TransfersController],
  providers: [TransfersService, TransferTaskProvider],
  exports: [TransfersService, TransferTaskProvider],
})
export class TransfersModule {}
