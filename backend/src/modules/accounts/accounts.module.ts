import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import {
  AccountFeaturesController,
  CustomerAccountsController,
  SupplierAccountsController,
} from './accounts.controller';
import { AccountsService } from './accounts.service';

@Module({
  imports: [SettingsModule],
  controllers: [AccountFeaturesController, SupplierAccountsController, CustomerAccountsController],
  providers: [AccountsService],
})
export class AccountsModule {}
