import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { badRequest, conflict, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import type { CreateCurrencyDto, UpdateCurrencyDto } from './settings.dto';
import { CurrencyRepository } from './currency.repository';

const ACTION = 'settings.manage' as const;
const BASE_CURRENCY = 'EGP';
const fixed = () =>
  conflict('BASE_CURRENCY_FIXED', 'الجنيه المصري ثابت (سعره 1) ولا يمكن تعديله أو إيقافه');

@Injectable()
export class CurrenciesService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly currencies: CurrencyRepository,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  list(active: 'true' | 'false' | 'all' = 'true') {
    return this.currencies.findAll(active);
  }

  history(code: string) {
    return this.currencies.rateHistory(code.toUpperCase());
  }

  create(dto: CreateCurrencyDto) {
    return this.tx.run(async () => {
      if (await this.currencies.findByCode(dto.code))
        throw conflict('CODE_EXISTS', 'كود العملة مستخدم من قبل');
      if (new Decimal(dto.defaultRate).lte(0))
        throw badRequest('INVALID_RATE', 'السعر يجب أن يكون أكبر من صفر');
      const after = await this.currencies.create(dto);
      await this.currencies.addRate(dto.code, dto.defaultRate, this.ctx.userId);
      await this.audit.record({
        action: ACTION,
        entityType: 'Currency',
        entityId: dto.code,
        before: null,
        after,
      });
      return after;
    });
  }

  update(code: string, dto: UpdateCurrencyDto) {
    return this.tx.run(async () => {
      const before = await this.row(code);
      if (before.code === BASE_CURRENCY) throw fixed();
      const rateChanged =
        dto.defaultRate !== undefined &&
        !new Decimal(dto.defaultRate).eq(before.defaultRate.toString());
      if (dto.defaultRate !== undefined && new Decimal(dto.defaultRate).lte(0))
        throw badRequest('INVALID_RATE', 'السعر يجب أن يكون أكبر من صفر');
      const after = await this.currencies.update(before.code, dto);
      // The old rate is never overwritten silently: every change leaves a history row.
      if (rateChanged)
        await this.currencies.addRate(before.code, dto.defaultRate!, this.ctx.userId);
      await this.audit.record({
        action: ACTION,
        entityType: 'Currency',
        entityId: before.code,
        before,
        after,
      });
      return after;
    });
  }

  setActive(code: string, isActive: boolean) {
    return this.tx.run(async () => {
      const before = await this.row(code);
      if (before.code === BASE_CURRENCY) throw fixed();
      if (!isActive) {
        const n = await this.currencies.countActiveSuppliers(before.code);
        if (n > 0)
          throw conflict('CURRENCY_IN_USE', 'لا يمكن إيقاف عملة يستخدمها موردون نشطون', {
            activeSuppliers: n,
          });
      }
      const after = await this.currencies.update(before.code, { isActive });
      await this.audit.record({
        action: ACTION,
        entityType: 'Currency',
        entityId: before.code,
        before,
        after,
      });
      return after;
    });
  }

  private async row(code: string) {
    const c = await this.currencies.findByCode(code.toUpperCase());
    if (!c) throw notFound('العملة غير موجودة');
    return c;
  }
}
