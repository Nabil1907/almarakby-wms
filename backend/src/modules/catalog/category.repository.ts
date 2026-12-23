import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { activeWhere, type ListQuery } from '../../common/list-query';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class CategoryRepository extends BaseRepository {
  findAll(active: ListQuery['active']) {
    return this.db.category.findMany({
      where: activeWhere(active),
      orderBy: { code: 'asc' },
      include: { _count: { select: { itemBases: true } } },
    });
  }

  findById(id: string) {
    return this.db.category.findUnique({ where: { id } });
  }

  findByCode(code: string) {
    return this.db.category.findUnique({ where: { code } });
  }

  create(data: Prisma.CategoryUncheckedCreateInput) {
    return this.db.category.create({ data });
  }

  update(id: string, data: Prisma.CategoryUncheckedUpdateInput) {
    return this.db.category.update({ where: { id }, data });
  }
}
