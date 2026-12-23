import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import { documentsIn, type VisibleScope } from '../rbac/visible-scope';
import { itemInclude } from '../stock/stock-view';
import type { CuttingReturnListQuery } from './cutting-return.dto';

const detailInclude = {
  factory: true,
  warehouse: true,
  series: { include: { factory: true } },
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: { include: { item: { include: itemInclude }, rolls: { include: { roll: true } } } },
} as const;

@Injectable()
export class CuttingReturnRepository extends BaseRepository {
  async findPage(f: CuttingReturnListQuery, seen: VisibleScope, page: number) {
    const where: Prisma.DocumentWhereInput = {
      type: 'CUTTING_RETURN',
      ...documentsIn(seen),
      ...(f.seriesId ? { seriesId: f.seriesId } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.document.findMany({
        where,
        include: detailInclude,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 50,
        take: 50,
      }),
      this.db.document.count({ where }),
    ]);
    return { items, total };
  }

  findDetail(id: string) {
    return this.db.document.findFirst({
      where: { id, type: 'CUTTING_RETURN' },
      include: detailInclude,
    });
  }

  getDetail(id: string) {
    return this.db.document.findUniqueOrThrow({ where: { id }, include: detailInclude });
  }
}
