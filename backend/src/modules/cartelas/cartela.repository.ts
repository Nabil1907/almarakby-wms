import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

const item = {
  include: {
    base: {
      include: { category: true, stockUnit: true, purchaseUnit: true },
      omit: { searchText: true },
    },
    customer: { select: { nameAr: true, nameEn: true } },
  },
  omit: { searchText: true },
} as const;

/** `print` stays inside: it is for comparing, not for showing. */
const view = {
  include: { item, createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } } },
  omit: { print: true, key: true },
} as const;

/** Receipts that have not reached the stock yet. */
const OPEN_RECEIPT = ['DRAFT', 'PENDING_CONFIRM', 'RETURNED'];

@Injectable()
export class CartelaRepository extends BaseRepository {
  findMany(waiting: boolean) {
    return this.db.cartela.findMany({
      where: { isWaiting: waiting },
      orderBy: { createdAt: 'desc' },
      take: 500,
      ...view,
    });
  }

  findView(id: string) {
    return this.db.cartela.findUniqueOrThrow({ where: { id }, ...view });
  }

  findViews(ids: string[]) {
    return this.db.cartela.findMany({ where: { id: { in: ids } }, ...view });
  }

  /** Locked until the transaction ends, so that two people cannot settle the same card twice. */
  async lock(id: string) {
    await this.db.$queryRaw`SELECT id FROM cartelas WHERE id = ${id}::uuid FOR UPDATE`;
    return this.db.cartela.findUnique({ where: { id }, include: { item: true } });
  }

  findByKey(key: string) {
    return this.db.cartela.findUnique({ where: { key }, ...view });
  }

  /** Cards with a picture whose item can be received for this owner: the factory's, or this customer's too. */
  findPrints(customerId: string | null) {
    return this.db.cartela.findMany({
      where: {
        photoId: { not: null },
        item: {
          isActive: true,
          OR: [{ customerId: null }, ...(customerId ? [{ customerId }] : [])],
        },
      },
      select: { id: true, print: true },
    });
  }

  async codesOf(itemId: string): Promise<string[]> {
    const rows = await this.db.cartela.findMany({ where: { itemId }, select: { code: true } });
    return rows.map((r) => r.code);
  }

  async isPhotoInUse(photoId: string): Promise<boolean> {
    return (await this.db.cartela.count({ where: { photoId } })) > 0;
  }

  create(data: Prisma.CartelaUncheckedCreateInput) {
    return this.db.cartela.create({ data });
  }

  settle(id: string, itemId: string) {
    return this.db.cartela.update({ where: { id }, data: { itemId, isWaiting: false } });
  }

  async isInOpenReceipt(itemId: string): Promise<boolean> {
    const n = await this.db.documentLine.count({
      where: { itemId, document: { type: 'RECEIPT', status: { in: OPEN_RECEIPT } } },
    });
    return n > 0;
  }

  /** The whole rolls in the stores now, to move to another item. */
  findRolls(itemId: string) {
    return this.db.roll.findMany({
      where: { itemId, status: 'AVAILABLE' },
      select: { id: true, warehouseId: true, warehouse: { select: { factoryId: true } } },
      orderBy: { code: 'asc' },
    });
  }
}
