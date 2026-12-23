import { BadRequestException } from '@nestjs/common';
import type { Prisma, ScopeType } from '@prisma/client';

/** Validates a scope and returns the matching DB columns (a warehouse scope also stores its factory). */
export async function scopeColumns(
  tx: Prisma.TransactionClient,
  dto: { scopeType: ScopeType; factoryId?: string | null; warehouseId?: string | null },
): Promise<{ factoryId: string | null; warehouseId: string | null }> {
  if (dto.scopeType === 'ALL') return { factoryId: null, warehouseId: null };
  if (dto.scopeType === 'FACTORY') {
    const f = dto.factoryId ? await tx.factory.findUnique({ where: { id: dto.factoryId } }) : null;
    if (!f)
      throw new BadRequestException({ code: 'FACTORY_NOT_FOUND', message: 'المصنع غير موجود' });
    return { factoryId: f.id, warehouseId: null };
  }
  const w = dto.warehouseId
    ? await tx.warehouse.findUnique({ where: { id: dto.warehouseId } })
    : null;
  if (!w)
    throw new BadRequestException({ code: 'WAREHOUSE_NOT_FOUND', message: 'المخزن غير موجود' });
  return { factoryId: w.factoryId, warehouseId: w.id };
}
