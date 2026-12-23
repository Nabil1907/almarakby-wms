import { Controller, Get, Param, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { PriceField, RequirePermission } from '../../common/decorators';
import type { AppRequest } from '../../common/request-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

export class DemoPriceDto {
  name = 'قماش تجريبي';
  qty = 100;
  @PriceField() unitPrice = 125.5;
  nested = Object.assign(new DemoLine(), { label: 'سطر', cost: 99 });
}
export class DemoLine {
  label = '';
  @PriceField() cost = 0;
}

/**
 * Sprint 1 demo / test endpoints. Registered only when NODE_ENV !== 'production'
 * (see RbacModule). They exist to prove the guard, delegation and price masking.
 */
@ApiExcludeController()
@Controller('rbac')
export class RbacDemoController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('_demo-price')
  @RequirePermission('stock.view')
  price(): DemoPriceDto {
    return new DemoPriceDto();
  }

  @Get('_demo-factory/:factoryId')
  @RequirePermission('stock.view', {
    scope: (req) => ({ factoryId: req.params.factoryId as string }),
  })
  factory(@Param('factoryId') factoryId: string) {
    return { ok: true, factoryId };
  }

  /** Protected by orders.close: used to show a delegation start and end without a restart. */
  @Get('_demo-approve')
  @RequirePermission('orders.close')
  async approve(@Req() req: AppRequest) {
    await this.prisma.$transaction((tx) =>
      this.audit.record(tx, {
        action: 'orders.close',
        entityType: 'demo',
        entityId: 'demo-approve',
      }),
    );
    return { ok: true, viaDelegation: req.grant?.viaDelegation ?? false };
  }
}
