import { Injectable } from '@nestjs/common';
import type { Prisma, Roll, RollStatus } from '@prisma/client';
import { itemInclude } from './stock-view';
import { BaseRepository } from '../../prisma/base.repository';

const placeAndOwner = {
  location: true,
  ownerCustomer: { select: { id: true, nameAr: true, nameEn: true } },
} as const;

export type RollWithPlace = Prisma.RollGetPayload<{ include: typeof placeAndOwner }>;

export interface RollFilter {
  warehouseIds: string[];
  itemId?: string;
  status?: RollStatus;
  remnant?: boolean;
  lengthPending?: boolean;
  /** A customer id, `none` (company stock) or `unknown`. */
  owner?: string;
  search?: string;
  sort?: string;
  dir?: 'asc' | 'desc';
}

const labelInclude = {
  warehouse: true,
  item: { include: { base: { include: { stockUnit: true } } } },
} as const;

export type RollForLabel = Prisma.RollGetPayload<{ include: typeof labelInclude }>;

@Injectable()
export class RollRepository extends BaseRepository {
  /** The next `n` roll codes (`T-000123`), from a database sequence. */
  async nextCodes(n: number): Promise<string[]> {
    const rows = await this.db.$queryRaw<
      { n: bigint }[]
    >`SELECT nextval('roll_code_seq') AS n FROM generate_series(1, ${n}::int) ORDER BY 1`;
    return rows.map((r) => `T-${String(r.n).padStart(6, '0')}`);
  }

  /** Locks rolls in code order and returns them by id. */
  async lockByIds(ids: string[]): Promise<Map<string, Roll>> {
    if (ids.length === 0) return new Map();
    await this.db
      .$queryRaw`SELECT id FROM rolls WHERE id = ANY(${ids}::uuid[]) ORDER BY code FOR UPDATE`;
    const rolls = await this.db.roll.findMany({ where: { id: { in: ids } } });
    return new Map(rolls.map((r) => [r.id, r]));
  }

  findById(id: string) {
    return this.db.roll.findUnique({ where: { id } });
  }

  getById(id: string) {
    return this.db.roll.findUniqueOrThrow({ where: { id } });
  }

  async findByIds(ids: string[]): Promise<Roll[]> {
    return ids.length ? this.db.roll.findMany({ where: { id: { in: ids } } }) : [];
  }

  findWithWarehouse(id: string) {
    return this.db.roll.findUnique({ where: { id }, include: { warehouse: true } });
  }

  /** One roll by id or by code, with everything the roll screen shows. */
  findDetail(by: { id: string } | { code: string }) {
    return this.db.roll.findUnique({
      where: by,
      include: {
        ...placeAndOwner,
        item: { include: itemInclude },
        receiptDocument: { include: { factory: true } },
      },
    });
  }

  create(data: Prisma.RollUncheckedCreateInput) {
    return this.db.roll.create({ data });
  }

  /** What a stock movement changes on a roll. */
  saveMove(
    id: string,
    change: {
      remainingLength?: string;
      originalLength?: string;
      status?: RollStatus;
      lengthPending?: boolean;
      warehouseId?: string;
      locationId?: string | null;
    },
    movedAt: Date,
  ) {
    return this.db.roll.update({ where: { id }, data: { ...change, lastMovementAt: movedAt } });
  }

  setRemnant(id: string, mark: { at: Date; byUserId: string } | null) {
    return this.db.roll.update({
      where: { id },
      data: mark
        ? { isRemnant: true, remnantAt: mark.at, remnantById: mark.byUserId }
        : { isRemnant: false, remnantAt: null, remnantById: null },
    });
  }

  async markOwnerUnknown(id: string): Promise<void> {
    await this.db.roll.update({ where: { id }, data: { ownerUnknown: true } });
  }

  /** Prices the rolls a receipt created; returns how many. */
  async setCostOfReceipt(
    receiptDocumentId: string,
    itemId: string,
    unitCostEgp: string | null,
  ): Promise<number> {
    const r = await this.db.roll.updateMany({
      where: { receiptDocumentId, itemId },
      data: { unitCostEgp },
    });
    return r.count;
  }

  /** The same for rolls customers brought back that were cut from those, at any depth. */
  setCostOfReturned(
    receiptDocumentId: string,
    itemId: string,
    unitCostEgp: string | null,
  ): Promise<number> {
    return this.db.$executeRaw`
      WITH RECURSIVE back AS (
        SELECT r.id FROM rolls r JOIN rolls o ON o.id = r.origin_roll_id
        WHERE o.receipt_document_id = ${receiptDocumentId}::uuid AND o.item_id = ${itemId}::uuid
        UNION
        SELECT r.id FROM rolls r JOIN back b ON r.origin_roll_id = b.id
      )
      UPDATE rolls SET unit_cost_egp = ${unitCostEgp}::numeric, updated_at = now() WHERE id IN (SELECT id FROM back)`;
  }

  /** Rolls a document brought in by weight whose length is still missing. */
  findPendingOfReceipt(receiptDocumentId: string) {
    return this.db.roll.findMany({ where: { receiptDocumentId, lengthPending: true } });
  }

