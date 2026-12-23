import { Injectable } from '@nestjs/common';
import { BaseRepository } from '../prisma/base.repository';

@Injectable()
export class HealthRepository extends BaseRepository {
  /** Rejects when the database does not answer. */
  async ping(): Promise<void> {
    await this.db.$queryRaw`SELECT 1`;
  }
}
