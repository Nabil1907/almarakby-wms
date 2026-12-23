import { Module } from '@nestjs/common';
import { SupplierAccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';

@Module({ controllers: [SupplierAccountsController], providers: [AccountsService] })
export class AccountsModule {}
