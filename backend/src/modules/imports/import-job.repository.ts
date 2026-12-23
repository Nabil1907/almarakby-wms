import { Injectable } from '@nestjs/common';
import type { ImportType, Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class ImportJobRepository extends BaseRepository {
  /** Every read leaves out `payload` (the whole file) except `getForCommit`. */
  create(data: {
    type: ImportType;
    fileName: string;
    totalRows: number;
    validRows: number;
    errors: unknown[];
    payload: unknown[];
    createdById: string;
  }) {
    return this.db.importJob.create({
      data: {
        ...data,
        status: 'VALIDATED',
        errors: data.errors as Prisma.InputJsonValue,
        payload: data.payload as Prisma.InputJsonValue,
      },
      omit: { payload: true },
    });
  }

  findType(id: string) {
    return this.db.importJob.findUnique({ where: { id }, select: { type: true } });
  }

  /** Locks the job until the transaction ends: two commits of the same job cannot both run. */
  async lockForCommit(id: string) {
    await this.db.$queryRaw`SELECT id FROM import_jobs WHERE id = ${id}::uuid FOR UPDATE`;
    return this.db.importJob.findUniqueOrThrow({ where: { id } });
  }

  markCommitted(id: string) {
    return this.db.importJob.update({
      where: { id },
      data: { status: 'COMMITTED', committedAt: new Date() },
      omit: { payload: true },
    });
  }

  /** Only a job still waiting to be committed can fail. */
  markFailed(id: string, errors: unknown[]) {
    return this.db.importJob.updateMany({
      where: { id, status: 'VALIDATED' },
      data: { status: 'FAILED', errors: errors as Prisma.InputJsonValue },
    });
  }

  findRecent(types: ImportType[]) {
    return this.db.importJob.findMany({
      where: { type: { in: types } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      omit: { payload: true },
      include: { createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } } },
    });
  }
}
