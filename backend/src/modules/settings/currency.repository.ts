import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { activeWhere, type ListQuery } from '../../common/list-query';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class CurrencyRepository extends BaseRepository {
  findAll(active: ListQuery['active'] = 'true') {
    return this.db.currency.findMany({ where: activeWhere(active), orderBy: { code: 'asc' } });
  }

  findByCode(code: string) {
    return this.db.currency.findUnique({ where: { code } });
  }

  create(data: Prisma.CurrencyUncheckedCreateInput) {
    return this.db.currency.create({ data });
  }

  update(code: string, data: Prisma.CurrencyUncheckedUpdateInput) {
    return this.db.currency.update({ where: { code }, data });
  }

  countActiveSuppliers(currencyCode: string) {
    return this.db.supplier.count({ where: { currencyCode, isActive: true } });
  }

  rateHistory(currencyCode: string) {
    return this.db.currencyRateHistory.findMany({
      where: { currencyCode },
      orderBy: { effectiveFrom: 'desc' },
      include: { createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } } },
    });
  }

  /** Every active currency with the rate that held at that moment (the newest change up to it). */
  async findRatesAt(at: Date) {
    const rows = await this.db.currency.findMany({
      where: { isActive: true },
      orderBy: { code: 'asc' },
      include: {
        rateHistory: {
          where: { effectiveFrom: { lte: at } },
          orderBy: { effectiveFrom: 'desc' },
          take: 1,
        },
      },
    });
    return rows.map(({ rateHistory, ...c }) => ({
      code: c.code,
      nameAr: c.nameAr,
      nameEn: c.nameEn,
      exchangeRate: (rateHistory[0]?.rate ?? c.defaultRate).toString(),
    }));
  }

  addRate(currencyCode: string, rate: string, createdById: string | undefined) {
    return this.db.currencyRateHistory.create({ data: { currencyCode, rate, createdById } });
  }
}
