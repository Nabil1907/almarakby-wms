import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { SupplierReturnListQuery } from './supplier-returns.dto';
import { BaseRepository } from '../../prisma/base.repository';
import { documentsIn, type VisibleScope } from '../rbac/visible-scope';

const detailInclude = {
  factory: true,
  warehouse: true,
  supplier: true,
  relatedDocument: true,
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: {
    include: {
      item: {
        include: {
          base: { include: { category: true, stockUnit: true } },
          color: true,
          customer: true,
          design: true,
        },
      },
      rolls: { include: { roll: true } },
    },
  },
  approvals: {
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    include: { decidedBy: { select: { fullNameAr: true } } },
  },
} as const;

@Injectable()
export class SupplierReturnRepository extends BaseRepository {
  async findPage(f: SupplierReturnListQuery, seen: VisibleScope, page: number) {
    const where: Prisma.DocumentWhereInput = {
      type: 'SUPPLIER_RETURN',
      ...documentsIn(seen),
      ...(f.supplierId ? { supplierId: f.supplierId } : {}),
      ...(f.status ? { status: f.status } : {}),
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
      where: { id, type: 'SUPPLIER_RETURN' },
      include: detailInclude,
    });
  }

  getDetail(id: string) {
    return this.db.document.findUniqueOrThrow({ where: { id }, include: detailInclude });
  }
}
