import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { searchWhere } from '../../common/arabic-search';
import {
  activeWhere,
  orderBy,
  pageArgs,
  pageResult,
  type ListQuery,
} from '../../common/list-query';
import { BaseRepository } from '../../prisma/base.repository';

export type PartyKind = 'customer' | 'supplier' | 'workshop';

const SORTS = ['nameAr', 'phone', 'createdAt', 'type', 'country', 'currencyCode', 'jobType'];

export interface PartyRow {
  id: string;
  nameAr: string;
  phone: string | null;
  isActive: boolean;
  [k: string]: unknown;
}
/** Prisma's three delegates share this shape for what we do here. */
interface Delegate {
  findMany(args: object): Promise<PartyRow[]>;
  findUnique(args: object): Promise<PartyRow | null>;
  count(args: object): Promise<number>;
  create(args: object): Promise<PartyRow>;
  update(args: object): Promise<PartyRow>;
}

/** Customers, suppliers and workshops (outside makers included): same columns for everything done here. */
@Injectable()
export class PartyRepository extends BaseRepository {
  private of(kind: PartyKind): Delegate {
    return this.db[kind] as unknown as Delegate;
  }

  /** The reserved "unknown owner" customer is never listed. `filter` holds exact matches on the kind's own columns (`type`, `currencyCode`, …). */
  async findPage(kind: PartyKind, q: ListQuery, filter: Record<string, unknown> = {}) {
    const where = {
      ...activeWhere(q.active),
      ...searchWhere(q.q),
      ...filter,
      ...(kind === 'customer' ? { isSystemUnknownOwner: false } : {}),
    };
    const { skip, take, page } = pageArgs(q);
    const [items, total] = await Promise.all([
      this.of(kind).findMany({
        where,
        skip,
        take,
        orderBy: orderBy(q, SORTS, 'nameAr'),
        omit: { searchText: true },
      }),
      this.of(kind).count({ where }),
    ]);
    return pageResult(items, total, page, take);
  }

  findById(kind: PartyKind, id: string) {
    return this.of(kind).findUnique({ where: { id }, omit: { searchText: true } });
  }

  create(kind: PartyKind, data: Record<string, unknown>) {
    return this.of(kind).create({ data, omit: { searchText: true } });
  }

  update(kind: PartyKind, id: string, data: Record<string, unknown>) {
    return this.of(kind).update({ where: { id }, data, omit: { searchText: true } });
  }

  /** Rows whose search text starts with `namePrefix`, or with the same phone. */
  findSimilar(kind: PartyKind, namePrefix: string, phone: string | null, exceptId?: string) {
    return this.of(kind).findMany({
      where: {
        OR: [{ searchText: { startsWith: namePrefix } }, ...(phone ? [{ phone }] : [])],
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      take: 50,
      omit: { searchText: true },
    });
  }

  async findArabicNames(kind: PartyKind): Promise<string[]> {
    return (await this.of(kind).findMany({ select: { nameAr: true } })).map((r) => r.nameAr);
  }

  findCustomerByCode(code: string) {
    return this.db.customer.findUnique({ where: { code } });
  }

  /** The two-digit fabric codes already given to customers. */
  async findCustomerCodes(): Promise<string[]> {
    const rows = await this.db.customer.findMany({
      where: { code: { not: null } },
      select: { code: true },
    });
    return rows.map((r) => r.code!);
  }

  setCustomerCode(id: string, code: string) {
    return this.db.customer.update({ where: { id }, data: { code }, omit: { searchText: true } });
  }

  createCustomer(data: Prisma.CustomerUncheckedCreateInput) {
    return this.db.customer.create({ data });
  }

  createSupplier(data: Prisma.SupplierUncheckedCreateInput) {
    return this.db.supplier.create({ data });
  }

  createWorkshop(data: Prisma.WorkshopUncheckedCreateInput) {
    return this.db.workshop.create({ data });
  }

  getCustomer(id: string) {
    return this.db.customer.findUniqueOrThrow({ where: { id } });
  }
}
