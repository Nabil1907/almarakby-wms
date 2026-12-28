import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import type { Week } from './production-days';
import { factoryRecordsIn, type VisibleScope } from '../rbac/visible-scope';

const view = {
  id: true,
  factoryId: true,
  code: true,
  kind: true,
  stepId: true,
  isActive: true,
  step: {
    select: { id: true, stageId: true, part: true, sortOrder: true, nameAr: true, nameEn: true },
  },
  assignments: {
    where: { toAt: null },
    select: { fromAt: true, worker: { select: { id: true, name: true } } },
  },
} satisfies Prisma.WorkstationSelect;

type Row = Prisma.WorkstationGetPayload<{ select: typeof view }>;

/** The machine with whoever is on it now. */
const withWorker = ({ assignments, ...w }: Row) => ({
  ...w,
  worker: assignments[0]?.worker ?? null,
});
export type WorkstationView = ReturnType<typeof withWorker>;

const collator = new Intl.Collator('en', { numeric: true });

@Injectable()
export class WorkstationRepository extends BaseRepository {
  /** In the order of the steps, then by code (2 before 10). */
  async findVisible(scope: VisibleScope, active: { isActive?: boolean }) {
    const rows = await this.db.workstation.findMany({
      where: { AND: [factoryRecordsIn(scope), active] },
      select: view,
    });
    return rows
      .map(withWorker)
      .sort((a, b) => a.step.sortOrder - b.step.sortOrder || collator.compare(a.code, b.code));
  }

  async findById(id: string): Promise<WorkstationView | null> {
    const row = await this.db.workstation.findUnique({ where: { id }, select: view });
    return row && withWorker(row);
  }

  findByCode(factoryId: string, code: string) {
    return this.db.workstation.findUnique({
      where: { factoryId_code: { factoryId, code } },
      select: { id: true },
    });
  }

  countActiveOnStep(stepId: string): Promise<number> {
    return this.db.workstation.count({ where: { stepId, isActive: true } });
  }

  async create(data: Prisma.WorkstationUncheckedCreateInput) {
    return withWorker(await this.db.workstation.create({ data, select: view }));
  }

  async update(id: string, data: Prisma.WorkstationUncheckedUpdateInput) {
    return withWorker(await this.db.workstation.update({ where: { id }, data, select: view }));
  }

  /** Held until the transaction ends, so who is on the machine changes one at a time. */
  async lock(id: string): Promise<void> {
    await this.db.$queryRaw`SELECT id FROM workstations WHERE id = ${id}::uuid FOR UPDATE`;
  }

  /** Who was on the machine last in a week. */
  async findWorkerIn(workstationId: string, week: Week): Promise<string | undefined> {
    const [row] = await this.db.$queryRaw<{ worker_id: string }[]>`
      SELECT worker_id FROM workstation_assignments
      WHERE workstation_id = ${workstationId}::uuid
        AND from_at < ((${week.to}::date + 1)::timestamp AT TIME ZONE 'Africa/Cairo')
        AND (to_at IS NULL OR to_at > (${week.from}::date::timestamp AT TIME ZONE 'Africa/Cairo'))
      ORDER BY from_at DESC LIMIT 1`;
    return row?.worker_id;
  }

  async assign(workstationId: string, workerId: string, createdById: string): Promise<void> {
    await this.db.workstationAssignment.create({
      data: { workstationId, workerId, createdById, fromAt: new Date() },
    });
  }

  /** Takes the craftsman off: closing the open row is the only change an assignment ever gets. */
  async closeAssignments(
    where: { workstationId: string } | { workerId: string },
    closedById: string | undefined,
  ): Promise<void> {
    await this.db.workstationAssignment.updateMany({
      where: { ...where, toAt: null },
      data: { toAt: new Date(), closedById },
    });
  }
}
