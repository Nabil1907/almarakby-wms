import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { FabricIssueListQuery } from './fabric-issue.dto';
import { BaseRepository } from '../../prisma/base.repository';
import { documentsIn, type VisibleScope } from '../rbac/visible-scope';

const detailInclude = {
  factory: true,
  warehouse: true,
  customer: true,
  workshop: true,
  invoice: { select: { id: true, year: true, number: true, status: true } },
  series: { include: { factory: true } },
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
export class FabricIssueRepository extends BaseRepository {
  async findPage(
    f: FabricIssueListQuery & { soldOnly?: boolean },
    seen: VisibleScope,
    page: number,
  ) {
    const where: Prisma.DocumentWhereInput = {
      type: 'FABRIC_ISSUE',
      ...documentsIn(seen),
      ...(f.soldOnly ? { AND: { fabricIssueKind: 'SOLD' } } : {}),
      ...(f.kind ? { fabricIssueKind: f.kind } : {}),
      ...(f.workshopId ? { workshopId: f.workshopId } : {}),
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
      where: { id, type: 'FABRIC_ISSUE' },
      include: detailInclude,
    });
  }

  getDetail(id: string) {
    return this.db.document.findUniqueOrThrow({ where: { id }, include: detailInclude });
  }
}
