import { Module } from '@nestjs/common';
import { DocumentsModule } from '../../documents/documents.module';
import { StockModule } from '../stock.module';
import { ReclassificationController } from './reclassification.controller';
import { ReclassificationService } from './reclassification.service';

/** Unknown stock + reclassification (Sprint 5, 0b.5): moves a roll or quantity from an
 *  unclassified item code to the correct owner/code, after owner approval. */
@Module({
  imports: [StockModule, DocumentsModule],
  controllers: [ReclassificationController],
  providers: [ReclassificationService],
  exports: [ReclassificationService],
})
export class ReclassificationModule {}
