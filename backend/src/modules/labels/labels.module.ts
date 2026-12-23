import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { LABEL_GENERATOR } from './label.generator';
import { LabelsController } from './labels.controller';
import { LabelsService } from './labels.service';
import { PdfLabelGenerator } from './pdf-label.generator';

@Module({
  imports: [SettingsModule],
  controllers: [LabelsController],
  providers: [LabelsService, PdfLabelGenerator, { provide: LABEL_GENERATOR, useExisting: PdfLabelGenerator }],
  exports: [LabelsService],
})
export class LabelsModule {}
