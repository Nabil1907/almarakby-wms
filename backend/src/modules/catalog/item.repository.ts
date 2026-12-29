import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { itemSearchConditions, itemSearchRank, searchWhere } from '../../common/arabic-search';
import { activeWhere, orderBy, pageArgs, pageResult } from '../../common/list-query';
import { BaseRepository } from '../../prisma/base.repository';
import type { ItemListQuery } from './catalog.dto';
import { itemInclude } from '../stock/stock-view';

const baseInclude = { category: true, stockUnit: true, purchaseUnit: true } as const;

@Injectable()
export class ItemRepository extends BaseRepository {
  async findPage(q: ItemListQuery) {
    const searchConditions = itemSearchConditions(q.q);
    const where: Prisma.ItemWhereInput = {
      ...activeWhere(q.active),
      baseId: q.baseId,
      base: {
        ...(q.active === 'true' || q.active === undefined ? { isActive: true } : {}),
        categoryId: q.categoryId,
        origin: q.origin || undefined,
        category: q.trackingMode ? { trackingMode: q.trackingMode } : undefined,
      },
      ...(searchConditions ? { AND: searchConditions } : {}),
    };
    const { skip, take, page } = pageArgs(q);
    const sort =
      q.sort === 'baseName'
        ? [{ base: { nameAr: q.dir ?? 'asc' } }, { code: 'asc' as const }]
        : orderBy(q, ['code', 'variantNameAr', 'createdAt'], 'code');
    const include = {
      base: { include: baseInclude, omit: { searchText: true } },
      customer: { select: { nameAr: true, nameEn: true } },
      // The codes on its swatch cards: what the storekeeper has in hand.
      cartelas: { select: { code: true } },
    } as const;

    if (q.q) {
      // Ranking needs the match reason (own text vs base-only), so fetch a bounded candidate set
      // ordered by relevance in app memory, then paginate. The item's own searchText never leaves this function.
      const [candidates, total] = await Promise.all([
        this.db.item.findMany({ where, take: 500, orderBy: sort, include }),
        this.db.item.count({ where }),
      ]);
      const ranked = candidates
        .map((item) => ({ item, rank: itemSearchRank(q.q!, item.code, item.searchText) }))
        .sort((a, b) => a.rank - b.rank)
        .slice(skip, skip + take)
        .map(({ item: { searchText: _s, ...rest } }) => rest);
      return pageResult(ranked, total, page, take);
    }

    const [items, total] = await Promise.all([
      this.db.item.findMany({
        where,
        skip,
        take,
        orderBy: sort,
        include,
        omit: { searchText: true },
      }),
      this.db.item.count({ where }),
    ]);
    return pageResult(items, total, page, take);
  }

  /** The item with its base, minimum levels and locations, whatever warehouse they are in. */
  findDetail(id: string) {
    return this.db.item.findUnique({
      where: { id },
      include: {
        base: { include: baseInclude, omit: { searchText: true } },
        minLevels: {
          include: {
            warehouse: {
              select: { id: true, code: true, nameAr: true, nameEn: true, factoryId: true },
            },
          },
        },
        locations: {
          include: {
            location: {
              include: {
                warehouse: {
                  select: {
                    id: true,
                    code: true,
                    nameAr: true,
                    nameEn: true,
                    factoryId: true,
                    kind: true,
                  },
                },
              },
            },
          },
        },
      },
      omit: { searchText: true },
    });
  }

  /** One item as the list shows it. */
  findRow(id: string) {
    return this.db.item.findUnique({
      where: { id },
      include: {
        base: { include: baseInclude, omit: { searchText: true } },
        customer: { select: { nameAr: true, nameEn: true } },
        cartelas: { select: { code: true } },
      },
      omit: { searchText: true },
    });
  }

  findWithBase(id: string) {
    return this.db.item.findUnique({ where: { id }, include: { base: true } });
  }

  findByCode(code: string) {
    return this.db.item.findUnique({ where: { code } });
  }

  findByCodes(codes: string[]) {
    return this.db.item.findMany({
      where: { code: { in: codes } },
      select: { id: true, code: true, isActive: true },
    });
  }

  findActiveVariant(baseId: string, variantNameAr: string) {
    return this.db.item.findFirst({ where: { baseId, variantNameAr, isActive: true } });
  }

  async findCodesInBase(baseId: string): Promise<string[]> {
    return (await this.db.item.findMany({ where: { baseId }, select: { code: true } })).map(
      (i) => i.code,
    );
  }

  findVariantNamesInBase(baseId: string) {
    return this.db.item.findMany({ where: { baseId }, select: { variantNameAr: true } });
  }

  create(data: Prisma.ItemUncheckedCreateInput) {
    return this.db.item.create({ data, omit: { searchText: true } });
  }

  update(id: string, data: Prisma.ItemUncheckedUpdateInput) {
    return this.db.item.update({ where: { id }, data, omit: { searchText: true } });
  }

