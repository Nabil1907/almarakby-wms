import { Injectable } from '@nestjs/common';
import { buildSearchText } from '../../common/arabic-search';
import { parseCustomerMaterialCode } from '../../common/customer-material-code';
import { badRequest, conflict, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../rbac/access.service';
import { PermissionService } from '../rbac/permission.service';
import { canSeeWarehouse, visibilityOf } from '../structure/visibility';
import type { CreateItemDto, ItemListQuery, MinLevelDto, UpdateItemDto } from './catalog.dto';
import { formatVariantCode, maxVariantNumber } from './item-codes';
import { ItemRepository } from './item.repository';
import { ItemBaseRepository } from './item-base.repository';
import { WarehouseRepository } from '../structure/warehouse.repository';
import { LocationRepository } from '../structure/location.repository';
import { ColorRepository } from './color.repository';
import { PartyRepository } from '../parties/party.repository';

const ACTION = 'items.manage' as const;

@Injectable()
export class ItemsService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly items: ItemRepository,
    private readonly bases: ItemBaseRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly locations: LocationRepository,
    private readonly colors: ColorRepository,
    private readonly parties: PartyRepository,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly perms: PermissionService,
    private readonly ctx: RequestContext,
  ) {}

  list(q: ItemListQuery) {
    return this.items.findPage(q);
  }

  /** Item with its base, min levels and locations. Warehouses outside the caller's scopes stay hidden. */
  async get(id: string) {
    const vis = visibilityOf(await this.perms.snapshot(this.ctx.userId!));
    const item = await this.items.findDetail(id);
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
      await this.bases.lock(baseId);
      const base = await this.bases.findById(baseId);
      if (!base) throw notFound('الصنف الأساسي غير موجود');
      if (!base.isActive) throw badRequest('BASE_INACTIVE', 'الصنف الأساسي موقوف');
      await this.checkFabric(dto);
      const dup = await this.items.findActiveVariant(baseId, dto.variantNameAr);
      if (dup)
        throw badRequest('VARIANT_EXISTS', 'يوجد صنف بنفس اللون أو المقاس في هذا الصنف الأساسي');
      let code = dto.code;
      if (code) {
        if (await this.items.findByCode(code))
          throw conflict('CODE_EXISTS', 'كود الصنف مستخدم من قبل');
      } else {
        code = formatVariantCode(
          base.code,
          maxVariantNumber(base.code, await this.items.findCodesInBase(baseId)) + 1,
        );
      }
      const after = await this.items.create({
        code,
        baseId,
        variantNameAr: dto.variantNameAr,
        variantNameEn: dto.variantNameEn,
        colorHex: dto.colorHex ?? null,
        designNo: dto.designNo ?? null,
        colorId: dto.colorId ?? null,
        customerId: dto.customerId ?? null,
        designId: dto.designId ?? null,
        fabricOrigin: dto.fabricOrigin ?? null,
        searchText: buildSearchText(dto.variantNameAr, dto.variantNameEn, code, dto.designNo),
        createdById: this.ctx.userId,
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
      await this.checkFabric({
        designId: dto.designId,
        customerId: dto.customerId === undefined ? before.customerId : dto.customerId,
        fabricOrigin: dto.fabricOrigin,
      });
      const variantNameAr = dto.variantNameAr ?? before.variantNameAr;
      const variantNameEn = dto.variantNameEn ?? before.variantNameEn;
      const designNo = dto.designNo !== undefined ? dto.designNo : before.designNo;
      const after = await this.items.update(id, {
        ...dto,
        searchText: buildSearchText(variantNameAr, variantNameEn, before.code, designNo),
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

  /** Fabric has one owner, a customer or the company, and a design that is registered. */
  private async checkFabric(dto: Pick<CreateItemDto, 'designId' | 'customerId' | 'fabricOrigin'>) {
    if (dto.customerId && dto.fabricOrigin)
      throw badRequest(
        'TWO_OWNERS',
        'القماش يا إما لعميل يا إما بتاع المصنع',
        undefined,
        "Fabric is either a customer's or the company's own",
      );
    if (dto.designId && !(await this.items.designExists(dto.designId)))
      throw badRequest('DESIGN_NOT_FOUND', 'التصميم غير موجود', undefined, 'Design not found');
  }

  /** The sizes a finished style and colour is made in. Each is an item of its own; sizes it has are left alone. */
  addSizes(id: string, sizes: string[]) {
    return this.tx.run(async () => {
      const [style] = await this.items.findByIdsWithCategory([id]);
      if (!style) throw notFound('الصنف غير موجود');
      if (style.base.category.code !== 'FINISHED' || style.parentItemId)
        throw badRequest(
          'NOT_A_STYLE',
          'المقاسات بتتضاف على موديل ولون من المنتج التام بس',
          undefined,
          'Sizes are added to a finished style and colour only',
        );
      await this.bases.lock(style.baseId);
      const have = new Set((await this.items.findSizesOf([id])).map((s) => s.size));
      for (const size of new Set(sizes)) {
        if (have.has(size)) continue;
        const code = `${style.code}-${size}`;
        if (await this.items.findByCode(code))
          throw conflict('CODE_EXISTS', `كود الصنف ${code} مستخدم من قبل`);
        const variantNameAr = `${style.variantNameAr} ${size}`;
        const variantNameEn = `${style.variantNameEn} ${size}`;
        const after = await this.items.create({
          code,
          baseId: style.baseId,
          parentItemId: id,
          size,
          variantNameAr,
          variantNameEn,
          colorHex: style.colorHex,
          colorId: style.colorId,
          searchText: buildSearchText(variantNameAr, variantNameEn, code),
          createdById: this.ctx.userId,
        });
        await this.audit.record({
          action: ACTION,
          entityType: 'Item',
          entityId: after.id,
          before: null,
          after,
        });
      }
      return this.items.findSizesOf([id]);
    });
  }

  setActive(id: string, isActive: boolean) {
    return this.tx.run(async () => {
      const { base: _b, ...before } = await this.row(id);
      const after = await this.items.update(id, { isActive });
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
      const warehouses = await this.warehouses.findAllForScope();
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
      const existing = await this.items.findMinLevels(itemId);
      const label = (wid: string | null) => (wid ? (wh.get(wid)?.code ?? wid) : 'ALL');
      const mine = new Map<string, string>();
      for (const e of existing)
        if (await allowed(e.warehouseId)) mine.set(label(e.warehouseId), e.minQty.toString());

      for (const e of existing) {
        if ((await allowed(e.warehouseId)) && !wanted.has(e.warehouseId))
          await this.items.deleteMinLevel(e.id);
      }
      for (const [wid, minQty] of wanted) {
        const row = existing.find((e) => e.warehouseId === wid);
        if (row) await this.items.updateMinLevel(row.id, minQty);
        else
          await this.items.createMinLevel({
            itemId,
            warehouseId: wid,
            minQty,
            createdById: this.ctx.userId,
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
      return this.items.findMinLevels(itemId);
    });
  }

  // ───────────────────────────── locations ─────────────────────────────

  /** Replaces the item's locations inside the warehouses the caller may edit; others are untouched. */
  setLocations(itemId: string, locationIds: string[]) {
    return this.tx.run(async () => {
      await this.row(itemId);
      const unique = [...new Set(locationIds)];
      const wanted = await this.locations.findByIdsWithWarehouse(unique);
      if (wanted.length !== unique.length) throw badRequest('LOCATION_NOT_FOUND', 'مكان غير موجود');
      for (const l of wanted) {
        await this.access.require('items.edit_location', {
          warehouseId: l.warehouseId,
          factoryId: l.warehouse.factoryId,
        });
        if (!l.isActive || !l.warehouse.isActive)
          throw badRequest('LOCATION_INACTIVE', 'مكان أو مخزن موقوف');
      }
      const existing = await this.items.findLocations(itemId);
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
        if (!unique.includes(e.locationId)) await this.items.removeLocation(e.id);
      const have = new Set(existing.map((e) => e.locationId));
      for (const id of unique) if (!have.has(id)) await this.items.addLocation(itemId, id);

      const names = async (ids: string[]) =>
        (await this.locations.findByIdsWithWarehouse(ids))
          .map((l) => `${l.warehouse.code}/${l.code}`)
          .sort();
      await this.audit.record({
        action: 'items.edit_location',
        entityType: 'Item',
        entityId: itemId,
        before: { locations: await names(mine.map((e) => e.locationId)) },
        after: { locations: await names(unique) },
      });
      return this.items.findLocationLinks(itemId, unique);
    });
  }

  /** Resolves a customer-material code (`C00200302`) to the actual color/customer rows, for a
   *  create form to pre-fill and ask the user to confirm. */
  async parseCustomerMaterialCode(code: string) {
    const parsed = parseCustomerMaterialCode(code);
    if (!parsed) return { matched: false as const };
    const [color, customer] = await Promise.all([
      this.colors.findByCode(parsed.colorCode),
      this.parties.findCustomerByCode(parsed.customerCode),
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
    const i = await this.items.findWithBase(id);
    if (!i) throw notFound('الصنف غير موجود');
    return i;
  }
}
