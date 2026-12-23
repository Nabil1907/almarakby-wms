import { Controller, Get, Param, ParseUUIDPipe, Query, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../../common/decorators';
import { LabelsService } from './labels.service';

/**
 * `labels.print`, in the scope of each roll's warehouse. The route needs the key somewhere (the marker); the
 * per-roll scope check is in the service, where the rolls are known.
 */
@ApiTags('labels')
@Controller('labels')
export class LabelsController {
  constructor(private readonly labels: LabelsService) {}

  @Get('rolls')
  @RequirePermission('labels.print')
  async rolls(@Query('ids') ids = '') {
    const buf = await this.labels.forRolls(ids.split(',').map((s) => s.trim()).filter(Boolean));
    return new StreamableFile(buf, { type: this.labels.contentType, disposition: `inline; filename="roll-labels.${this.labels.extension}"` });
  }

  @Get('document/:id')
  @RequirePermission('labels.print')
  async document(@Param('id', ParseUUIDPipe) id: string) {
    const buf = await this.labels.forDocument(id);
    return new StreamableFile(buf, { type: this.labels.contentType, disposition: `inline; filename="labels-${id}.${this.labels.extension}"` });
  }
}
