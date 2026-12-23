import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CustomerFabricOrderListQuery } from './customer-fabric-orders.dto';
import { BaseRepository } from '../../prisma/base.repository';
import { itemInclude } from '../stock/stock-view';
import { factoryRecordsIn, type VisibleScope } from '../rbac/visible-scope';

const detailInclude = {
  factory: true,
  customer: true,
  lines: { include: { item: { include: { ...itemInclude, color: true } } } },
} as const;

@Injectable()
export class CustomerFabricOrderRepository extends BaseRepository {
  findById(id: string) {
    return this.db.customerFabricOrder.findUnique({ where: { id } });
  }

  async findPage(f: CustomerFabricOrderListQuery, seen: VisibleScope, page: number) {
    const where: Prisma.CustomerFabricOrderWhereInput = {
      ...factoryRecordsIn(seen),
      ...(f.customerId ? { customerId: f.customerId } : {}),
      ...(f.status ? { status: f.status } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.customerFabricOrder.findMany({
        where,
        include: detailInclude,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 50,
        take: 50,
      }),
      this.db.customerFabricOrder.count({ where }),
    ]);
    return { items, total };
  }

  findDetail(id: string) {
    return this.db.customerFabricOrder.findUnique({ where: { id }, include: detailInclude });
  }

  createWithLines(
    order: Omit<Prisma.CustomerFabricOrderUncheckedCreateInput, 'lines'>,
    lines: { itemId: string; supplierColorNo: string | null; expectedMeters: string | null }[],
  ) {
    return this.db.customerFabricOrder.create({
      data: { ...order, lines: { create: lines } },
    });
  }

  close(id: string) {
    return this.db.customerFabricOrder.update({ where: { id }, data: { status: 'CLOSED' } });
  }

  /** Receipts whose fabric really came in for this order. */
  findPostedReceipts(id: string) {
    return this.db.document.findMany({
      where: {
        customerFabricOrderId: id,
        type: 'RECEIPT',
        status: { in: ['POSTED', 'SHORTAGE_PENDING', 'CLOSED'] },
      },
      include: { lines: { include: { rolls: true } } },
    });
  }

  /** Leftovers that came back from cutting, of the series cut from this order. */
  findPostedCuttingReturns(id: string) {
    return this.db.document.findMany({
      where: { series: { customerFabricOrderId: id }, type: 'CUTTING_RETURN', status: 'POSTED' },
      include: { lines: { include: { rolls: true } } },
    });
  }

  findPostedIssues(id: string) {
    return this.db.document.findMany({
      where: { customerFabricOrderId: id, type: 'FABRIC_ISSUE', status: 'POSTED' },
      include: { lines: { include: { rolls: true } } },
    });
  }
}
