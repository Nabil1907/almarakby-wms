import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { FinishedModule } from '../finished/finished.module';
import { SettingsModule } from '../settings/settings.module';
import { StockModule } from '../stock/stock.module';
import { CustomerFabricOrdersController } from './customer-fabric-orders.controller';
import { CustomerFabricOrdersService } from './customer-fabric-orders.service';
import { CuttingReturnController } from './cutting-return.controller';
import { CuttingReturnService } from './cutting-return.service';
import { FabricIssueController } from './fabric-issue.controller';
import { FabricIssueService } from './fabric-issue.service';
import { SupplierReturnsController } from './supplier-returns.controller';
import { SupplierReturnsService } from './supplier-returns.service';

/** Sprint 6: how fabric moves in the factory — customer fabric orders, fabric issues (to cutting,
 *  sold, outside maker, back to customer), leftovers back from cutting, and supplier returns. */
@Module({
  imports: [StockModule, DocumentsModule, SettingsModule, FinishedModule],
  controllers: [
    CustomerFabricOrdersController,
    FabricIssueController,
    CuttingReturnController,
    SupplierReturnsController,
  ],
  providers: [
    CustomerFabricOrdersService,
    FabricIssueService,
    CuttingReturnService,
    SupplierReturnsService,
  ],
  exports: [
    CustomerFabricOrdersService,
    FabricIssueService,
    CuttingReturnService,
    SupplierReturnsService,
  ],
})
export class FabricModule {}
