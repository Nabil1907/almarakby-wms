import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import { documentsIn, type VisibleScope } from '../rbac/visible-scope';

const detailInclude = {
  factory: true,
  warehouse: true,
  toWarehouse: { include: { factory: true } },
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
          parentItem: { include: { base: true } },
        },
      },
      rolls: { include: { roll: true } },
    },
  },
  approvals: { orderBy: { createdAt: 'desc' as const }, take: 1 },
} as const;

export type TransferDetail = Prisma.DocumentGetPayload<{ include: typeof detailInclude }>;

/** A transfer belongs to both ends: whoever works at the source or at the destination. */
const atEitherEnd = (v: VisibleScope): Prisma.DocumentWhereInput =>
  v === 'ALL'
    ? {}
    : {
        OR: [
          { factoryId: { in: v.factoryIds } },
          { toWarehouse: { factoryId: { in: v.factoryIds } } },
          { warehouseId: { in: v.warehouseIds } },
          { toWarehouseId: { in: v.warehouseIds } },
        ],
      };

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
  findRecent(seen: VisibleScope, f: { status?: string; warehouseId?: string }) {
    return this.db.document.findMany({
      where: {
        type: 'TRANSFER',
        AND: [
          atEitherEnd(seen),
          f.warehouseId
            ? { OR: [{ warehouseId: f.warehouseId }, { toWarehouseId: f.warehouseId }] }
            : {},
        ],
        ...(f.status ? { status: f.status } : {}),
      },
      include: detailInclude,
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  /** Approved, and still in the source store. */
  findToSend(seen: VisibleScope) {
    return this.db.document.findMany({
      where: { AND: [{ type: 'TRANSFER', status: 'APPROVED' }, documentsIn(seen)] },
      include: { factory: true },
    });
  }

  /** On the way to a store of the scope. */
  findToReceive(seen: VisibleScope) {
    return this.db.document.findMany({
      where: {
        type: 'TRANSFER',
        status: 'SENT',
        ...(seen === 'ALL'
          ? {}
          : {
              OR: [
                { toWarehouse: { factoryId: { in: seen.factoryIds } } },
                { toWarehouseId: { in: seen.warehouseIds } },
              ],
            }),
      },
      include: { factory: true, toWarehouse: { select: { factoryId: true } } },
    });
  }

  /** Transfers that arrived short on a line nobody has decided about yet, by source factory. */
  findUndecidedDifferences(factories: Set<string> | 'ALL') {
    const { documentLine, documentLineRoll } = this.db;
    return this.db.document.findMany({
      where: {
        type: 'TRANSFER',
        status: 'RECEIVED_WITH_DIFF',
        ...(factories === 'ALL' ? {} : { factoryId: { in: [...factories] } }),
        lines: {
          some: {
            diffDecision: null,
            OR: [
              {
                rolls: {
                  some: {
                    OR: [
                      { receivedLength: null },
                      { receivedLength: { lt: documentLineRoll.fields.sentLength } },
                    ],
                  },
                },
              },
              {
                qtySent: { not: null },
                OR: [{ qtyReceived: null }, { qtyReceived: { lt: documentLine.fields.qtySent } }],
              },
            ],
          },
        },
      },
      include: { factory: true },
      orderBy: { updatedAt: 'asc' },
    });
  }
}
