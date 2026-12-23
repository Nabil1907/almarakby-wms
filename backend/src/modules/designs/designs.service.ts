import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { notFound } from '../../common/errors';
import { orderBy, pageArgs, pageResult, type ListQuery } from '../../common/list-query';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';

/** Trim, upper case, remove spaces and dashes — so "s8-2074 /000123" and "S8 2074/000123" resolve the same design. */
export function normalizeSupplierDesignNo(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]/g, '');
}

@Injectable()
export class DesignsService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  /** Returns the existing design for this supplier number, or mints the next serial for a new one. Idempotent. */
  resolve(dto: { supplierDesignNo: string; supplierId?: string | null }) {
    const supplierDesignNo = normalizeSupplierDesignNo(dto.supplierDesignNo);
    return this.tx.run(async () => {
      const existing = await this.tx.client.design.findUnique({ where: { supplierDesignNo } });
      if (existing) return existing;
      const max = await this.tx.client.design.aggregate({ _max: { serialNo: true } });
      const serialNo = (max._max.serialNo ?? 0) + 1;
      const design = await this.tx.client.design.create({
        data: {
          serialNo,
          supplierDesignNo,
          supplierId: dto.supplierId ?? null,
          createdById: this.ctx.userId,
        },
      });
      await this.audit.record({
        action: 'items.manage',
        entityType: 'Design',
        entityId: design.id,
        before: null,
        after: design,
      });
      return design;
    });
  }

  async list(q: ListQuery & { q?: string }) {
    let where: Prisma.DesignWhereInput = {};
    if (q.q) {
      const or: Prisma.DesignWhereInput[] = [
        { supplierDesignNo: { contains: normalizeSupplierDesignNo(q.q) } },
      ];
      const asNumber = Number(q.q);
      if (!Number.isNaN(asNumber)) or.push({ serialNo: asNumber });
      where = { OR: or };
    }
    const { skip, take, page } = pageArgs(q);
    const [rows, total] = await Promise.all([
      this.tx.client.design.findMany({
        where,
        skip,
        take,
        orderBy: orderBy(q, ['serialNo', 'supplierDesignNo', 'createdAt'], 'serialNo'),
        include: {
          supplier: { select: { id: true, nameAr: true, nameEn: true } },
          _count: { select: { items: true } },
        },
      }),
      this.tx.client.design.count({ where }),
    ]);
    return pageResult(
      rows.map((r) => ({ ...r, itemsUsing: r._count.items, _count: undefined })),
      total,
      page,
      take,
    );
  }

  async get(id: string) {
    const row = await this.tx.client.design.findUnique({
      where: { id },
      include: {
        supplier: { select: { id: true, nameAr: true, nameEn: true } },
        _count: { select: { items: true } },
      },
    });
    if (!row) throw notFound('التصميم غير موجود');
    return { ...row, itemsUsing: row._count.items, _count: undefined };
  }

  update(id: string, dto: { metersPerKg?: string | null; notes?: string | null }) {
    return this.tx.run(async () => {
      const before = await this.tx.client.design.findUnique({ where: { id } });
      if (!before) throw notFound('التصميم غير موجود');
      const after = await this.tx.client.design.update({ where: { id }, data: dto });
      await this.audit.record({
        action: 'items.manage',
        entityType: 'Design',
        entityId: id,
        before,
        after,
      });
      return after;
    });
  }
}
