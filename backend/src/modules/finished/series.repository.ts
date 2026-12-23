import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import { factoryRecordsIn, type VisibleScope } from '../rbac/visible-scope';

const withParties = { factory: true, customer: true } as const;

const issuedToCutting = (seriesId: string): Prisma.DocumentWhereInput => ({
  type: 'FABRIC_ISSUE',
  seriesId,
  fabricIssueKind: 'TO_CUTTING',
  status: 'POSTED',
});

@Injectable()
export class SeriesRepository extends BaseRepository {
  /** Newest first, with factory and customer. */
  findList(seen: VisibleScope, f: { isClosed?: boolean }) {
    return this.db.series.findMany({
      where: { ...factoryRecordsIn(seen), isClosed: f.isClosed },
      include: withParties,
      orderBy: { createdAt: 'desc' },
    });
  }

  findById(id: string) {
    return this.db.series.findUnique({ where: { id } });
  }

  findWithParties(id: string) {
    return this.db.series.findUnique({ where: { id }, include: withParties });
  }

  /** For the printed card, with the name of whoever closed it. */
  findForPrint(id: string) {
    return this.db.series.findUnique({
      where: { id },
      include: { ...withParties, closedBy: { select: { fullNameAr: true } } },
    });
  }

  findFirstOfFabricOrder(customerFabricOrderId: string) {
    return this.db.series.findFirst({ where: { customerFabricOrderId } });
  }

  create(data: {
    factoryId: string;
    no: number;
    customerId: string | null;
    customerFabricOrderId: string | null;
    notes: string | null;
    createdById: string;
  }) {
    return this.db.series.create({ data });
  }

  close(id: string, byUserId: string) {
    return this.db.series.update({
      where: { id },
      data: { isClosed: true, closedAt: new Date(), closedById: byUserId },
    });
  }

  // ── plan ──

  findPlan(seriesId: string) {
    return this.db.seriesPlanLine.findMany({ where: { seriesId } });
  }

  findPlanWithModel(seriesId: string) {
    return this.db.seriesPlanLine.findMany({
      where: { seriesId },
      include: {
        item: { include: { parentItem: { include: { base: { include: { category: true } } } } } },
      },
    });
  }

  async replacePlan(
    seriesId: string,
    plan: { itemId: string; plannedQty: number }[],
  ): Promise<void> {
    await this.db.seriesPlanLine.deleteMany({ where: { seriesId } });
    if (plan.length)
      await this.db.seriesPlanLine.createMany({
        data: plan.map((p) => ({ seriesId, itemId: p.itemId, plannedQty: p.plannedQty })),
      });
  }

  // ── variances ──

  findVariances(seriesId: string, reason?: string) {
    return this.db.seriesVariance.findMany({ where: { seriesId, reason } });
  }

  createVariance(data: Prisma.SeriesVarianceUncheckedCreateInput) {
    return this.db.seriesVariance.create({ data });
  }

  // ── what was posted against the series ──

  findFinishedReceiptLines(seriesId: string) {
    return this.db.documentLine.findMany({
      where: { document: { type: 'FINISHED_RECEIPT', seriesId, status: 'POSTED' } },
    });
  }

  /** Fabric that went to the cutting floor for this series. */
  findFabricIssueLines(seriesId: string) {
    return this.db.documentLine.findMany({
      where: { document: issuedToCutting(seriesId) },
      include: { rolls: { include: { roll: { select: { ownerCustomerId: true } } } } },
    });
  }

  findFabricIssueLinesWithItem(seriesId: string) {
    return this.db.documentLine.findMany({
      where: { document: issuedToCutting(seriesId) },
      include: {
        item: {
          include: {
            base: { include: { category: true, stockUnit: true } },
            color: true,
            customer: true,
            design: true,
          },
        },
        rolls: true,
      },
    });
  }

  findCuttingReturnLines(seriesId: string) {
    return this.db.documentLine.findMany({
      where: { document: { type: 'CUTTING_RETURN', seriesId, status: 'POSTED' } },
      include: { rolls: true },
    });
  }
}
