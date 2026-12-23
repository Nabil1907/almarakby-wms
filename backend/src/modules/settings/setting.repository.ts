import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class SettingRepository extends BaseRepository {
  findByKeys(keys: string[]) {
    return this.db.setting.findMany({ where: { key: { in: keys } } });
  }

  findByKey(key: string) {
    return this.db.setting.findUnique({ where: { key } });
  }

  save(key: string, value: Prisma.InputJsonValue, updatedById: string | undefined) {
    return this.db.setting.upsert({
      where: { key },
      update: { value, updatedById },
      create: { key, value, updatedById },
    });
  }
}
