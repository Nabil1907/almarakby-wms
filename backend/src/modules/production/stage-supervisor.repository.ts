import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import { factoryRecordsIn, type VisibleScope } from '../rbac/visible-scope';

const userView = {
  id: true,
  fullNameAr: true,
  fullNameEn: true,
  isActive: true,
} satisfies Prisma.UserSelect;

@Injectable()
export class StageSupervisorRepository extends BaseRepository {
  /** Active links only; the user may have been stopped since, which the row says. */
  findVisible(scope: VisibleScope) {
    return this.db.stageSupervisor.findMany({
      where: { AND: [factoryRecordsIn(scope), { isActive: true }] },
      select: {
        id: true,
        stageId: true,
        factoryId: true,
        userId: true,
        user: { select: userView },
      },
      orderBy: [{ user: { fullNameAr: 'asc' } }, { stage: { no: 'asc' } }],
    });
  }

  /** Who can receive work in the stage: linked to it in that factory, with a working account. */
  async findReceivers(stageId: string, factoryId: string): Promise<string[]> {
    const rows = await this.db.stageSupervisor.findMany({
      where: { stageId, factoryId, isActive: true, user: { isActive: true } },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  /** The stages the user answers for in the factory. */
  async findStageIds(factoryId: string, userId: string): Promise<string[]> {
    const rows = await this.db.stageSupervisor.findMany({
      where: { factoryId, userId, isActive: true },
      select: { stageId: true },
      orderBy: { stage: { no: 'asc' } },
    });
    return rows.map((r) => r.stageId);
  }

  /** Makes these the user's stages in the factory: the others are stopped, never deleted. */
  async setStages(
    factoryId: string,
    userId: string,
    stageIds: string[],
    createdById: string | undefined,
  ): Promise<void> {
    await this.db.stageSupervisor.updateMany({
      where: { factoryId, userId, stageId: { notIn: stageIds }, isActive: true },
      data: { isActive: false },
    });
    for (const stageId of stageIds)
      await this.db.stageSupervisor.upsert({
        where: { stageId_factoryId_userId: { stageId, factoryId, userId } },
        update: { isActive: true },
        create: { stageId, factoryId, userId, createdById },
      });
  }

  findUsers(ids: string[]) {
    return this.db.user.findMany({
      where: { id: { in: ids }, isSuperAdmin: false },
      select: userView,
      orderBy: { fullNameAr: 'asc' },
    });
  }
}
