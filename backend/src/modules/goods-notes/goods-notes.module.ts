import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { SettingsModule } from '../settings/settings.module';
import { StockModule } from '../stock/stock.module';
import { CustomerReturnsService } from './customer-returns.service';
import { GoodsNoteService } from './goods-note.service';
import { CustomerReturnsController, ScrapController } from './goods-notes.controller';
import { ScrapService } from './scrap.service';

/** Notes that only post with an approval: goods customers bring back, and goods written off. */
@Module({
  imports: [StockModule, DocumentsModule, SettingsModule],
  controllers: [CustomerReturnsController, ScrapController],
  providers: [GoodsNoteService, CustomerReturnsService, ScrapService],
})
export class GoodsNotesModule {}
