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

  /** The company's fabric that went to be cut for this series, at the cost of its roll or layer now. */
  async findCutCosts(seriesId: string) {
    const cost = { select: { unitCostEgp: true } } as const;
    const rows = await this.db.stockMovement.findMany({
      where: {
        ownerCustomerId: null,
        document: {
          type: 'FABRIC_ISSUE',
          fabricIssueKind: 'TO_CUTTING',
          status: 'POSTED',
          seriesId,
        },
      },
      select: { itemId: true, rollId: true, qty: true, roll: cost, costLayer: cost },
    });
    return rows.map(({ roll, costLayer, ...m }) => ({
      ...m,
      qty: m.qty.abs(),
      unitCostEgp: (roll ?? costLayer)?.unitCostEgp ?? null,
    }));
  }

  /** The rolls this return made: they get their codes when they come in, so the line itself has none. */
  async findNewRolls(documentId: string) {
    const rows = await this.db.stockMovement.findMany({
      where: { documentId, rollId: { not: null } },
      select: { documentLineId: true, roll: { select: { code: true } } },
      orderBy: { id: 'asc' },
    });
    return rows.map((m) => ({ lineId: m.documentLineId, code: m.roll!.code }));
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