  /** The same for every item of one design. */
  findPendingOfDesign(designId: string) {
    return this.db.roll.findMany({
      where: { lengthPending: true, status: 'AVAILABLE', item: { designId } },
      orderBy: { code: 'asc' },
    });
  }

  /** Writes a length that became known on the paper row, and adds it to the line's total where there is one. */
  async setReceiptLineLength(row: { id: string; lineId: string }, length: string): Promise<void> {
    await this.db.documentLineRoll.update({
      where: { id: row.id },
      data: { actualLength: length },
    });
    await this.db.documentLine.updateMany({
      where: { id: row.lineId, qtyActual: { not: null } },
      data: { qtyActual: { increment: length } },
    });
  }

  /** The document row that brought a roll in. */
  findReceiptLine(rollId: string, documentId: string) {
    return this.db.documentLineRoll.findFirst({
      where: { rollId, line: { documentId } },
      select: { id: true, lineId: true },
    });
  }

  /** The company's own available rolls in these warehouses, for the stock value. */
  findCompanyValues(warehouseIds: string[]) {
    return this.db.roll.findMany({
      where: {
        warehouseId: { in: warehouseIds },
        status: 'AVAILABLE',
        ownerCustomerId: null,
        ownerUnknown: false,
      },
      select: { itemId: true, warehouseId: true, remainingLength: true, unitCostEgp: true },
    });
  }

  findAvailableByItems(itemIds: string[], warehouseIds: string[], companyOnly: boolean) {
    return this.db.roll.findMany({
      where: {
        warehouseId: { in: warehouseIds },
        itemId: { in: itemIds },
        status: 'AVAILABLE',
        ...(companyOnly ? { ownerCustomerId: null } : {}),
      },
      select: {
        itemId: true,
        warehouseId: true,
        remainingLength: true,
        unitCostEgp: true,
        ownerCustomerId: true,
        ownerUnknown: true,
      },
    });
  }

  /** Rolls of an item that still exist: on the shelf or on the road. */
  findOpenOfItem(itemId: string, warehouseIds: string[]) {
    return this.db.roll.findMany({
      where: {
        itemId,
        warehouseId: { in: warehouseIds },
        status: { in: ['AVAILABLE', 'IN_TRANSIT'] },
      },
      include: placeAndOwner,
      orderBy: { code: 'asc' },
      take: 500,
    });
  }

  /** How many company rolls are available, and their total length. */
  countCompanyStock(warehouseIds: string[]) {
    return this.countAvailable({ warehouseId: { in: warehouseIds }, ownerCustomerId: null });
  }

  /** The same for rolls whose owner is not known yet. */
  countUnknownOwner(warehouseIds: string[]) {
    return this.countAvailable({ warehouseId: { in: warehouseIds }, ownerUnknown: true });
  }

  private async countAvailable(which: Prisma.RollWhereInput) {
    const r = await this.db.roll.aggregate({
      where: { ...which, status: 'AVAILABLE' },
      _count: { _all: true },
      _sum: { remainingLength: true },
    });
    return { rolls: r._count._all, length: r._sum.remainingLength };
  }

  async findPage(f: RollFilter, page: { skip: number; take: number }) {
    const where: Prisma.RollWhereInput = {
      warehouseId: { in: f.warehouseIds },
      itemId: f.itemId,
      status: f.status,
      isRemnant: f.remnant,
      lengthPending: f.lengthPending,
      ...(f.owner === 'unknown'
        ? { ownerUnknown: true }
        : { ownerCustomerId: f.owner === 'none' ? null : f.owner || undefined }),
      ...(f.search
        ? {
            OR: [
              { code: { contains: f.search.trim(), mode: 'insensitive' } },
              { lot: { contains: f.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const dir = f.dir ?? 'asc';
    const sorts: Record<string, Prisma.RollOrderByWithRelationInput> = {
      code: { code: dir },
      lot: { lot: dir },
      remaining: { remainingLength: dir },
      original: { originalLength: dir },
      createdAt: { createdAt: dir },
    };
    const [rows, total] = await Promise.all([
      this.db.roll.findMany({
        where,
        ...page,
        orderBy: [sorts[f.sort ?? 'code'] ?? { code: 'asc' }, { id: 'asc' }],
        include: { ...placeAndOwner, item: { include: itemInclude } },
      }),
      this.db.roll.count({ where }),
    ]);
    return { rows, total };
  }

  findForLabels(which: { ids: string[] } | { receiptDocumentId: string }) {
    return this.db.roll.findMany({
      where:
        'ids' in which ? { id: { in: which.ids } } : { receiptDocumentId: which.receiptDocumentId },
      include: labelInclude,
      orderBy: { code: 'asc' },
    });
  }

  async findWithOwner(ids: string[]) {
    return ids.length
      ? this.db.roll.findMany({ where: { id: { in: ids } }, include: { ownerCustomer: true } })
      : [];
  }

  /** The customer's own rolls of these items that are still on the shelf. */
  findAvailableOfCustomer(itemIds: string[], ownerCustomerId: string) {
    return this.db.roll.findMany({
      where: { itemId: { in: itemIds }, ownerCustomerId, status: 'AVAILABLE' },
      include: { item: true },
    });
  }
}
