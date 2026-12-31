import { Controller, Get, Param, ParseUUIDPipe, Query, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { Authenticated, RequirePermission } from '../../common/decorators';
import { ProductionScanService } from './production-scan.service';

export class ScanCardsQuery {
  /** One model of the series; without it, all of them. */
  @IsOptional() @IsUUID() itemId?: string;
}

@ApiTags('production')
@Controller('production')
export class ProductionScanController {
  constructor(private readonly scans: ProductionScanService) {}

  @Get('tags/:seriesId/pdf')
  @RequirePermission('production.view')
  async cards(@Param('seriesId', ParseUUIDPipe) seriesId: string, @Query() q: ScanCardsQuery) {
    return new StreamableFile(await this.scans.pdfOf(seriesId, q.itemId), {
      type: 'application/pdf',
      disposition: 'inline; filename="scan-cards.pdf"',
    });
  }

  /** `production.view` in the factory of the series, or `finished.receive` for a storekeeper. */
  @Get('scan/:code')
  @Authenticated()
  scan(@Param('code') code: string) {
    return this.scans.scan(code);
  }
}
