import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import { factoryRecordsIn, type VisibleScope } from '../rbac/visible-scope';
import type { ModelFilter } from './production-move.repository';

const userName = { id: true, fullNameAr: true, fullNameEn: true } satisfies Prisma.UserSelect;

const view = {
  id: true,
  seriesId: true,
  itemId: true,
  warehouseId: true,
  status: true,
  documentId: true,
  note: true,
  createdAt: true,
  createdById: true,
  closedAt: true,
  series: {
    select: { no: true, factoryId: true, factory: { select: { seriesPrefix: true } } },
  },
  warehouse: { select: { id: true, nameAr: true, nameEn: true } },
  document: {
    select: {
      id: true,
      type: true,
      status: true,
      year: true,
      number: true,
      factory: { select: { code: true } },
    },
  },
  createdBy: { select: userName },
  closedBy: { select: userName },
  item: {
    select: {
      code: true,
      variantNameAr: true,
      variantNameEn: true,
      colorHex: true,
      color: { select: { hex: true } },
      base: { select: { nameAr: true, nameEn: true, productionParts: true } },
    },
  },
  lines: {
    select: { itemId: true, qtySent: true, qtyReceived: true, item: { select: { size: true } } },
  },
} satisfies Prisma.ProductionHandoverSelect;

export type HandoverRow = Prisma.ProductionHandoverGetPayload<{ select: typeof view }>;

const modelWhere = (f: ModelFilter): Prisma.ProductionHandoverWhereInput =>
  'seriesId' in f
    ? { seriesId: f.seriesId, itemId: f.itemId }
    : { series: { isClosed: false, ...factoryRecordsIn(f.scope) } };

/** Stores a user may receive for: whole factories, and single stores. */
const storesIn = (v: VisibleScope): Prisma.ProductionHandoverWhereInput =>
  v === 'ALL'
    ? {}
    : {
        OR: [
          { warehouse: { factoryId: { in: v.factoryIds } } },
          { warehouseId: { in: v.warehouseIds } },
        ],
      };

/** Suits on their way from dressing to the store. Read and written while the series is held. */
@Injectable()
export class ProductionHandoverRepository extends BaseRepository {
  create(data: {
    seriesId: string;
    itemId: string;
    warehouseId: string;
    note: string | null;
    clientRequestId: string;
    createdById: string;
    lines: { itemId: string; qty: number }[];
  }) {
    const { lines, ...rest } = data;
    return this.db.productionHandover.create({
      data: {
        ...rest,
        createdAt: new Date(),
        lines: { createMany: { data: lines.map((l) => ({ itemId: l.itemId, qtySent: l.qty })) } },
      },
      select: view,
    });
  }

  findById(id: string): Promise<HandoverRow | null> {
    return this.db.productionHandover.findUnique({ where: { id }, select: view });
  }

  findByRequestId(clientRequestId: string): Promise<HandoverRow | null> {
    return this.db.productionHandover.findUnique({ where: { clientRequestId }, select: view });
  }

  findPending(f: ModelFilter): Promise<HandoverRow[]> {
    return this.db.productionHandover.findMany({
      where: { status: 'PENDING', ...modelWhere(f) },
      select: view,
      orderBy: { createdAt: 'asc' },
    });
  }

  findPendingForStores(v: VisibleScope): Promise<HandoverRow[]> {
    return this.db.productionHandover.findMany({
      where: { status: 'PENDING', ...storesIn(v) },
      select: view,
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Suits of each size of a model that wait for the store. */
  async findWaiting(f: { seriesId: string; itemId: string }) {
    const rows = await this.db.productionHandoverLine.groupBy({
      by: ['itemId'],
      where: { handover: { status: 'PENDING', ...f } },
      _sum: { qtySent: true },
    });
    return rows.map((r) => ({ sizeItemId: r.itemId, qty: r._sum.qtySent ?? 0 }));
  }

  countPendingSuits(seriesId: string) {
    return this.db.productionHandoverLine
      .aggregate({
        where: { handover: { seriesId, status: 'PENDING' } },
        _sum: { qtySent: true },
      })
      .then((r) => r._sum.qtySent ?? 0);
  }

  /** The storekeeper's count, with the receipt it made. */
  async confirm(
    id: string,
    by: { userId: string; documentId: string },
    lines: { itemId: string; qty: number }[],
  ) {
    for (const l of lines)
      await this.db.productionHandoverLine.update({
        where: { handoverId_itemId: { handoverId: id, itemId: l.itemId } },
        data: { qtyReceived: l.qty },
      });
    await this.db.productionHandover.update({
      where: { id },
      data: {
        status: 'CONFIRMED',
        documentId: by.documentId,
        closedAt: new Date(),
        closedById: by.userId,
      },
    });
  }

  async cancel(id: string, userId: string) {
    await this.db.productionHandover.update({
      where: { id },
      data: { status: 'CANCELLED', closedAt: new Date(), closedById: userId },
    });
  }
}
