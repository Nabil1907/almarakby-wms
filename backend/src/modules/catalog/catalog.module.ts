import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller';
import { ItemBasesService } from './item-bases.service';
import { ItemsService } from './items.service';
import { MasterListsService } from './master-lists.service';

@Module({
  controllers: [CatalogController],
  providers: [MasterListsService, ItemBasesService, ItemsService],
  exports: [ItemBasesService, ItemsService],
})
export class CatalogModule {}
