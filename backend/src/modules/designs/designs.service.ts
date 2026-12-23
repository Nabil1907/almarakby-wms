import { Injectable } from '@nestjs/common';
import type Decimal from 'decimal.js';
import { notFound } from '../../common/errors';
import { type ListQuery } from '../../common/list-query';
import { lengthOfWeight } from '../../common/roll-length';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { RollRepository } from '../stock/roll.repository';
import { StockEngine } from '../stock/stock.engine';
import { DesignRepository } from './design.repository';

/** Trim, upper case, remove spaces and dashes — so "s8-2074 /000123" and "S8 2074/000123" resolve the same design. */
export function normalizeSupplierDesignNo(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]/g, '');
}

@Injectable()
export class DesignsService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly designs: DesignRepository,
    private readonly rolls: RollRepository,
    private readonly engine: StockEngine,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  /** Returns the existing design for this supplier number, or mints the next serial for a new one. Idempotent. */
  resolve(dto: { supplierDesignNo: string; supplierId?: string | null }) {
    const supplierDesignNo = normalizeSupplierDesignNo(dto.supplierDesignNo);
    return this.tx.run(async () => {
      const existing = await this.designs.findBySupplierNo(supplierDesignNo);
      if (existing) return existing;

      const serialNo = (await this.designs.maxSerialNo()) + 1;
      const design = await this.designs.create({
        serialNo,
        supplierDesignNo,
        supplierId: dto.supplierId ?? null,
        createdById: this.ctx.userId,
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
    const asNumber = Number(q.q);
    const result = await this.designs.findPage(
      q,
      q.q
        ? {
            supplierDesignNo: normalizeSupplierDesignNo(q.q),
            serialNo: Number.isNaN(asNumber) ? undefined : asNumber,
          }
        : undefined,
    );
    return {
      ...result,
      items: result.items.map((r) => ({ ...r, itemsUsing: r._count.items, _count: undefined })),
    };
  }

  async get(id: string) {
    const row = await this.designs.findDetail(id);
    if (!row) throw notFound('التصميم غير موجود');
    return { ...row, itemsUsing: row._count.items, _count: undefined };
  }

  update(id: string, dto: { metersPerKg?: string | null; notes?: string | null }) {
    return this.tx.run(async () => {
      const before = await this.designs.findById(id);
      if (!before) throw notFound('التصميم غير موجود');
      const after = await this.designs.update(id, dto);
      await this.audit.record({
        action: 'items.manage',
        entityType: 'Design',
        entityId: id,
        before,
        after,
      });
      const filled = after.metersPerKg ? await this.fillLengths(id, after.metersPerKg) : 0;
      return { ...after, lengthsFilled: filled };
    });
  }

  /** Rolls of the design that came in by weight and waited for this factor get their length now. */
  private async fillLengths(designId: string, metersPerKg: Decimal.Value): Promise<number> {
    const rolls = await this.rolls.findPendingOfDesign(designId);
    for (const r of rolls)
      await this.engine.setRollLength({
        rollId: r.id,
        length: lengthOfWeight(r.weightKg!, metersPerKg),
        source: 'DESIGN',
      });
    return rolls.length;
  }
}
