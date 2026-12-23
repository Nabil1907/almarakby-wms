import { Module } from '@nestjs/common';
import { BrandService } from './brand.service';
import { CurrenciesService } from './currencies.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  controllers: [SettingsController],
  providers: [CurrenciesService, SettingsService, BrandService],
  exports: [SettingsService, BrandService],
})
export class SettingsModule {}
