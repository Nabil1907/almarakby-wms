import { Injectable } from '@nestjs/common';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { UserRepository } from '../users/user.repository';
import type { UpdateMeDto } from './auth.dto';

/** What a user reads and changes about themselves. */
@Injectable()
export class MeService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly users: UserRepository,
    private readonly audit: AuditService,
  ) {}

  profile(userId: string) {
    return this.users.getProfile(userId);
  }

  async update(userId: string, dto: UpdateMeDto) {
    return this.tx.run(async () => {
      const before = await this.users.getProfile(userId);
      const after = await this.users.setLanguage(userId, dto.preferredLanguage);
      if (before.preferredLanguage !== after.preferredLanguage) {
        await this.audit.record({
          action: 'users.update',
          entityType: 'User',
          entityId: after.id,
          before,
          after,
        });
      }
      return after;
    });
  }
}
