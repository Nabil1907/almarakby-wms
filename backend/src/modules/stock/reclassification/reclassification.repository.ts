import { Injectable } from '@nestjs/common';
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
