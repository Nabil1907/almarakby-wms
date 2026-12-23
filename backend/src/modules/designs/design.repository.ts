import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { orderBy, pageArgs, pageResult, type ListQuery } from '../../common/list-query';
import { BaseRepository } from '../../prisma/base.repository';

const detail = {
  supplier: { select: { id: true, nameAr: true, nameEn: true } },
  _count: { select: { items: true } },
} as const;

@Injectable()
export class DesignRepository extends BaseRepository {
  findById(id: string) {
    return this.db.design.findUnique({ where: { id } });
  }

  findDetail(id: string) {
    return this.db.design.findUnique({ where: { id }, include: detail });
  }

  findBySupplierNo(supplierDesignNo: string) {
    return this.db.design.findUnique({ where: { supplierDesignNo } });
  }

  /** The highest serial number so far, 0 when there is no design yet. */
  async maxSerialNo(): Promise<number> {
    const max = await this.db.design.aggregate({ _max: { serialNo: true } });
    return max._max.serialNo ?? 0;
  }

  /** One page; `match` finds a design by part of the supplier's number, or by its own serial. */
  async findPage(q: ListQuery, match?: { supplierDesignNo: string; serialNo?: number }) {
    const where: Prisma.DesignWhereInput = match
      ? {
          OR: [
            { supplierDesignNo: { contains: match.supplierDesignNo } },
            ...(match.serialNo === undefined ? [] : [{ serialNo: match.serialNo }]),
          ],
        }
      : {};
    const { skip, take, page } = pageArgs(q);
    const [rows, total] = await Promise.all([
      this.db.design.findMany({
        where,
        skip,
        take,
        orderBy: orderBy(q, ['serialNo', 'supplierDesignNo', 'createdAt'], 'serialNo'),
        include: detail,
      }),
      this.db.design.count({ where }),
    ]);
    return pageResult(rows, total, page, take);
  }

  create(data: Prisma.DesignUncheckedCreateInput) {
    return this.db.design.create({ data });
  }

  update(id: string, data: Prisma.DesignUncheckedUpdateInput) {
    return this.db.design.update({ where: { id }, data });
  }
}
