import { Injectable } from '@nestjs/common';
import { BaseRepository } from '../../prisma/base.repository';

const detailInclude = {
  factory: true,
  warehouse: true,
  series: true,
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: { include: { item: true, rolls: { include: { roll: true } } } },
} as const;

@Injectable()
export class CuttingReturnRepository extends BaseRepository {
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
