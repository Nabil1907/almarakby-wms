import { Injectable } from '@nestjs/common';
import type { MovementType, Prisma } from '@prisma/client';
import { searchWhere } from '../../common/arabic-search';
import { itemInclude } from './stock-view';
import { BaseRepository } from '../../prisma/base.repository';

export interface MovementFilter {
  warehouseIds: string[];
  itemId?: string;
  documentId?: string;
  rollId?: string;
  type?: MovementType;
  from?: Date;
  to?: Date;
  search?: string;
}

@Injectable()
export class MovementRepository extends BaseRepository {
  /** The ledger is append-only: rows are created here and never changed. */
  create(data: Prisma.StockMovementUncheckedCreateInput) {
    return this.db.stockMovement.create({ data });
  }

  /** Newest first, each with the movement that reversed it, if any. */
  findOfDocumentForReversal(documentId: string) {
    return this.db.stockMovement.findMany({
      where: { documentId },
      orderBy: { id: 'desc' },
      include: { reversedBy: { select: { id: true } } },
    });
  }

  /** The rolls a transfer document sent out. */
  async findRollIdsSentBy(documentId: string): Promise<string[]> {
    const rows = await this.db.stockMovement.findMany({
      where: { documentId, movementType: 'TRANSFER_OUT', rollId: { not: null } },
      select: { rollId: true },
    });
    return [...new Set(rows.map((m) => m.rollId!))];
  }

  /** Per roll of a transfer: sent minus arrived. */
  async sumOnRoadByRoll(documentId: string): Promise<Map<string, Prisma.Decimal>> {
    const rows = await this.db.stockMovement.groupBy({
      by: ['rollId'],
      where: {
        documentId,
        rollId: { not: null },
        movementType: { in: ['TRANSFER_OUT', 'TRANSFER_IN'] },
      },
      _sum: { qty: true },
    });
    return new Map(rows.flatMap((r) => (r._sum.qty ? [[r.rollId!, r._sum.qty.neg()]] : [])));
  }

  findHistoryOfRoll(rollId: string) {
    return this.db.stockMovement.findMany({
      where: { rollId },
      orderBy: { id: 'asc' },
      include: {
        document: { include: { factory: true } },
        createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
        warehouse: true,
      },
    });
  }

  /** The ledger screen: newest first, with everything a row shows. */
  async findPage(f: MovementFilter, skip: number, take: number) {
    const where: Prisma.StockMovementWhereInput = {
      warehouseId: { in: f.warehouseIds },
      itemId: f.itemId,
      documentId: f.documentId,
      rollId: f.rollId,
      movementType: f.type,
      occurredAt: f.from || f.to ? { gte: f.from, lte: f.to } : undefined,
      item: f.search ? searchWhere(f.search) : undefined,
    };
    const [rows, total] = await Promise.all([
      this.db.stockMovement.findMany({
        where,
        orderBy: { id: 'desc' },
        skip,
        take,
        include: {
          item: { include: itemInclude },
          warehouse: true,
          roll: { select: { code: true } },
          createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
          ownerCustomer: { select: { id: true, nameAr: true, nameEn: true } },
          document: { include: { factory: true, customer: true, supplier: true, workshop: true } },
        },
      }),
      this.db.stockMovement.count({ where }),
    ]);
    return { rows, total };
  }
}
