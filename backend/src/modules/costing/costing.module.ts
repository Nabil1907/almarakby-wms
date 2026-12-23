import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module';
import { PricingController } from './pricing.controller';
import { PricingService } from './pricing.service';

@Module({
  imports: [StockModule],
  controllers: [PricingController],
  providers: [PricingService],
})
export class CostingModule {}
