import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { DocumentsModule } from '../documents/documents.module';
import { DeliveryNoteController } from './delivery-note.controller';
import { DeliveryNoteService } from './delivery-note.service';
import { InvoicesController } from './invoices.controller';
import { InvoicesService } from './invoices.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { PricesController } from './prices.controller';
import { PricesService } from './prices.service';

@Module({
  imports: [DocumentsModule, SettingsModule],
  controllers: [OrdersController, PricesController, InvoicesController, DeliveryNoteController],
  providers: [OrdersService, PricesService, InvoicesService, DeliveryNoteService],
  exports: [OrdersService, PricesService, InvoicesService, DeliveryNoteService],
})
export class SalesModule {}
