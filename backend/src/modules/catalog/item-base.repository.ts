import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { searchWhere } from '../../common/arabic-search';
import { activeWhere, orderBy, pageArgs, pageResult } from '../../common/list-query';
import { BaseRepository } from '../../prisma/base.repository';
import type { BaseListQuery } from './catalog.dto';

const include = { category: true, stockUnit: true, purchaseUnit: true } as const;

@Injectable()
export class ItemBaseRepository extends BaseRepository {
  async findPage(q: BaseListQuery) {
    const where: Prisma.ItemBaseWhereInput = {
      ...activeWhere(q.active),
      ...searchWhere(q.q),
      categoryId: q.categoryId,
      origin: q.origin || undefined,
    };
    const { skip, take, page } = pageArgs(q);
    const [items, total] = await Promise.all([
      this.db.itemBase.findMany({
        where,
        skip,
        take,
        orderBy: orderBy(q, ['code', 'nameAr', 'origin', 'createdAt'], 'code'),
        include: { ...include, _count: { select: { items: true } } },
        omit: { searchText: true },
      }),
      this.db.itemBase.count({ where }),
    ]);
    return pageResult(items, total, page, take);
  }

  findWithItems(id: string) {
    return this.db.itemBase.findUnique({
      where: { id },
      include: { ...include, items: { orderBy: { code: 'asc' }, omit: { searchText: true } } },
      omit: { searchText: true },
    });
  }

  /** Every base with its variants' Arabic names, for checking an import file. */
  findAllWithVariantNames() {
    return this.db.itemBase.findMany({ include: { items: { select: { variantNameAr: true } } } });
  }

  findById(id: string) {
    return this.db.itemBase.findUnique({ where: { id } });
  }

  findByCode(code: string) {
    return this.db.itemBase.findUnique({ where: { code } });
  }

  /**
   * Locks the base row until the transaction ends, so two admins adding a variant to the same
   * base at the same moment queue up instead of picking the same number.
   */
  async lock(id: string): Promise<void> {
    await this.db.$queryRaw`SELECT id FROM item_bases WHERE id = ${id}::uuid FOR UPDATE`;
  }

  create(data: Prisma.ItemBaseUncheckedCreateInput) {
    return this.db.itemBase.create({ data });
  }

  update(id: string, data: Prisma.ItemBaseUncheckedUpdateInput) {
    return this.db.itemBase.update({ where: { id }, data });
  }
}
