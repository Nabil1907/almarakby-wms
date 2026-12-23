import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import { documentsIn, type VisibleScope } from '../rbac/visible-scope';

const detailInclude = {
  factory: true,
  warehouse: true,
  series: { include: { factory: true, customer: true } },
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: {
    include: {
      item: {
        include: { base: { include: { category: true } }, parentItem: { include: { base: true } } },
      },
    },
  },
} as const;

export type FinishedReceiptDetail = Prisma.DocumentGetPayload<{ include: typeof detailInclude }>;

@Injectable()
export class FinishedReceiptRepository extends BaseRepository {
  async findPage(f: { seriesId?: string }, seen: VisibleScope, page: number) {
    const where: Prisma.DocumentWhereInput = {
      type: 'FINISHED_RECEIPT',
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
      where: { id, type: 'FINISHED_RECEIPT' },
      include: detailInclude,
    });
  }

  getDetail(id: string) {
    return this.db.document.findUniqueOrThrow({ where: { id }, include: detailInclude });
  }
}
