import { Module } from '@nestjs/common';
import { ProductionBoardService } from './production-board.service';
import { ProductionIntegrityService } from './production-integrity.service';
import { ProductionMovesController } from './production-moves.controller';
import { ProductionMovesService } from './production-moves.service';
import { ProductionOutputController } from './production-output.controller';
import { ProductionOutputService } from './production-output.service';
import { ProductionPeople } from './production-people.service';
import { ProductionSetupController } from './production-setup.controller';
import { ProductionSetupService } from './production-setup.service';

/** مراحل التشغيل: every series from cutting to the finished goods store. */
@Module({
  controllers: [ProductionSetupController, ProductionMovesController, ProductionOutputController],
  providers: [
    ProductionPeople,
    ProductionSetupService,
    ProductionBoardService,
    ProductionMovesService,
    ProductionOutputService,
    ProductionIntegrityService,
  ],
})
export class ProductionModule {}
