import { Module } from '@nestjs/common';
import { ItemWarehouseSettingsImporter } from '../catalog/import/item-warehouse-settings-import';
import { ItemsImporter } from '../catalog/import/items-import';
import { CustomersImporter, SuppliersImporter, WorkshopsImporter } from '../parties/import/parties-import';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';

@Module({
  controllers: [ImportsController],
  providers: [
    ImportsService,
    ItemsImporter,
    CustomersImporter,
    SuppliersImporter,
    WorkshopsImporter,
    ItemWarehouseSettingsImporter,
  ],
})
export class ImportsModule {}
