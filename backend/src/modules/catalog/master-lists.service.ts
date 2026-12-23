import { Injectable } from '@nestjs/common';
import { conflict, fieldLocked, notFound } from '../../common/errors';
import { activeWhere, ListQuery } from '../../common/list-query';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { UsageService } from '../usage/usage.service';
import type {
  CreateColorDto,
  CreateCategoryDto,
  CreateUnitDto,
  UpdateCategoryDto,
  UpdateColorDto,
  UpdateUnitDto,
} from './catalog.dto';

const ACTION = 'items.manage' as const;

/** Categories and units: small lists, so no paging. */
@Injectable()
export class MasterListsService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly audit: AuditService,
    private readonly usage: UsageService,
    private readonly ctx: RequestContext,
  ) {}

  listCategories(q: ListQuery) {
    return this.tx.client.category.findMany({
      where: activeWhere(q.active),
      orderBy: { code: 'asc' },
      include: { _count: { select: { itemBases: true } } },
    });
  }

  listUnits(q: ListQuery) {
    return this.tx.client.unit.findMany({ where: activeWhere(q.active), orderBy: { code: 'asc' } });
  }

  listColors(q: ListQuery) {
    return this.tx.client.color.findMany({
      where: activeWhere(q.active),
      orderBy: { code: 'asc' },
    });
  }

  createColor(dto: CreateColorDto) {
    return this.tx.run(async () => {
      if (await this.tx.client.color.findUnique({ where: { code: dto.code } }))
        throw conflict('CODE_EXISTS', 'كود اللون مستخدم من قبل');
      const after = await this.tx.client.color.create({ data: dto });
      await this.audit.record({
        action: ACTION,
        entityType: 'Color',
        entityId: after.id,
        before: null,
        after,
      });
      return after;
    });
  }

  updateColor(id: string, dto: UpdateColorDto) {
    return this.tx.run(async () => {
      const before = await this.colorRow(id);
      const after = await this.tx.client.color.update({ where: { id }, data: dto });
      await this.audit.record({ action: ACTION, entityType: 'Color', entityId: id, before, after });
      return after;
    });
  }

  setColorActive(id: string, isActive: boolean) {
    return this.tx.run(async () => {
      const before = await this.colorRow(id);
      const after = await this.tx.client.color.update({ where: { id }, data: { isActive } });
      await this.audit.record({ action: ACTION, entityType: 'Color', entityId: id, before, after });
      return after;
    });
  }

  private async colorRow(id: string) {
    const c = await this.tx.client.color.findUnique({ where: { id } });
    if (!c) throw notFound('اللون غير موجود');
    return c;
  }

  createCategory(dto: CreateCategoryDto) {
    return this.tx.run(async () => {
      if (await this.tx.client.category.findUnique({ where: { code: dto.code } }))
        throw conflict('CODE_EXISTS', 'كود النوع مستخدم من قبل');
      const after = await this.tx.client.category.create({
        data: { ...dto, createdById: this.ctx.userId },
      });
      await this.audit.record({
        action: ACTION,
        entityType: 'Category',
        entityId: after.id,
        before: null,
        after,
      });
      return after;
    });
  }

  updateCategory(id: string, dto: UpdateCategoryDto) {
    return this.tx.run(async () => {
      const before = await this.category(id);
      if (dto.trackingMode && dto.trackingMode !== before.trackingMode) {
        if (await this.usage.isUsed('category', id, this.tx.client))
          throw fieldLocked(['trackingMode'], 'طريقة التتبع (رولات أو كميات)', 'The tracking mode');
      }
      const after = await this.tx.client.category.update({ where: { id }, data: dto });
      await this.audit.record({
        action: ACTION,
        entityType: 'Category',
        entityId: id,
        before,
        after,
      });
      return after;
    });
  }

  setCategoryActive(id: string, isActive: boolean) {
    return this.tx.run(async () => {
      const before = await this.category(id);
      const after = await this.tx.client.category.update({ where: { id }, data: { isActive } });
      await this.audit.record({
        action: ACTION,
        entityType: 'Category',
        entityId: id,
        before,
        after,
      });
      return after;
    });
  }

  createUnit(dto: CreateUnitDto) {
    return this.tx.run(async () => {
      if (await this.tx.client.unit.findUnique({ where: { code: dto.code } }))
        throw conflict('CODE_EXISTS', 'كود الوحدة مستخدم من قبل');
      const after = await this.tx.client.unit.create({
        data: { ...dto, createdById: this.ctx.userId },
      });
      await this.audit.record({
        action: ACTION,
        entityType: 'Unit',
        entityId: after.id,
        before: null,
        after,
      });
      return after;
    });
  }

  updateUnit(id: string, dto: UpdateUnitDto) {
    return this.tx.run(async () => {
      const before = await this.unit(id);
      const after = await this.tx.client.unit.update({ where: { id }, data: dto });
      await this.audit.record({ action: ACTION, entityType: 'Unit', entityId: id, before, after });
      return after;
    });
  }

  setUnitActive(id: string, isActive: boolean) {
    return this.tx.run(async () => {
      const before = await this.unit(id);
      const after = await this.tx.client.unit.update({ where: { id }, data: { isActive } });
      await this.audit.record({ action: ACTION, entityType: 'Unit', entityId: id, before, after });
      return after;
    });
  }

  private async category(id: string) {
    const c = await this.tx.client.category.findUnique({ where: { id } });
    if (!c) throw notFound('النوع غير موجود');
    return c;
  }

  private async unit(id: string) {
    const u = await this.tx.client.unit.findUnique({ where: { id } });
    if (!u) throw notFound('الوحدة غير موجودة');
    return u;
  }
}
