import { Module } from '@nestjs/common';
import { ProductionSetupController } from './production-setup.controller';
import { ProductionSetupService } from './production-setup.service';

/** مراحل التشغيل: every series from cutting to the finished goods store. */
@Module({ controllers: [ProductionSetupController], providers: [ProductionSetupService] })
export class ProductionModule {}
