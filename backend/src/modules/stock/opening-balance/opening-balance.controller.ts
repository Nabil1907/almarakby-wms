import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsUUID, ValidateIf } from 'class-validator';
import { Authenticated, RequirePermission } from '../../../common/decorators';
import { badRequest } from '../../../common/errors';
import { OpeningBalanceService } from './opening-balance.service';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

class WarehouseQuery {
  @IsUUID() warehouseId!: string;
}
class OptionalWarehouseQuery {
  @IsOptional() @IsUUID() warehouseId?: string;
}
class LiveFromDto {
  @ValidateIf((_, v) => v !== null) @IsDateString() liveFrom!: string | null;
}

/**
 * Opening balances. Preparing (template, upload, delete rows) needs `stock.opening_balance` in the
 * warehouse's scope; posting and the live date need `stock.opening_balance.post`.
 */
@ApiTags('opening-balance')
@Controller()
export class OpeningBalanceController {
  constructor(private readonly ob: OpeningBalanceService) {}

  @Get('opening-balance/template')
  @RequirePermission('stock.opening_balance', { scope: (req) => ({ warehouseId: req.query.warehouseId as string | undefined }) })
  async template(@Query() q: WarehouseQuery) {
    const buf = await this.ob.template(q.warehouseId);
    return new StreamableFile(buf, { type: XLSX, disposition: 'attachment; filename="opening-balance-template.xlsx"' });
  }

  /** Multipart `file`; the warehouse is in the query so the guard can check its scope. */
  @Post('opening-balance/upload')
  @HttpCode(200)
  @RequirePermission('stock.opening_balance', { scope: (req) => ({ warehouseId: req.query.warehouseId as string | undefined }) })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  upload(@Query() q: WarehouseQuery, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw badRequest('NO_FILE', 'لم يتم رفع ملف', undefined, 'No file was uploaded');
    return this.ob.upload(q.warehouseId, file.buffer);
  }

  // Either key may read: the check is made in the service, with the document's warehouse.
  @Get('opening-balance')
  @Authenticated()
  list(@Query() q: OptionalWarehouseQuery) {
    return this.ob.list(q.warehouseId);
  }

  @Get('opening-balance/:id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.ob.get(id);
  }

  @Delete('opening-balance/:id/lines/:lineId')
  @RequirePermission('stock.opening_balance')
  deleteLine(@Param('id', ParseUUIDPipe) id: string, @Param('lineId', ParseUUIDPipe) lineId: string) {
    return this.ob.deleteLine(id, lineId);
  }

  @Delete('opening-balance/:id/lines/:lineId/rolls/:rollRowId')
  @RequirePermission('stock.opening_balance')
  deleteRoll(@Param('id', ParseUUIDPipe) id: string, @Param('lineId', ParseUUIDPipe) lineId: string, @Param('rollRowId', ParseUUIDPipe) rollRowId: string) {
    return this.ob.deleteRoll(id, lineId, rollRowId);
  }

  @Post('opening-balance/:id/post')
  @HttpCode(200)
  @RequirePermission('stock.opening_balance.post')
  post(@Param('id', ParseUUIDPipe) id: string) {
    return this.ob.post(id);
  }

  @Patch('warehouses/:id/live-from')
  @RequirePermission('stock.opening_balance.post')
  liveFrom(@Param('id', ParseUUIDPipe) id: string, @Body() dto: LiveFromDto) {
    return this.ob.setLiveFrom(id, dto.liveFrom ? new Date(dto.liveFrom) : null);
  }
}
