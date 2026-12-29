import { Module } from '@nestjs/common';
import { ProductionModule } from '../production/production.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [ProductionModule],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
