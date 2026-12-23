import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { activeWhere, type ListQuery } from '../../common/list-query';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class UnitRepository extends BaseRepository {
  findAll(active: ListQuery['active']) {
    return this.db.unit.findMany({
      where: activeWhere(active),
      orderBy: { code: 'asc' },
    });
  }

  findById(id: string) {
    return this.db.unit.findUnique({ where: { id } });
  }

  findByIds(ids: string[]) {
    return this.db.unit.findMany({ where: { id: { in: ids } } });
  }

  findByCode(code: string) {
    return this.db.unit.findUnique({ where: { code } });
  }

  create(data: Prisma.UnitUncheckedCreateInput) {
    return this.db.unit.create({ data });
  }

  update(id: string, data: Prisma.UnitUncheckedUpdateInput) {
    return this.db.unit.update({ where: { id }, data });
  }
}