  // ── minimum levels ──

  findMinLevels(itemId: string) {
    return this.db.itemMinLevel.findMany({ where: { itemId }, orderBy: { createdAt: 'asc' } });
  }

  /** `warehouseId` null is the company-wide level. The unique key is NULLS NOT DISTINCT, which Prisma cannot upsert. */
  createMinLevel(data: {
    itemId: string;
    warehouseId: string | null;
    minQty: string;
    createdById?: string;
  }) {
    return this.db.itemMinLevel.create({ data });
  }

  updateMinLevel(id: string, minQty: string) {
    return this.db.itemMinLevel.update({ where: { id }, data: { minQty } });
  }

  deleteMinLevel(id: string) {
    return this.db.itemMinLevel.delete({ where: { id } });
  }

  saveWarehouseMinLevel(itemId: string, warehouseId: string, minQty: string, createdById?: string) {
    return this.db.itemMinLevel.upsert({
      where: { itemId_warehouseId: { itemId, warehouseId } },
      create: { itemId, warehouseId, minQty, createdById },
      update: { minQty },
    });
  }

  // ── locations ──

  findLocations(itemId: string) {
    return this.db.itemLocation.findMany({
      where: { itemId },
      include: { location: { include: { warehouse: { select: { id: true, factoryId: true } } } } },
    });
  }

  findLocationLinks(itemId: string, locationIds: string[]) {
    return this.db.itemLocation.findMany({ where: { itemId, locationId: { in: locationIds } } });
  }

  addLocation(itemId: string, locationId: string) {
    return this.db.itemLocation.create({ data: { itemId, locationId } });
  }

  removeLocation(linkId: string) {
    return this.db.itemLocation.delete({ where: { id: linkId } });
  }

  removeLocationsInWarehouse(itemId: string, warehouseId: string) {
    return this.db.itemLocation.deleteMany({ where: { itemId, location: { warehouseId } } });
  }

  /** Remembers that the item is kept there; nothing happens when it already is. */
  async rememberLocation(itemId: string, locationId: string): Promise<void> {
    await this.db.itemLocation.upsert({
      where: { itemId_locationId: { itemId, locationId } },
      update: {},
      create: { itemId, locationId },
    });
  }

  findLocationsInWarehouses(itemId: string, warehouseIds: string[]) {
    return this.db.itemLocation.findMany({
      where: { itemId, location: { warehouseId: { in: warehouseIds } } },
      include: { location: true },
    });
  }

  // ── for stock ──

  /** Minimum levels that count in these warehouses: the company-wide ones and their own. */
  findMinLevelsInWarehouses(itemIds: string[], warehouseIds: string[]) {
    return this.db.itemMinLevel.findMany({
      where: {
        itemId: { in: itemIds },
        OR: [{ warehouseId: null }, { warehouseId: { in: warehouseIds } }],
      },
    });
  }

  findWithCategory(id: string) {
    return this.db.item.findUnique({
      where: { id },
      include: { base: { include: { category: true } } },
    });
  }

  /** One item as every stock response shows it. */
  findForStock(id: string) {
    return this.db.item.findUnique({ where: { id }, include: itemInclude });
  }

  findActiveForStock(f: { categoryId?: string; search?: string } = {}) {
    return this.db.item.findMany({
      where: {
        isActive: true,
        base: { isActive: true, categoryId: f.categoryId || undefined },
        ...searchWhere(f.search),
      },
      include: itemInclude,
      orderBy: { code: 'asc' },
    });
  }

  /** Every item, inactive ones too, with its design's meters-per-kg factor. */
  findAllWithDesignFactor() {
    return this.db.item.findMany({
      include: { ...itemInclude, design: { select: { metersPerKg: true } } },
    });
  }

  /** The meters-per-kg factor of the item's design: a roll received by weight needs it. */
  async findMetersPerKg(id: string) {
    const item = await this.db.item.findUnique({
      where: { id },
      select: { design: { select: { metersPerKg: true } } },
    });
    return item?.design?.metersPerKg;
  }

  // ── finished goods ──

  findByIdsWithCategory(ids: string[]) {
    return this.db.item.findMany({
      where: { id: { in: ids } },
      include: { base: { include: { category: true, stockUnit: true } } },
    });
  }

  async designExists(id: string): Promise<boolean> {
    return (await this.db.design.count({ where: { id } })) > 0;
  }

  async findDesignSerial(id: string): Promise<number | null> {
    const d = await this.db.design.findUnique({ where: { id }, select: { serialNo: true } });
    return d?.serialNo ?? null;
  }

  /** The size SKUs of these style-colors. */
  findSizesOf(parentItemIds: string[]) {
    return this.db.item.findMany({
      where: { parentItemId: { in: parentItemIds } },
      include: { base: { include: { category: true } } },
    });
  }
}
