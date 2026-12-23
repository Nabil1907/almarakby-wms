import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { buildSearchText, itemSearchConditions, itemSearchRank } from '../../common/arabic-search';
import { parseCustomerMaterialCode } from '../../common/customer-material-code';
import { badRequest, conflict, notFound } from '../../common/errors';
import { activeWhere, orderBy, pageArgs, pageResult } from '../../common/list-query';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../rbac/access.service';
import { PermissionService } from '../rbac/permission.service';
import { canSeeWarehouse, visibilityOf } from '../structure/visibility';
import type { CreateItemDto, ItemListQuery, MinLevelDto, UpdateItemDto } from './catalog.dto';
import { formatVariantCode, lockBase, maxVariantNumber } from './item-codes';

const ACTION = 'items.manage' as const;
const baseInclude = { category: true, stockUnit: true, purchaseUnit: true } as const;

@Injectable()
export class ItemsService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly perms: PermissionService,
    private readonly ctx: RequestContext,
  ) {}

  async list(q: ItemListQuery) {
    const baseWhere: Prisma.ItemBaseWhereInput = {
      ...(q.active === 'true' || q.active === undefined ? { isActive: true } : {}),
      categoryId: q.categoryId,
      origin: q.origin || undefined,
      category: q.trackingMode ? { trackingMode: q.trackingMode } : undefined,
    };
    const searchConditions = itemSearchConditions(q.q);
    const where: Prisma.ItemWhereInput = {
      ...activeWhere(q.active),
      baseId: q.baseId,
      base: baseWhere,
      ...(searchConditions ? { AND: searchConditions } : {}),
    };
    const { skip, take, page } = pageArgs(q);
    const sort =
      q.sort === 'baseName'
        ? [{ base: { nameAr: q.dir ?? 'asc' } }, { code: 'asc' as const }]
        : orderBy(q, ['code', 'variantNameAr', 'createdAt'], 'code');

    if (q.q) {
      // Ranking needs the match reason (own text vs base-only), so fetch a bounded candidate set
      // ordered by relevance in app memory, then paginate. The item's own searchText never leaves this function.
      const [candidates, total] = await Promise.all([
        this.tx.client.item.findMany({
          where,
          take: 500,
          orderBy: sort,
          include: { base: { include: baseInclude, omit: { searchText: true } } },
        }),
        this.tx.client.item.count({ where }),
      ]);
      const ranked = candidates
        .map((item) => ({ item, rank: itemSearchRank(q.q!, item.code, item.searchText) }))
        .sort((a, b) => a.rank - b.rank);
      const page_ = ranked
        .slice(skip, skip + take)
        .map(({ item: { searchText: _s, ...rest } }) => rest);
      return pageResult(page_, total, page, take);
    }

    const [items, total] = await Promise.all([
      this.tx.client.item.findMany({
        where,
        skip,
        take,
        orderBy: sort,
        include: { base: { include: baseInclude, omit: { searchText: true } } },
        omit: { searchText: true },
      }),
      this.tx.client.item.count({ where }),
    ]);
    return pageResult(items, total, page, take);
  }

  /** Item with its base, min levels and locations. Warehouses outside the caller's scopes stay hidden. */
  async get(id: string) {
    const vis = visibilityOf(await this.perms.snapshot(this.ctx.userId!));
    const item = await this.tx.client.item.findUnique({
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
    if (!item) throw notFound('الصنف غير موجود');
    return {
      ...item,
      minLevels: item.minLevels.filter((m) => !m.warehouse || canSeeWarehouse(vis, m.warehouse)),
      locations: item.locations.filter((l) => canSeeWarehouse(vis, l.location.warehouse)),
    };
  }

  /** A new variant under a base, with a generated code `{base}-{NN}`. */
  create(baseId: string, dto: CreateItemDto) {
    return this.tx.run(async () => {
      await lockBase(this.tx.client, baseId);
      const base = await this.tx.client.itemBase.findUnique({ where: { id: baseId } });
      if (!base) throw notFound('الصنف الأساسي غير موجود');
      if (!base.isActive) throw badRequest('BASE_INACTIVE', 'الصنف الأساسي موقوف');
      const dup = await this.tx.client.item.findFirst({
        where: { baseId, variantNameAr: dto.variantNameAr, isActive: true },
      });
      if (dup)
        throw badRequest('VARIANT_EXISTS', 'يوجد صنف بنفس اللون أو المقاس في هذا الصنف الأساسي');
      let code = dto.code;
      if (code) {
        if (await this.tx.client.item.findUnique({ where: { code } }))
          throw conflict('CODE_EXISTS', 'كود الصنف مستخدم من قبل');
      } else {
        code = formatVariantCode(
          base.code,
          (await maxVariantNumber(this.tx.client, baseId, base.code)) + 1,
        );
      }
      const after = await this.tx.client.item.create({
        data: {
          code,
          baseId,
          variantNameAr: dto.variantNameAr,
          variantNameEn: dto.variantNameEn,
          colorHex: dto.colorHex ?? null,
          designNo: dto.designNo ?? null,
          colorId: dto.colorId ?? null,
          customerId: dto.customerId ?? null,
          searchText: buildSearchText(dto.variantNameAr, dto.variantNameEn, code, dto.designNo),
          createdById: this.ctx.userId,
        },
        omit: { searchText: true },
      });
      await this.audit.record({
        action: ACTION,
        entityType: 'Item',
        entityId: after.id,
        before: null,
        after,
      });
      return after;
    });
  }

  update(id: string, dto: UpdateItemDto) {
    return this.tx.run(async () => {
      const before = await this.row(id);
      const variantNameAr = dto.variantNameAr ?? before.variantNameAr;
      const variantNameEn = dto.variantNameEn ?? before.variantNameEn;
      const designNo = dto.designNo !== undefined ? dto.designNo : before.designNo;
      const after = await this.tx.client.item.update({
        where: { id },
        data: {
          ...dto,
          searchText: buildSearchText(variantNameAr, variantNameEn, before.code, designNo),
        },
        omit: { searchText: true },
      });
      const { base: _b, ...beforeRow } = before;
      await this.audit.record({
        action: ACTION,
        entityType: 'Item',
        entityId: id,
        before: beforeRow,
        after,
      });
      return after;
    });
  }

  setActive(id: string, isActive: boolean) {
    return this.tx.run(async () => {
      const { base: _b, ...before } = await this.row(id);
      const after = await this.tx.client.item.update({
        where: { id },
        data: { isActive },
        omit: { searchText: true },
      });
      await this.audit.record({ action: ACTION, entityType: 'Item', entityId: id, before, after });
      return after;
    });
  }

  // ───────────────────────────── min levels ─────────────────────────────

  /**
   * Replaces the minimum levels the caller is allowed to touch (a warehouse in their scope; the
   * company-wide one needs the key in scope ALL). Levels outside their scope are left alone.
   */
  setMinLevels(itemId: string, levels: MinLevelDto[]) {
    return this.tx.run(async () => {
      await this.row(itemId);
      const wanted = new Map<string | null, string>();
      for (const l of levels) {
        if (wanted.has(l.warehouseId))
          throw badRequest('DUPLICATE_LEVEL', 'مخزن مكرر في الحدود الدنيا');
        wanted.set(l.warehouseId, l.minQty);
      }
      const warehouses = await this.tx.client.warehouse.findMany({
        select: { id: true, code: true, factoryId: true },
      });
      const wh = new Map(warehouses.map((w) => [w.id, w]));
      const allowedCache = new Map<string | null, boolean>();
      const allowed = async (warehouseId: string | null) => {
        if (!allowedCache.has(warehouseId)) {
          const w = warehouseId ? wh.get(warehouseId) : null;
          allowedCache.set(
            warehouseId,
            warehouseId
              ? !!w &&
                  (await this.access.has('items.edit_min', { warehouseId, factoryId: w.factoryId }))
              : await this.hasAll('items.edit_min'),
          );
        }
        return allowedCache.get(warehouseId)!;
      };
      for (const wid of wanted.keys()) {
        if (wid && !wh.has(wid)) throw badRequest('WAREHOUSE_NOT_FOUND', 'المخزن غير موجود');
        if (!(await allowed(wid))) {
          if (wid)
            await this.access.require('items.edit_min', {
              warehouseId: wid,
              factoryId: wh.get(wid)!.factoryId,
            });
          else await this.access.requireAllScope('items.edit_min');
        }
      }
      const existing = await this.tx.client.itemMinLevel.findMany({ where: { itemId } });
      const label = (wid: string | null) => (wid ? (wh.get(wid)?.code ?? wid) : 'ALL');
      const mine = new Map<string, string>();
      for (const e of existing)
        if (await allowed(e.warehouseId)) mine.set(label(e.warehouseId), e.minQty.toString());

      for (const e of existing) {
        if ((await allowed(e.warehouseId)) && !wanted.has(e.warehouseId))
          await this.tx.client.itemMinLevel.delete({ where: { id: e.id } });
      }
      for (const [wid, minQty] of wanted) {
        const row = existing.find((e) => e.warehouseId === wid);
        if (row)
          await this.tx.client.itemMinLevel.update({ where: { id: row.id }, data: { minQty } });
        else
          await this.tx.client.itemMinLevel.create({
            data: { itemId, warehouseId: wid, minQty, createdById: this.ctx.userId },
          });
      }
      const after = Object.fromEntries([...wanted].map(([wid, q]) => [label(wid), q]));
      await this.audit.record({
        action: 'items.edit_min',
        entityType: 'Item',
        entityId: itemId,
        before: { minLevels: Object.fromEntries(mine) },
        after: { minLevels: after },
      });
      return this.tx.client.itemMinLevel.findMany({
        where: { itemId },
        orderBy: { createdAt: 'asc' },
      });
    });
  }

  // ───────────────────────────── locations ─────────────────────────────

  /** Replaces the item's locations inside the warehouses the caller may edit; others are untouched. */
  setLocations(itemId: string, locationIds: string[]) {
    return this.tx.run(async () => {
      await this.row(itemId);
      const unique = [...new Set(locationIds)];
      const wanted = await this.tx.client.location.findMany({
        where: { id: { in: unique } },
        include: {
          warehouse: { select: { id: true, code: true, factoryId: true, isActive: true } },
        },
      });
      if (wanted.length !== unique.length) throw badRequest('LOCATION_NOT_FOUND', 'مكان غير موجود');
      for (const l of wanted) {
        await this.access.require('items.edit_location', {
          warehouseId: l.warehouseId,
          factoryId: l.warehouse.factoryId,
        });
        if (!l.isActive || !l.warehouse.isActive)
          throw badRequest('LOCATION_INACTIVE', 'مكان أو مخزن موقوف');
      }
      const existing = await this.tx.client.itemLocation.findMany({
        where: { itemId },
        include: {
          location: { include: { warehouse: { select: { id: true, factoryId: true } } } },
        },
      });
      const mine = [];
      for (const e of existing) {
        if (
          await this.access.has('items.edit_location', {
            warehouseId: e.location.warehouseId,
            factoryId: e.location.warehouse.factoryId,
          })
        )
          mine.push(e);
      }
      for (const e of mine)
        if (!unique.includes(e.locationId))
          await this.tx.client.itemLocation.delete({ where: { id: e.id } });
      const have = new Set(existing.map((e) => e.locationId));
      for (const id of unique)
        if (!have.has(id))
          await this.tx.client.itemLocation.create({ data: { itemId, locationId: id } });

      const names = async (ids: string[]) =>
        (
          await this.tx.client.location.findMany({
            where: { id: { in: ids } },
            include: { warehouse: { select: { code: true } } },
            orderBy: { code: 'asc' },
          })
        )
          .map((l) => `${l.warehouse.code}/${l.code}`)
          .sort();
      await this.audit.record({
        action: 'items.edit_location',
        entityType: 'Item',
        entityId: itemId,
        before: { locations: await names(mine.map((e) => e.locationId)) },
        after: { locations: await names(unique) },
      });
      return this.tx.client.itemLocation.findMany({
        where: { itemId, locationId: { in: unique } },
      });
    });
  }

  /** Resolves a customer-material code (`C00200302`) to the actual color/customer rows, for a
   *  create form to pre-fill and ask the user to confirm. */
  async parseCustomerMaterialCode(code: string) {
    const parsed = parseCustomerMaterialCode(code);
    if (!parsed) return { matched: false as const };
    const [color, customer] = await Promise.all([
      this.tx.client.color.findUnique({ where: { code: parsed.colorCode } }),
      this.tx.client.customer.findUnique({ where: { code: parsed.customerCode } }),
    ]);
    return {
      matched: true as const,
      colorCode: parsed.colorCode,
      customerCode: parsed.customerCode,
      color,
      customer,
    };
  }

  private async hasAll(key: 'items.edit_min'): Promise<boolean> {
    const snap = await this.perms.snapshot(this.ctx.userId!);
    return !!snap.permissions[key]?.scopes.some((s) => s.type === 'ALL');
  }

  private async row(id: string) {
    const i = await this.tx.client.item.findUnique({ where: { id }, include: { base: true } });
    if (!i) throw notFound('الصنف غير موجود');
    return i;
  }
}
