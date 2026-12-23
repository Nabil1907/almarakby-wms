import { Injectable } from '@nestjs/common';
import { badRequest, conflict, fieldLocked, notFound } from '../../common/errors';
import { buildSearchText } from '../../common/arabic-search';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../rbac/access.service';
import { PermissionService } from '../rbac/permission.service';
import { UsageService } from '../usage/usage.service';
import type {
  CreateFactoryDto,
  CreateLocationDto,
  CreateWarehouseDto,
  UpdateFactoryDto,
  UpdateLocationDto,
  UpdateWarehouseDto,
} from './structure.dto';
import { canSeeWarehouse, visibilityOf } from './visibility';
import { FactoryRepository } from './factory.repository';
import { WarehouseRepository } from './warehouse.repository';
import { LocationRepository } from './location.repository';

const ACTION = 'warehouses.manage' as const;

@Injectable()
export class StructureService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly factories: FactoryRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly locations: LocationRepository,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly perms: PermissionService,
    private readonly usage: UsageService,
    private readonly ctx: RequestContext,
  ) {}

  /** Factories → warehouses → locations, only what the caller's scopes reach. */
  async tree(active: 'true' | 'false' | 'all' = 'true') {
    const userId = this.ctx.userId!;
    const vis = visibilityOf(await this.perms.snapshot(userId));

    const factories = await this.factories.findTree(active);
    return {
      factories: factories
        .map((f) => ({
          ...f,
          warehouses: f.warehouses
            .filter((w) => canSeeWarehouse(vis, w))
            .map((w) => ({ ...w, searchText: undefined })),
        }))
        .filter((f) => vis.all || vis.factoryIds.has(f.id) || f.warehouses.length > 0),
    };
  }

  // ───────────────────────────── factories ─────────────────────────────

  createFactory(dto: CreateFactoryDto) {
    return this.tx
      .run(async () => {
        if (await this.factories.findByCode(dto.code))
          throw conflict('CODE_EXISTS', 'كود المصنع مستخدم من قبل');
        const after = await this.factories.create({ ...dto, createdById: this.ctx.userId });
        await this.audit.record({
          action: ACTION,
          entityType: 'Factory',
          entityId: after.id,
          factoryId: after.id,
          before: null,
          after,
        });
        return after;
      })
      .then(async (f) => {
        await this.perms.invalidateAll();
        return f;
      });
  }

  updateFactory(id: string, dto: UpdateFactoryDto) {
    return this.tx.run(async () => {
      const before = await this.factoryOrThrow(id);
      if (dto.seriesNextNo !== undefined && dto.seriesNextNo < before.seriesNextNo)
        throw badRequest(
          'SERIES_NEXT_NO_BACKWARD',
          'منفعش ترجع رقم السري لرقم اتاخد قبل كده',
          undefined,
          'Cannot move the next series number backward — it may already be printed on a form',
        );
      const after = await this.factories.update(id, dto);
      await this.audit.record({
        action: ACTION,
        entityType: 'Factory',
        entityId: id,
        factoryId: id,
        before,
        after,
      });
      return after;
    });
  }

  setFactoryActive(id: string, isActive: boolean) {
    return this.tx
      .run(async () => {
        const before = await this.factoryOrThrow(id);
        if (!isActive) {
          const n = await this.warehouses.countActiveInFactory(id);
          if (n > 0)
            throw conflict(
              'FACTORY_HAS_ACTIVE_WAREHOUSES',
              'لا يمكن إيقاف مصنع به مخازن نشطة. أوقف مخازنه أولًا',
              { activeWarehouses: n },
            );
        }
        const after = await this.factories.update(id, { isActive });
        await this.audit.record({
          action: ACTION,
          entityType: 'Factory',
          entityId: id,
          factoryId: id,
          before,
          after,
        });
        return after;
      })
      .then(async (f) => {
        await this.perms.invalidateAll();
        return f;
      });
  }

  // ───────────────────────────── warehouses ─────────────────────────────

  createWarehouse(dto: CreateWarehouseDto) {
    return this.tx
      .run(async () => {
        await this.access.require(ACTION, { factoryId: dto.factoryId });
        const factory = await this.factories.findById(dto.factoryId!);
        if (!factory || !factory.isActive)
          throw badRequest('FACTORY_NOT_FOUND', 'المصنع غير موجود أو موقوف');
        if (await this.warehouses.findByCode(dto.code))
          throw conflict('CODE_EXISTS', 'كود المخزن مستخدم من قبل');
        const after = await this.warehouses.create({
          factoryId: dto.factoryId,
          code: dto.code,
          nameAr: dto.nameAr,
          nameEn: dto.nameEn,
          kind: dto.kind,
          isDamaged: dto.isDamaged,
          searchText: buildSearchText(dto.nameAr, dto.nameEn, dto.code),
          createdById: this.ctx.userId,
        });
        await this.audit.record({
          action: ACTION,
          entityType: 'Warehouse',
          entityId: after.id,
          factoryId: after.factoryId,
          before: null,
          after,
        });
        return after;
      })
      .then(async (w) => {
        await this.perms.invalidateAll();
        return w;
      });
  }

  updateWarehouse(id: string, dto: UpdateWarehouseDto) {
    return this.tx
      .run(async () => {
        const before = await this.warehouseOrThrow(id);
        await this.access.require(ACTION, { factoryId: before.factoryId });
        const kindChanged = dto.kind !== undefined && dto.kind !== before.kind;
        const factoryChanged = dto.factoryId !== undefined && dto.factoryId !== before.factoryId;
        if (kindChanged || factoryChanged) {
          if (await this.usage.isUsed('warehouse', id))
            throw fieldLocked(
              [kindChanged && 'kind', factoryChanged && 'factoryId'].filter(Boolean) as string[],
              'نوع المخزن أو المصنع التابع له',
              'The warehouse kind or its factory',
            );
        }
        if (factoryChanged) {
          await this.access.require(ACTION, { factoryId: dto.factoryId });
          const f = await this.factories.findById(dto.factoryId!);
          if (!f?.isActive) throw badRequest('FACTORY_NOT_FOUND', 'المصنع غير موجود أو موقوف');
        }
        const nameAr = dto.nameAr ?? before.nameAr;
        const nameEn = dto.nameEn ?? before.nameEn;
        const after = await this.warehouses.update(id, {
          nameAr,
          nameEn,
          kind: dto.kind,
          isDamaged: dto.isDamaged,
          factoryId: dto.factoryId,
          searchText: buildSearchText(nameAr, nameEn, before.code),
        });
        await this.audit.record({
          action: ACTION,
          entityType: 'Warehouse',
          entityId: id,
          factoryId: after.factoryId,
          before,
          after,
        });
        return after;
      })
      .then(async (w) => {
        await this.perms.invalidateAll();
        return w;
      });
  }

  setWarehouseActive(id: string, isActive: boolean) {
    return this.tx
      .run(async () => {
        const before = await this.warehouseOrThrow(id);
        await this.access.require(ACTION, { factoryId: before.factoryId });
        if (isActive) {
          const f = await this.factories.getById(before.factoryId);
          if (!f.isActive) throw conflict('FACTORY_INACTIVE', 'المصنع موقوف، فعّل المصنع أولًا');
        }
        const after = await this.warehouses.update(id, { isActive });
        await this.audit.record({
          action: ACTION,
          entityType: 'Warehouse',
          entityId: id,
          factoryId: after.factoryId,
          before,
          after,
        });
        return after;
      })
      .then(async (w) => {
        await this.perms.invalidateAll();
        return w;
      });
  }

  // ───────────────────────────── locations ─────────────────────────────

  /** `warehouses.manage` or `items.edit_location`, in that warehouse's scope. */
  private requireLocationAccess(w: { id: string; factoryId: string }) {
    return this.access.requireAny([ACTION, 'items.edit_location'], {
      factoryId: w.factoryId,
      warehouseId: w.id,
    });
  }

  createLocation(dto: CreateLocationDto) {
    return this.tx.run(async () => {
      const w = await this.warehouseOrThrow(dto.warehouseId);
      const key = await this.requireLocationAccess(w);
      if (!w.isActive) throw conflict('WAREHOUSE_INACTIVE', 'المخزن موقوف');
      if (await this.locations.findByCode(w.id, dto.code))
        throw conflict('CODE_EXISTS', 'كود المكان مستخدم في هذا المخزن');
      const after = await this.locations.create({
        warehouseId: w.id,
        code: dto.code,
        nameAr: dto.nameAr,
        nameEn: dto.nameEn,
        createdById: this.ctx.userId,
      });
      await this.audit.record({
        action: key,
        entityType: 'Location',
        entityId: after.id,
        factoryId: w.factoryId,
        before: null,
        after,
      });
      return after;
    });
  }

  updateLocation(id: string, dto: UpdateLocationDto) {
    return this.tx.run(async () => {
      const { warehouse, ...before } = await this.locationOrThrow(id);
      const key = await this.requireLocationAccess(warehouse);
      const after = await this.locations.update(id, { nameAr: dto.nameAr, nameEn: dto.nameEn });
      await this.audit.record({
        action: key,
        entityType: 'Location',
        entityId: id,
        factoryId: warehouse.factoryId,
        before,
        after,
      });
      return after;
    });
  }

  setLocationActive(id: string, isActive: boolean) {
    return this.tx.run(async () => {
      const { warehouse, ...before } = await this.locationOrThrow(id);
      const key = await this.requireLocationAccess(warehouse);
      const after = await this.locations.update(id, { isActive });
      await this.audit.record({
        action: key,
        entityType: 'Location',
        entityId: id,
        factoryId: warehouse.factoryId,
        before,
        after,
      });
      return after;
    });
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private async factoryOrThrow(id: string) {
    const f = await this.factories.findById(id);
    if (!f) throw notFound('المصنع غير موجود');
    return f;
  }

  private async warehouseOrThrow(id: string) {
    const w = await this.warehouses.findById(id);
    if (!w) throw notFound('المخزن غير موجود');
    return w;
  }

  private async locationOrThrow(id: string) {
    const l = await this.locations.findWithWarehouse(id);
    if (!l) throw notFound('المكان غير موجود');
    return l;
  }
}
