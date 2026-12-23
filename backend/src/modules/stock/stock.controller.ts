import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { RequirePermission } from '../../common/decorators';
import { AuditService } from '../audit/audit.service';
import { StockIntegrityService } from './stock-integrity.service';

class IntegrityCheckDto {
  @IsOptional() @IsUUID() warehouseId?: string;
}

@ApiTags('stock')
@Controller('stock')
export class StockController {
  constructor(
    private readonly integrity: StockIntegrityService,
    private readonly audit: AuditService,
  ) {}

  /** On-demand integrity check. There is deliberately no "fix" endpoint. */
  @Post('integrity/check')
  @HttpCode(200)
  @RequirePermission('stock.integrity')
  async check(@Body() dto: IntegrityCheckDto) {
    const result = await this.integrity.check(dto.warehouseId);
    await this.audit.recordStandalone({
      action: 'stock.integrity_check',
      entityType: 'StockIntegrity',
      entityId: dto.warehouseId ?? 'all',
      before: null,
      after: { ok: result.ok, differences: result.differences.length },
    });
    return result;
  }
}
