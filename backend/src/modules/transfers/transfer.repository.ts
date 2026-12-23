import { Injectable } from '@nestjs/common';
import { BaseRepository } from '../../prisma/base.repository';

const detailInclude = {
  factory: true,
  warehouse: true,
  toWarehouse: true,
  series: { include: { factory: true } },
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: {
    include: {
      item: {
        include: {
          base: { include: { category: true } },
          color: true,
          customer: true,
          design: true,
          parentItem: { include: { base: true } },
        },
      },
      rolls: { include: { roll: true } },
    },
  },
  approvals: { orderBy: { createdAt: 'desc' as const }, take: 1 },
} as const;

@Injectable()
export class TransferRepository extends BaseRepository {
  findDetail(id: string) {
    return this.db.document.findFirst({
      where: { id, type: 'TRANSFER' },
      include: detailInclude,
    });
  }

  getDetail(id: string) {
    return this.db.document.findUniqueOrThrow({ where: { id }, include: detailInclude });
  }

  /** The newest 50. */
  findRecent(f: { factoryId?: string; status?: string }) {
    return this.db.document.findMany({
      where: {
        type: 'TRANSFER',
        ...(f.factoryId ? { factoryId: f.factoryId } : {}),
        ...(f.status ? { status: f.status } : {}),
      },
      include: detailInclude,
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }
}
