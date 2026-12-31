import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { FinishedModule } from '../finished/finished.module';
import { SettingsModule } from '../settings/settings.module';
import { ProductionBoardService } from './production-board.service';
import { ProductionIntegrityService } from './production-integrity.service';
import { ProductionLateJob } from './production-late.job';
import { ProductionLateService } from './production-late.service';
import { ProductionMovesController } from './production-moves.controller';
import { ProductionMovesService } from './production-moves.service';
import { ProductionOutputController } from './production-output.controller';
import { ProductionOutputService } from './production-output.service';
import { ProductionPeople } from './production-people.service';
import { ProductionPrintService } from './production-print.service';
import { ProductionScanController } from './production-scan.controller';
import { ProductionScanService } from './production-scan.service';
import { ProductionSetupController } from './production-setup.controller';
import { ProductionSetupService } from './production-setup.service';
import { ProductionStoreController } from './production-store.controller';
import { ProductionStoreService } from './production-store.service';
import { StoreTaskProvider } from './store-task.provider';

/** مراحل التشغيل: every series from cutting to the finished goods store. */
@Module({
  imports: [FinishedModule, DocumentsModule, SettingsModule],
  controllers: [
    ProductionSetupController,
    ProductionMovesController,
    ProductionOutputController,
    ProductionStoreController,
    ProductionScanController,
  ],
  providers: [
    ProductionPeople,
    ProductionSetupService,
    ProductionBoardService,
    ProductionMovesService,
    ProductionOutputService,
    ProductionStoreService,
    ProductionPrintService,
    ProductionScanService,
    ProductionLateService,
    ProductionLateJob,
    ProductionIntegrityService,
    StoreTaskProvider,
  ],
  exports: [StoreTaskProvider, ProductionBoardService],
})
export class ProductionModule {}
