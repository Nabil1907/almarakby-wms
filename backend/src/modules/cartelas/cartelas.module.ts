import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { ReclassificationModule } from '../stock/reclassification/reclassification.module';
import { CartelasController } from './cartelas.controller';
import { CartelasService } from './cartelas.service';

@Module({
  imports: [CatalogModule, ReclassificationModule],
  controllers: [CartelasController],
  providers: [CartelasService],
})
export class CartelasModule {}
