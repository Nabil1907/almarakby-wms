import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { OpeningBalanceController } from './opening-balance/opening-balance.controller';
import { OpeningBalanceService } from './opening-balance/opening-balance.service';
import { StockController } from './stock.controller';
import { StockReadController } from './stock-read.controller';
import { StockReadService } from './stock-read.service';
import { InStoreService } from './in-store.service';
import { StockEngine } from './stock.engine';
import { StockIntegrityJob } from './stock-integrity.job';
import { StockIntegrityService } from './stock-integrity.service';

/** The stock engine: the ONLY writer of stock movements, balances, rolls and cost layers. */
@Module({
  imports: [DocumentsModule],
  controllers: [StockController, StockReadController, OpeningBalanceController],
  providers: [
    InStoreService,
    StockEngine,
    StockIntegrityService,
    StockIntegrityJob,
    StockReadService,
    OpeningBalanceService,
  ],
  exports: [InStoreService, StockEngine, StockIntegrityService],
})
export class StockModule {}
