import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import type { Prisma } from '@prisma/client';
import { buildSearchText, searchWhere } from '../../common/arabic-search';
import { badRequest, conflict, fieldLocked, notFound } from '../../common/errors';
import { activeWhere, orderBy, pageArgs, pageResult } from '../../common/list-query';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { UsageService } from '../usage/usage.service';
import type { BaseListQuery, CreateItemBaseDto, UpdateItemBaseDto } from './catalog.dto';
import { previewVariantCode } from './item-codes';

const ACTION = 'items.manage' as const;
const include = { category: true, stockUnit: true, purchaseUnit: true } as const;

/** When the purchase unit is the stock unit the factor must be 1. */
export function checkFactor(stockUnitId: string, purchaseUnitId: string, factor: string): void {
  const f = new Decimal(factor);
  if (f.lte(0)) throw badRequest('INVALID_FACTOR', 'معامل الشراء يجب أن يكون أكبر من صفر');
  if (stockUnitId === purchaseUnitId && !f.eq(1))
    throw badRequest(
      'INVALID_FACTOR',
      'عندما تكون وحدة الشراء هي وحدة المخزون يجب أن يكون المعامل 1',
    );
}

@Injectable()
export class ItemBasesService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly audit: AuditService,
    private readonly usage: UsageService,
    private readonly ctx: RequestContext,
  ) {}

  async list(q: BaseListQuery) {
    const where: Prisma.ItemBaseWhereInput = {
      ...activeWhere(q.active),
      ...searchWhere(q.q),
      categoryId: q.categoryId,
      origin: q.origin || undefined,
    };
    const { skip, take, page } = pageArgs(q);
    const [items, total] = await Promise.all([
      this.tx.client.itemBase.findMany({
        where,
        skip,
        take,
        orderBy: orderBy(q, ['code', 'nameAr', 'origin', 'createdAt'], 'code'),
        include: { ...include, _count: { select: { items: true } } },
        omit: { searchText: true },
      }),
      this.tx.client.itemBase.count({ where }),
    ]);
    return pageResult(items, total, page, take);
  }

  /** The base with all its variants, whether the locked fields are locked, and the next variant code. */
  async get(id: string) {
    const base = await this.tx.client.itemBase.findUnique({
      where: { id },
      include: { ...include, items: { orderBy: { code: 'asc' }, omit: { searchText: true } } },
      omit: { searchText: true },
    });
    if (!base) throw notFound('الصنف الأساسي غير موجود');
    return {
      ...base,
      locked: await this.usage.isUsed('itemBase', id),
      nextVariantCode: await previewVariantCode(this.tx.client, id, base.code),
    };
  }

  create(dto: CreateItemBaseDto) {
    return this.tx.run(async () => {
      if (await this.tx.client.itemBase.findUnique({ where: { code: dto.code } }))
        throw conflict('CODE_EXISTS', 'كود الصنف الأساسي مستخدم من قبل');
      await this.assertRefs(dto.categoryId, dto.stockUnitId, dto.purchaseUnitId);
      checkFactor(dto.stockUnitId, dto.purchaseUnitId, dto.purchaseFactor);
      const after = await this.tx.client.itemBase.create({
        data: {
          ...dto,
          searchText: buildSearchText(dto.nameAr, dto.nameEn, dto.code),
          createdById: this.ctx.userId,
        },
      });
      await this.audit.record({
        action: ACTION,
        entityType: 'ItemBase',
        entityId: after.id,
        before: null,
        after,
      });
      return after;
    });
  }

  update(id: string, dto: UpdateItemBaseDto) {
    return this.tx.run(async () => {
      const before = await this.row(id);
      const locked = (
        [
          ['categoryId', dto.categoryId !== undefined && dto.categoryId !== before.categoryId],
          ['stockUnitId', dto.stockUnitId !== undefined && dto.stockUnitId !== before.stockUnitId],
          [
            'purchaseUnitId',
            dto.purchaseUnitId !== undefined && dto.purchaseUnitId !== before.purchaseUnitId,
          ],
          [
            'purchaseFactor',
            dto.purchaseFactor !== undefined &&
              !new Decimal(dto.purchaseFactor).eq(before.purchaseFactor.toString()),
          ],
        ] as const
      )
        .filter(([, changed]) => changed)
        .map(([f]) => f);
      if (locked.length && (await this.usage.isUsed('itemBase', id, this.tx.client)))
        throw fieldLocked(
          [...locked],
          'النوع أو الوحدات أو معامل الشراء',
          'The category, units or purchase factor',
        );

      const next = {
        categoryId: dto.categoryId ?? before.categoryId,
        stockUnitId: dto.stockUnitId ?? before.stockUnitId,
        purchaseUnitId: dto.purchaseUnitId ?? before.purchaseUnitId,
        purchaseFactor: dto.purchaseFactor ?? before.purchaseFactor.toString(),
      };
      if (locked.length)
        await this.assertRefs(next.categoryId, next.stockUnitId, next.purchaseUnitId);
      checkFactor(next.stockUnitId, next.purchaseUnitId, next.purchaseFactor);

      const nameAr = dto.nameAr ?? before.nameAr;
      const nameEn = dto.nameEn ?? before.nameEn;
      const after = await this.tx.client.itemBase.update({
        where: { id },
        data: { ...dto, searchText: buildSearchText(nameAr, nameEn, before.code) },
      });
      // Items are never re-synced here: item search matches the base's own searchText directly
      // (see common/arabic-search.ts#itemSearchConditions), so a base rename can never drift out of
      // step with its items' stored text.
      await this.audit.record({
        action: ACTION,
        entityType: 'ItemBase',
        entityId: id,
        before,
        after,
      });
      return after;
    });
  }

  setActive(id: string, isActive: boolean) {
    return this.tx.run(async () => {
      const before = await this.row(id);
      const after = await this.tx.client.itemBase.update({ where: { id }, data: { isActive } });
      await this.audit.record({
        action: ACTION,
        entityType: 'ItemBase',
        entityId: id,
        before,
        after,
      });
      return after;
    });
  }

  private async row(id: string) {
    const b = await this.tx.client.itemBase.findUnique({ where: { id } });
    if (!b) throw notFound('الصنف الأساسي غير موجود');
    return b;
  }

  private async assertRefs(categoryId: string, stockUnitId: string, purchaseUnitId: string) {
    const [cat, units] = await Promise.all([
      this.tx.client.category.findUnique({ where: { id: categoryId } }),
      this.tx.client.unit.findMany({ where: { id: { in: [stockUnitId, purchaseUnitId] } } }),
    ]);
    if (!cat?.isActive) throw badRequest('CATEGORY_NOT_FOUND', 'النوع غير موجود أو موقوف');
    const need = new Set([stockUnitId, purchaseUnitId]);
    if (units.length !== need.size || units.some((u) => !u.isActive))
      throw badRequest('UNIT_NOT_FOUND', 'الوحدة غير موجودة أو موقوفة');
  }
}
