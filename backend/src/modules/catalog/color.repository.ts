import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { activeWhere, type ListQuery } from '../../common/list-query';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class ColorRepository extends BaseRepository {
  findAll(active: ListQuery['active']) {
    return this.db.color.findMany({
      where: activeWhere(active),
      orderBy: { code: 'asc' },
    });
  }

  findById(id: string) {
    return this.db.color.findUnique({ where: { id } });
  }

  findByCode(code: string) {
    return this.db.color.findUnique({ where: { code } });
  }

  create(data: Prisma.ColorUncheckedCreateInput) {
    return this.db.color.create({ data });
  }

  update(id: string, data: Prisma.ColorUncheckedUpdateInput) {
    return this.db.color.update({ where: { id }, data });
  }
}
