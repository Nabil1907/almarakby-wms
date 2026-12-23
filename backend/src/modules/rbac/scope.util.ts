import { BadRequestException } from '@nestjs/common';
import type { ScopeType } from '@prisma/client';
import type { FactoryRepository } from '../structure/factory.repository';
import type { WarehouseRepository } from '../structure/warehouse.repository';

/** Validates a scope and returns the matching DB columns (a warehouse scope also stores its factory). */
export async function resolveScope(
  repos: {
    factories: Pick<FactoryRepository, 'findById'>;
    warehouses: Pick<WarehouseRepository, 'findById'>;
  },
  dto: { scopeType: ScopeType; factoryId?: string | null; warehouseId?: string | null },
): Promise<{ factoryId: string | null; warehouseId: string | null }> {
  if (dto.scopeType === 'ALL') return { factoryId: null, warehouseId: null };
  if (dto.scopeType === 'FACTORY') {
    const f = dto.factoryId ? await repos.factories.findById(dto.factoryId) : null;
    if (!f)
      throw new BadRequestException({ code: 'FACTORY_NOT_FOUND', message: 'المصنع غير موجود' });
    return { factoryId: f.id, warehouseId: null };
  }
  const w = dto.warehouseId ? await repos.warehouses.findById(dto.warehouseId) : null;
  if (!w)
    throw new BadRequestException({ code: 'WAREHOUSE_NOT_FOUND', message: 'المخزن غير موجود' });
  return { factoryId: w.factoryId, warehouseId: w.id };
}
