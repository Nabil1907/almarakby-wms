import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import type { Prisma } from '@prisma/client';
import { badRequest, conflict, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { CreateCurrencyDto, UpdateCurrencyDto } from './settings.dto';

const ACTION = 'settings.manage' as const;
const BASE_CURRENCY = 'EGP';
const fixed = () => conflict('BASE_CURRENCY_FIXED', 'الجنيه المصري ثابت (سعره 1) ولا يمكن تعديله أو إيقافه');

@Injectable()
export class CurrenciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  list(active: 'true' | 'false' | 'all' = 'true') {
    return this.prisma.currency.findMany({
      where: active === 'all' ? {} : { isActive: active !== 'false' },
      orderBy: { code: 'asc' },
    });
  }

  history(code: string) {
    return this.prisma.currencyRateHistory.findMany({
      where: { currencyCode: code.toUpperCase() },
      orderBy: { effectiveFrom: 'desc' },
      include: { createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } } },
    });
  }

  create(dto: CreateCurrencyDto) {
    return this.prisma.$transaction(async (tx) => {
      if (await tx.currency.findUnique({ where: { code: dto.code } })) throw conflict('CODE_EXISTS', 'كود العملة مستخدم من قبل');
      if (new Decimal(dto.defaultRate).lte(0)) throw badRequest('INVALID_RATE', 'السعر يجب أن يكون أكبر من صفر');
      const after = await tx.currency.create({ data: dto });
      await tx.currencyRateHistory.create({ data: { currencyCode: dto.code, rate: dto.defaultRate, createdById: this.ctx.userId } });
      await this.audit.record(tx, { action: ACTION, entityType: 'Currency', entityId: dto.code, before: null, after });
      return after;
    });
  }

  update(code: string, dto: UpdateCurrencyDto) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.row(tx, code);
      if (before.code === BASE_CURRENCY) throw fixed();
      const rateChanged = dto.defaultRate !== undefined && !new Decimal(dto.defaultRate).eq(before.defaultRate.toString());
      if (dto.defaultRate !== undefined && new Decimal(dto.defaultRate).lte(0))
        throw badRequest('INVALID_RATE', 'السعر يجب أن يكون أكبر من صفر');
      const after = await tx.currency.update({ where: { code: before.code }, data: dto });
      // The old rate is never overwritten silently: every change leaves a history row.
      if (rateChanged)
        await tx.currencyRateHistory.create({ data: { currencyCode: before.code, rate: dto.defaultRate!, createdById: this.ctx.userId } });
      await this.audit.record(tx, { action: ACTION, entityType: 'Currency', entityId: before.code, before, after });
      return after;
    });
  }

  setActive(code: string, isActive: boolean) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.row(tx, code);
      if (before.code === BASE_CURRENCY) throw fixed();
      if (!isActive) {
        const n = await tx.supplier.count({ where: { currencyCode: before.code, isActive: true } });
        if (n > 0)
          throw conflict('CURRENCY_IN_USE', 'لا يمكن إيقاف عملة يستخدمها موردون نشطون', { activeSuppliers: n });
      }
      const after = await tx.currency.update({ where: { code: before.code }, data: { isActive } });
      await this.audit.record(tx, { action: ACTION, entityType: 'Currency', entityId: before.code, before, after });
      return after;
    });
  }

  private async row(tx: Prisma.TransactionClient, code: string) {
    const c = await tx.currency.findUnique({ where: { code: code.toUpperCase() } });
    if (!c) throw notFound('العملة غير موجودة');
    return c;
  }
}
