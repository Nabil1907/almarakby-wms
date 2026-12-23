import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import { documentsIn, type VisibleScope } from '../rbac/visible-scope';
import { itemInclude } from '../stock/stock-view';
import type { CountListQuery } from './count.dto';

const person = { select: { id: true, fullNameAr: true, fullNameEn: true } } as const;

const headInclude = {
  factory: true,
  warehouse: true,
  countCategory: { select: { id: true, code: true, nameAr: true, nameEn: true } },
  createdBy: person,
  approvals: {
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    include: { decidedBy: person },
  },
} as const;

const detailInclude = {
  ...headInclude,
  lines: {
    orderBy: { lineNo: 'asc' as const },
    include: {
      item: { include: itemInclude },
      ownerCustomer: { select: { id: true, nameAr: true, nameEn: true } },
      rolls: {
        orderBy: { roll: { code: 'asc' as const } },
        include: { roll: { include: { location: { select: { code: true } } } } },
      },
    },
  },
} as const;

export type CountDetail = Prisma.DocumentGetPayload<{ include: typeof detailInclude }>;
export type CountHead = Prisma.DocumentGetPayload<{ include: typeof headInclude }>;

/** Counts that still wait for something: their stock may not be in a second one. */
const OPEN = ['DRAFT', 'PENDING_APPROVAL'];

@Injectable()
export class CountRepository extends BaseRepository {
  async findPage(f: CountListQuery, seen: VisibleScope, page: number) {
    const where: Prisma.DocumentWhereInput = {
      type: 'COUNT',
      ...documentsIn(seen),
      ...(f.warehouseId ? { AND: { warehouseId: f.warehouseId } } : {}),
      ...(f.status ? { status: f.status } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.document.findMany({
        where,
        include: headInclude,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 50,
        take: 50,
      }),
      this.db.document.count({ where }),
    ]);
    return { items, total };
  }

  findDetail(id: string): Promise<CountDetail | null> {
    return this.db.document.findFirst({ where: { id, type: 'COUNT' }, include: detailInclude });
  }

  getDetail(id: string): Promise<CountDetail> {
    return this.db.document.findUniqueOrThrow({ where: { id }, include: detailInclude });
  }

  /**
   * Holds every balance of the warehouse (or of these items in it) until the transaction ends, in the stock
   * engine's own order. Nothing posts there meanwhile, so what is read next belongs together.
   */
  async lockStock(warehouseId: string, only: { categoryId?: string | null; itemIds?: string[] }) {
    await this.db.$queryRaw`
      SELECT b.id FROM stock_balances b
      JOIN items i ON i.id = b.item_id JOIN item_bases ib ON ib.id = i.base_id
      WHERE b.warehouse_id = ${warehouseId}::uuid
        AND (${only.categoryId ?? null}::uuid IS NULL OR ib.category_id = ${only.categoryId ?? null}::uuid)
        AND (${only.itemIds ?? null}::uuid[] IS NULL OR b.item_id = ANY(${only.itemIds ?? null}::uuid[]))
      ORDER BY b.item_id, b.owner_customer_id NULLS FIRST
      FOR UPDATE OF b`;
  }

  /** Everything of the warehouse a count can cover: its quantity balances and the rolls on its shelves. */
  async findCountable(warehouseId: string, categoryId?: string | null) {
    const item: Prisma.ItemWhereInput = categoryId ? { base: { categoryId } } : {};
    const [balances, rolls] = await Promise.all([
      this.db.stockBalance.findMany({
        where: {
          warehouseId,
          item: {
            ...item,
            base: { categoryId: categoryId ?? undefined, category: { trackingMode: 'QUANTITY' } },
          },
        },
        select: {
          itemId: true,
          ownerCustomerId: true,
          qty: true,
          item: { select: { code: true } },
        },
      }),
      this.db.roll.findMany({
        where: { warehouseId, status: 'AVAILABLE', item },
        select: { id: true, itemId: true, remainingLength: true, item: { select: { code: true } } },
        orderBy: { code: 'asc' },
      }),
    ]);
    return { balances, rolls };
  }

  findBalances(warehouseId: string, itemIds: string[]) {
    return this.db.stockBalance.findMany({
      where: { warehouseId, itemId: { in: itemIds } },
      select: { itemId: true, ownerCustomerId: true, qty: true },
    });
  }

  /** The newest ledger row of each quantity, keyed `item|owner`. */
  async findLastMovements(warehouseId: string, itemIds: string[]): Promise<Map<string, bigint>> {
    const rows = await this.db.stockMovement.groupBy({
      by: ['itemId', 'ownerCustomerId'],
      where: { warehouseId, itemId: { in: itemIds }, rollId: null },
      _max: { id: true },
    });
    return new Map(rows.map((r) => [`${r.itemId}|${r.ownerCustomerId ?? ''}`, r._max.id!]));
  }

  /** The newest ledger row of each roll. */
  async findLastRollMovements(rollIds: string[]): Promise<Map<string, bigint>> {
    const rows = await this.db.stockMovement.groupBy({
      by: ['rollId'],
      where: { rollId: { in: rollIds } },
      _max: { id: true },
    });
    return new Map(rows.map((r) => [r.rollId!, r._max.id!]));
  }

  /** Another open count of this warehouse that already has one of these items. */
  findOverlap(warehouseId: string, itemIds: string[], exceptId?: string) {
    return this.db.document.findFirst({
      where: {
        type: 'COUNT',
        warehouseId,
        status: { in: OPEN },
        id: exceptId ? { not: exceptId } : undefined,
        lines: { some: { itemId: { in: itemIds } } },
      },
      include: { factory: true },
    });
  }

  async addLines(lines: Prisma.DocumentLineCreateManyInput[]): Promise<void> {
    await this.db.documentLine.createMany({ data: lines });
  }

  async addRolls(rows: Prisma.DocumentLineRollCreateManyInput[]): Promise<void> {
    await this.db.documentLineRoll.createMany({ data: rows });
  }

  async saveLine(id: string, data: Prisma.DocumentLineUncheckedUpdateInput): Promise<void> {
    await this.db.documentLine.update({ where: { id }, data });
  }

  async saveRoll(id: string, data: Prisma.DocumentLineRollUncheckedUpdateInput): Promise<void> {
    await this.db.documentLineRoll.update({ where: { id }, data });
  }

  /** Starts a round: every line leaves it, and the caller puts back the ones to count again. */
  async clearRound(documentId: string): Promise<void> {
    await this.db.documentLine.updateMany({ where: { documentId }, data: { toCount: false } });
    await this.db.documentLineRoll.updateMany({
      where: { line: { documentId } },
      data: { toCount: false },
    });
  }

  async saveHead(
    id: string,
    data: { status?: string; countRound?: number; notes?: string | null; reason?: string | null },
  ): Promise<void> {
    await this.db.document.update({ where: { id }, data });
  }
}
