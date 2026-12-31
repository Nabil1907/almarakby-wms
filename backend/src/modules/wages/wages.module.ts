import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { SettingsModule } from '../settings/settings.module';
import { WageAccountsService } from './wage-accounts.service';
import { WageAdvancesService } from './wage-advances.service';
import { WagePayService } from './wage-pay.service';
import { WagePaydayService } from './wage-payday.service';
import { WagePrintService } from './wage-print.service';
import { WagePricesService } from './wage-prices.service';
import { WageSetupService } from './wage-setup.service';
import { WagesController } from './wages.controller';

/** الأجور: what the craftsmen are paid, worked out from the output of the machines. */
@Module({
  imports: [DocumentsModule, SettingsModule],
  controllers: [WagesController],
  providers: [
    WageSetupService,
    WagePricesService,
    WageAdvancesService,
    WageAccountsService,
    WagePaydayService,
    WagePayService,
    WagePrintService,
  ],
})
export class WagesModule {}
