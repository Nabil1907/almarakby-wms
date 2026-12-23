import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { badRequest, conflict, fieldLocked, notFound } from '../../common/errors';
import { buildSearchText } from '../../common/arabic-search';
import { RequestContext } from '../../common/request-context';
import { PrismaService } from '../../prisma/prisma.service';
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

const ACTION = 'warehouses.manage' as const;

@Injectable()
export class StructureService {
  constructor(
    private readonly prisma: PrismaService,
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
    const act = active === 'all' ? {} : { isActive: active !== 'false' };
    const factories = await this.prisma.factory.findMany({
      where: act,
      orderBy: { code: 'asc' },
      include: {
        warehouses: {
          where: act,
          orderBy: { code: 'asc' },
          include: { locations: { where: act, orderBy: { code: 'asc' } } },
        },
      },
    });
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
    return this.prisma.$transaction(async (tx) => {
      if (await tx.factory.findUnique({ where: { code: dto.code } }))
        throw conflict('CODE_EXISTS', 'كود المصنع مستخدم من قبل');
      const after = await tx.factory.create({
        data: { ...dto, createdById: this.ctx.userId },
      });
      await this.audit.record(tx, {
        action: ACTION,
        entityType: 'Factory',
        entityId: after.id,
        factoryId: after.id,
        before: null,
        after,
      });
      return after;
    }).then(async (f) => {
      await this.perms.invalidateAll();
      return f;
    });
  }

  updateFactory(id: string, dto: UpdateFactoryDto) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.factoryOrThrow(tx, id);
      if (dto.seriesNextNo !== undefined && dto.seriesNextNo < before.seriesNextNo)
        throw badRequest(
          'SERIES_NEXT_NO_BACKWARD',
          'منفعش ترجع رقم السري لرقم اتاخد قبل كده',
          undefined,
          'Cannot move the next series number backward — it may already be printed on a form',
        );
      const after = await tx.factory.update({ where: { id }, data: dto });
      await this.audit.record(tx, {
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
    return this.prisma
      .$transaction(async (tx) => {
        const before = await this.factoryOrThrow(tx, id);
        if (!isActive) {
          const n = await tx.warehouse.count({ where: { factoryId: id, isActive: true } });
          if (n > 0)
            throw conflict(
              'FACTORY_HAS_ACTIVE_WAREHOUSES',
              'لا يمكن إيقاف مصنع به مخازن نشطة. أوقف مخازنه أولًا',
              { activeWarehouses: n },
            );
        }
        const after = await tx.factory.update({ where: { id }, data: { isActive } });
        await this.audit.record(tx, {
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
    return this.prisma
      .$transaction(async (tx) => {
        await this.access.require(ACTION, { factoryId: dto.factoryId });
        const factory = await tx.factory.findUnique({ where: { id: dto.factoryId } });
        if (!factory || !factory.isActive) throw badRequest('FACTORY_NOT_FOUND', 'المصنع غير موجود أو موقوف');
        if (await tx.warehouse.findUnique({ where: { code: dto.code } }))
          throw conflict('CODE_EXISTS', 'كود المخزن مستخدم من قبل');
        const after = await tx.warehouse.create({
          data: {
            factoryId: dto.factoryId,
            code: dto.code,
            nameAr: dto.nameAr,
            nameEn: dto.nameEn,
            kind: dto.kind,
            searchText: buildSearchText(dto.nameAr, dto.nameEn, dto.code),
            createdById: this.ctx.userId,
          },
        });
        await this.audit.record(tx, {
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
    return this.prisma
      .$transaction(async (tx) => {
        const before = await this.warehouseOrThrow(tx, id);
        await this.access.require(ACTION, { factoryId: before.factoryId });
        const kindChanged = dto.kind !== undefined && dto.kind !== before.kind;
        const factoryChanged = dto.factoryId !== undefined && dto.factoryId !== before.factoryId;
        if (kindChanged || factoryChanged) {
          if (await this.usage.isUsed('warehouse', id, tx))
            throw fieldLocked(
              [kindChanged && 'kind', factoryChanged && 'factoryId'].filter(Boolean) as string[],
              'نوع المخزن أو المصنع التابع له',
              'The warehouse kind or its factory',
            );
        }
        if (factoryChanged) {
          await this.access.require(ACTION, { factoryId: dto.factoryId });
          const f = await tx.factory.findUnique({ where: { id: dto.factoryId } });
          if (!f?.isActive) throw badRequest('FACTORY_NOT_FOUND', 'المصنع غير موجود أو موقوف');
        }
        const nameAr = dto.nameAr ?? before.nameAr;
        const nameEn = dto.nameEn ?? before.nameEn;
        const after = await tx.warehouse.update({
          where: { id },
          data: {
            nameAr,
            nameEn,
            kind: dto.kind,
            factoryId: dto.factoryId,
            searchText: buildSearchText(nameAr, nameEn, before.code),
          },
        });
        await this.audit.record(tx, {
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
    return this.prisma
      .$transaction(async (tx) => {
        const before = await this.warehouseOrThrow(tx, id);
        await this.access.require(ACTION, { factoryId: before.factoryId });
        if (isActive) {
          const f = await tx.factory.findUniqueOrThrow({ where: { id: before.factoryId } });
          if (!f.isActive)
            throw conflict('FACTORY_INACTIVE', 'المصنع موقوف، فعّل المصنع أولًا');
        }
        const after = await tx.warehouse.update({ where: { id }, data: { isActive } });
        await this.audit.record(tx, {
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
    return this.prisma.$transaction(async (tx) => {
      const w = await this.warehouseOrThrow(tx, dto.warehouseId);
      const key = await this.requireLocationAccess(w);
      if (!w.isActive) throw conflict('WAREHOUSE_INACTIVE', 'المخزن موقوف');
      if (await tx.location.findUnique({ where: { warehouseId_code: { warehouseId: w.id, code: dto.code } } }))
        throw conflict('CODE_EXISTS', 'كود المكان مستخدم في هذا المخزن');
      const after = await tx.location.create({
        data: { warehouseId: w.id, code: dto.code, nameAr: dto.nameAr, nameEn: dto.nameEn, createdById: this.ctx.userId },
      });
      await this.audit.record(tx, {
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
    return this.prisma.$transaction(async (tx) => {
      const { warehouse, ...before } = await this.locationOrThrow(tx, id);
      const key = await this.requireLocationAccess(warehouse);
      const after = await tx.location.update({ where: { id }, data: { nameAr: dto.nameAr, nameEn: dto.nameEn } });
      await this.audit.record(tx, {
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
    return this.prisma.$transaction(async (tx) => {
      const { warehouse, ...before } = await this.locationOrThrow(tx, id);
      const key = await this.requireLocationAccess(warehouse);
      const after = await tx.location.update({ where: { id }, data: { isActive } });
      await this.audit.record(tx, {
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

  private async factoryOrThrow(tx: Prisma.TransactionClient, id: string) {
    const f = await tx.factory.findUnique({ where: { id } });
    if (!f) throw notFound('المصنع غير موجود');
    return f;
  }

  private async warehouseOrThrow(tx: Prisma.TransactionClient, id: string) {
    const w = await tx.warehouse.findUnique({ where: { id } });
    if (!w) throw notFound('المخزن غير موجود');
    return w;
  }

  private async locationOrThrow(tx: Prisma.TransactionClient, id: string) {
    const l = await tx.location.findUnique({ where: { id }, include: { warehouse: true } });
    if (!l) throw notFound('المكان غير موجود');
    return l;
  }
}
