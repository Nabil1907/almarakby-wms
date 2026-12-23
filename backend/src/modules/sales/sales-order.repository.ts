import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import type { VisibleScope } from '../rbac/visible-scope';

const detailInclude = {
  customer: true,
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: { include: { item: { include: { base: true } } }, orderBy: { lineNo: 'asc' as const } },
  issues: { include: { factory: true }, orderBy: { createdAt: 'desc' as const } },
  invoices: true,
};

export interface SalesOrderLineData {
  itemId: string;
  unit: 'SETS' | 'PIECES';
  qtySets: number | null;
  qtyPiecesBySize?: Record<string, number>;
  note: string | null;
}

export type SalesOrderDetail = Prisma.SalesOrderGetPayload<{ include: typeof detailInclude }>;

@Injectable()
export class SalesOrderRepository extends BaseRepository {
  async findPage(f: { customerId?: string; status?: string }, page: number) {
    const where: Prisma.SalesOrderWhereInput = {
      ...(f.customerId ? { customerId: f.customerId } : {}),
      ...(f.status ? { status: f.status } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.salesOrder.findMany({
        where,
        include: detailInclude,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 50,
        take: 50,
      }),
      this.db.salesOrder.count({ where }),
    ]);
    return { items, total };
  }

  findDetail(id: string) {
    return this.db.salesOrder.findUnique({ where: { id }, include: detailInclude });
  }

  getDetail(id: string) {
    return this.db.salesOrder.findUniqueOrThrow({ where: { id }, include: detailInclude });
  }

  /** Holds the order until the caller's transaction ends, so two issues do not share one remainder. */
  async lockById(id: string): Promise<void> {
    await this.db.$executeRaw`SELECT 1 FROM sales_orders WHERE id = ${id}::uuid FOR UPDATE`;
  }

  findWithLines(id: string) {
    return this.db.salesOrder.findUnique({ where: { id }, include: { lines: true } });
  }

  /**
   * Orders with something left to issue, with the sizes of each style on hand in the finished-goods stores of the
   * scope. Damaged stores do not count: nothing is sold from them.
   */
  findOpenWithStock(seen: VisibleScope) {
    return this.db.salesOrder.findMany({
      where: { status: { in: ['OPEN', 'PARTIAL'] } },
      include: {
        lines: {
          include: {
            item: {
              select: {
                sizeSkus: {
                  select: {
                    size: true,
                    stockBalances: {
                      where: {
                        qty: { gt: 0 },
                        warehouse: {
                          kind: 'FINISHED',
                          isActive: true,
                          isDamaged: false,
                          ...(seen === 'ALL'
                            ? {}
                            : {
                                OR: [
                                  { factoryId: { in: seen.factoryIds } },
                                  { id: { in: seen.warehouseIds } },
                                ],
                              }),
                        },
                      },
                      select: { warehouse: { select: { factoryId: true } } },
                    },
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  createOpen(data: {
    year: number;
    number: number;
    customerId: string;
    notes: string | null;
    createdById: string;
  }) {
    return this.db.salesOrder.create({ data: { ...data, status: 'OPEN' } });
  }

  async updateHeader(
    id: string,
    data: { customerId: string; notes: string | null },
  ): Promise<void> {
    await this.db.salesOrder.update({ where: { id }, data });
  }

  setStatus(id: string, status: string) {
    return this.db.salesOrder.update({ where: { id }, data: { status } });
  }

  close(id: string, notes: string) {
    return this.db.salesOrder.update({ where: { id }, data: { status: 'CLOSED', notes } });
  }

  // ── lines ──

  /** Numbered from 1 in the order given. */
  async addLines(salesOrderId: string, lines: SalesOrderLineData[]): Promise<void> {
    await this.db.salesOrderLine.createMany({
      data: lines.map((l, i) => ({ ...l, salesOrderId, lineNo: i + 1 })),
    });
  }

  async saveLine(salesOrderId: string, lineNo: number, line: SalesOrderLineData): Promise<void> {
    await this.db.salesOrderLine.upsert({
      where: { salesOrderId_lineNo: { salesOrderId, lineNo } },
      update: line,
      create: { ...line, salesOrderId, lineNo },
    });
  }

  async deleteLinesExcept(salesOrderId: string, itemIds: string[]): Promise<void> {
    await this.db.salesOrderLine.deleteMany({
      where: { salesOrderId, itemId: { notIn: itemIds } },
    });
  }

  findLines(salesOrderId: string) {
    return this.db.salesOrderLine.findMany({ where: { salesOrderId } });
  }

  async findLinesByIds(ids: string[]) {
    return ids.length ? this.db.salesOrderLine.findMany({ where: { id: { in: ids } } }) : [];
  }

  findLine(id: string) {
    return this.db.salesOrderLine.findUnique({ where: { id } });
  }

  async setIssued(
    lineId: string,
    issued: { setsIssued: number } | { piecesIssued: number },
  ): Promise<void> {
    await this.db.salesOrderLine.update({ where: { id: lineId }, data: issued });
  }

  /** How many sets the order asks for; lines counted in pieces add nothing. */
  async sumOrderedSets(salesOrderId: string): Promise<number> {
    const r = await this.db.salesOrderLine.aggregate({
      where: { salesOrderId, unit: 'SETS' },
      _sum: { qtySets: true },
    });
    return r._sum.qtySets ?? 0;
  }
}
