import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import { documentsIn, type VisibleScope } from '../rbac/visible-scope';

const detailInclude = {
  factory: true,
  warehouse: true,
  salesOrder: { include: { customer: true } },
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: {
    include: {
      item: {
        include: { base: { include: { category: true } }, parentItem: { include: { base: true } } },
      },
    },
  },
  invoice: true,
} as const;

@Injectable()
export class FinishedIssueRepository extends BaseRepository {
  async findPage(f: { salesOrderId?: string }, seen: VisibleScope, page: number) {
    const where: Prisma.DocumentWhereInput = {
      type: 'FINISHED_ISSUE',
      ...documentsIn(seen),
      ...(f.salesOrderId ? { salesOrderId: f.salesOrderId } : {}),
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
      where: { id, type: 'FINISHED_ISSUE' },
      include: detailInclude,
    });
  }

  getDetail(id: string) {
    return this.db.document.findUniqueOrThrow({ where: { id }, include: detailInclude });
  }

  /** The issues of one order, oldest first: the position is the batch number on the printout. */
  async findIdsOfOrder(salesOrderId: string | null): Promise<string[]> {
    const rows = await this.db.document.findMany({
      where: { type: 'FINISHED_ISSUE', salesOrderId },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((d) => d.id);
  }
}
