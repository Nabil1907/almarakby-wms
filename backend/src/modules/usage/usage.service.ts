import { Injectable } from '@nestjs/common';
import { UsageRepository, type UsageEntity } from './usage.repository';

export type { UsageEntity } from './usage.repository';

/**
 * "Used" = any row in stock_movements, rolls, document_lines or documents points at the record.
 * Fields that would change the meaning of those rows lock once this returns true.
 */
@Injectable()
export class UsageService {
  constructor(private readonly usage: UsageRepository) {}

  isUsed(entity: UsageEntity, id: string): Promise<boolean> {
    return this.usage.isUsed(entity, id);
  }
}
