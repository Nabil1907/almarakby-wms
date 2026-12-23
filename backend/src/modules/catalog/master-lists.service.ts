import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { conflict, fieldLocked, notFound } from '../../common/errors';
import { activeWhere, ListQuery } from '../../common/list-query';
import { RequestContext } from '../../common/request-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { UsageService } from '../usage/usage.service';
import type { CreateColorDto, CreateCategoryDto, CreateUnitDto, UpdateCategoryDto, UpdateColorDto, UpdateUnitDto } from './catalog.dto';

const ACTION = 'items.manage' as const;

/** Categories and units: small lists, so no paging. */
@Injectable()
export class MasterListsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly usage: UsageService,
    private readonly ctx: RequestContext,
  ) {}

  listCategories(q: ListQuery) {
    return this.prisma.category.findMany({
      where: activeWhere(q.active),
      orderBy: { code: 'asc' },
      include: { _count: { select: { itemBases: true } } },
    });
  }

  listUnits(q: ListQuery) {
    return this.prisma.unit.findMany({ where: activeWhere(q.active), orderBy: { code: 'asc' } });
  }

  listColors(q: ListQuery) {
    return this.prisma.color.findMany({ where: activeWhere(q.active), orderBy: { code: 'asc' } });
  }

  createColor(dto: CreateColorDto) {
    return this.prisma.$transaction(async (tx) => {
      if (await tx.color.findUnique({ where: { code: dto.code } })) throw conflict('CODE_EXISTS', 'كود اللون مستخدم من قبل');
      const after = await tx.color.create({ data: dto });
      await this.audit.record(tx, { action: ACTION, entityType: 'Color', entityId: after.id, before: null, after });
      return after;
    });
  }

  updateColor(id: string, dto: UpdateColorDto) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.colorRow(tx, id);
      const after = await tx.color.update({ where: { id }, data: dto });
      await this.audit.record(tx, { action: ACTION, entityType: 'Color', entityId: id, before, after });
      return after;
    });
  }

  setColorActive(id: string, isActive: boolean) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.colorRow(tx, id);
      const after = await tx.color.update({ where: { id }, data: { isActive } });
      await this.audit.record(tx, { action: ACTION, entityType: 'Color', entityId: id, before, after });
      return after;
    });
  }

  private async colorRow(tx: Prisma.TransactionClient, id: string) {
    const c = await tx.color.findUnique({ where: { id } });
    if (!c) throw notFound('اللون غير موجود');
    return c;
  }

  createCategory(dto: CreateCategoryDto) {
    return this.prisma.$transaction(async (tx) => {
      if (await tx.category.findUnique({ where: { code: dto.code } }))
        throw conflict('CODE_EXISTS', 'كود النوع مستخدم من قبل');
      const after = await tx.category.create({ data: { ...dto, createdById: this.ctx.userId } });
      await this.audit.record(tx, { action: ACTION, entityType: 'Category', entityId: after.id, before: null, after });
      return after;
    });
  }

  updateCategory(id: string, dto: UpdateCategoryDto) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.category(tx, id);
      if (dto.trackingMode && dto.trackingMode !== before.trackingMode) {
        if (await this.usage.isUsed('category', id, tx))
          throw fieldLocked(['trackingMode'], 'طريقة التتبع (رولات أو كميات)', 'The tracking mode');
      }
      const after = await tx.category.update({ where: { id }, data: dto });
      await this.audit.record(tx, { action: ACTION, entityType: 'Category', entityId: id, before, after });
      return after;
    });
  }

  setCategoryActive(id: string, isActive: boolean) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.category(tx, id);
      const after = await tx.category.update({ where: { id }, data: { isActive } });
      await this.audit.record(tx, { action: ACTION, entityType: 'Category', entityId: id, before, after });
      return after;
    });
  }

  createUnit(dto: CreateUnitDto) {
    return this.prisma.$transaction(async (tx) => {
      if (await tx.unit.findUnique({ where: { code: dto.code } }))
        throw conflict('CODE_EXISTS', 'كود الوحدة مستخدم من قبل');
      const after = await tx.unit.create({ data: { ...dto, createdById: this.ctx.userId } });
      await this.audit.record(tx, { action: ACTION, entityType: 'Unit', entityId: after.id, before: null, after });
      return after;
    });
  }

  updateUnit(id: string, dto: UpdateUnitDto) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.unit(tx, id);
      const after = await tx.unit.update({ where: { id }, data: dto });
      await this.audit.record(tx, { action: ACTION, entityType: 'Unit', entityId: id, before, after });
      return after;
    });
  }

  setUnitActive(id: string, isActive: boolean) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.unit(tx, id);
      const after = await tx.unit.update({ where: { id }, data: { isActive } });
      await this.audit.record(tx, { action: ACTION, entityType: 'Unit', entityId: id, before, after });
      return after;
    });
  }

  private async category(tx: Prisma.TransactionClient, id: string) {
    const c = await tx.category.findUnique({ where: { id } });
    if (!c) throw notFound('النوع غير موجود');
    return c;
  }

  private async unit(tx: Prisma.TransactionClient, id: string) {
    const u = await tx.unit.findUnique({ where: { id } });
    if (!u) throw notFound('الوحدة غير موجودة');
    return u;
  }
}
