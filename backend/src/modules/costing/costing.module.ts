import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module';
import { PricingController } from './pricing.controller';
import { PricingTaskProvider } from './pricing-task.provider';
import { PricingService } from './pricing.service';

@Module({
  imports: [StockModule],
  controllers: [PricingController],
  providers: [PricingService, PricingTaskProvider],
  exports: [PricingTaskProvider],
})
export class CostingModule {}
