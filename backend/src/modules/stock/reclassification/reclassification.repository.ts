import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { documentsIn, type VisibleScope } from '../../rbac/visible-scope';
import { itemInclude } from '../stock-view';
import { BaseRepository } from '../../../prisma/base.repository';

const detailInclude = {
  factory: true,
  warehouse: true,
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: {
    include: {
      item: { include: itemInclude },
      toItem: { include: itemInclude },
      rolls: { include: { roll: true } },
    },
  },
  approvals: { orderBy: { createdAt: 'desc' as const }, take: 1 },
} as const;

@Injectable()
export class ReclassificationRepository extends BaseRepository {
  async findPage(f: { status?: string }, seen: VisibleScope, page: number) {
    const where: Prisma.DocumentWhereInput = {
      type: 'RECLASSIFICATION',
      ...documentsIn(seen),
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

  /** The document with its lines, rolls and latest approval; null when it is another type. */
  findDetail(id: string) {
    return this.db.document.findFirst({
      where: { id, type: 'RECLASSIFICATION' },
      include: detailInclude,
    });
  }

  getDetail(id: string) {
    return this.db.document.findUniqueOrThrow({ where: { id }, include: detailInclude });
  }
}
