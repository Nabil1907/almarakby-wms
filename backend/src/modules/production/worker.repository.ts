import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import { factoryRecordsIn, type VisibleScope } from '../rbac/visible-scope';

const view = {
  id: true,
  factoryId: true,
  name: true,
  isActive: true,
} satisfies Prisma.WorkerSelect;

@Injectable()
export class WorkerRepository extends BaseRepository {
  findVisible(scope: VisibleScope, active: { isActive?: boolean }) {
    return this.db.worker.findMany({
      where: { AND: [factoryRecordsIn(scope), active] },
      select: view,
      orderBy: { name: 'asc' },
    });
  }

  findById(id: string) {
    return this.db.worker.findUnique({ where: { id }, select: view });
  }

  findActiveNames(factoryId: string) {
    return this.db.worker.findMany({
      where: { factoryId, isActive: true },
      select: { id: true, name: true },
    });
  }

  /** Held until the transaction ends: a craftsman is not stopped while being put on a machine. */
  async lock(id: string): Promise<void> {
    await this.db.$queryRaw`SELECT id FROM workers WHERE id = ${id}::uuid FOR UPDATE`;
  }

  create(data: Prisma.WorkerUncheckedCreateInput) {
    return this.db.worker.create({ data, select: view });
  }

  update(id: string, data: { name?: string; isActive?: boolean }) {
    return this.db.worker.update({ where: { id }, data, select: view });
  }
}
