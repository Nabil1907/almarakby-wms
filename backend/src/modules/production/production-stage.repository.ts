import { Injectable } from '@nestjs/common';
import type { Prisma, ProductionPart } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

const stepView = {
  id: true,
  stageId: true,
  part: true,
  sortOrder: true,
  nameAr: true,
  nameEn: true,
  isActive: true,
} satisfies Prisma.ProductionStepSelect;

const stageView = {
  id: true,
  no: true,
  code: true,
  nameAr: true,
  nameEn: true,
  lateAfterDays: true,
} satisfies Prisma.ProductionStageSelect;

/** The seven stages and the steps inside them. The same for every factory. */
@Injectable()
export class ProductionStageRepository extends BaseRepository {
  findAllWithSteps() {
    return this.db.productionStage.findMany({
      select: {
        ...stageView,
        steps: { select: stepView, orderBy: [{ part: 'asc' }, { sortOrder: 'asc' }] },
      },
      orderBy: { no: 'asc' },
    });
  }

  findById(id: string) {
    return this.db.productionStage.findUnique({ where: { id }, select: stageView });
  }

  findByIds(ids: string[]) {
    return this.db.productionStage.findMany({
      where: { id: { in: ids } },
      select: stageView,
      orderBy: { no: 'asc' },
    });
  }

  update(id: string, data: { nameAr?: string; nameEn?: string; lateAfterDays?: number }) {
    return this.db.productionStage.update({ where: { id }, data, select: stageView });
  }

  /** Two people adding or moving steps of one stage queue up instead of picking the same place. */
  async lock(id: string): Promise<void> {
    await this.db.$queryRaw`SELECT id FROM production_stages WHERE id = ${id}::uuid FOR UPDATE`;
  }

  /** The step, held until the transaction ends: it cannot be stopped while a machine is put on it. */
  async lockStep(id: string) {
    await this.db.$queryRaw`SELECT id FROM production_steps WHERE id = ${id}::uuid FOR UPDATE`;
    return this.db.productionStep.findUnique({ where: { id }, select: stepView });
  }

  findSteps(stageId: string, part: ProductionPart) {
    return this.db.productionStep.findMany({
      where: { stageId, part },
      select: stepView,
      orderBy: { sortOrder: 'asc' },
    });
  }

  createStep(data: Prisma.ProductionStepUncheckedCreateInput) {
    return this.db.productionStep.create({ data, select: stepView });
  }

  updateStep(id: string, data: Prisma.ProductionStepUncheckedUpdateInput) {
    return this.db.productionStep.update({ where: { id }, data, select: stepView });
  }
}
