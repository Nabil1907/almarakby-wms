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

  /** Held until the transaction ends: readers share it, whoever changes the value waits for them. */
  async lockByKey(key: string, mode: 'SHARE' | 'UPDATE') {
    if (mode === 'SHARE')
      await this.db.$queryRaw`SELECT 1 FROM settings WHERE key = ${key} FOR SHARE`;
    else await this.db.$queryRaw`SELECT 1 FROM settings WHERE key = ${key} FOR UPDATE`;
    return this.findByKey(key);
  }

  save(key: string, value: Prisma.InputJsonValue, updatedById: string | undefined) {
    return this.db.setting.upsert({
      where: { key },
      update: { value, updatedById },
      create: { key, value, updatedById },
    });
  }
}
