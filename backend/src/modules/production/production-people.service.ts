import { Injectable } from '@nestjs/common';
import type { PermissionKey } from '../../common/permissions';
import { PermissionService } from '../rbac/permission.service';
import { UserRepository } from '../users/user.repository';
import { StageSupervisorRepository } from './stage-supervisor.repository';

/** Who does what in a factory's production. The technical admin account is never one of them. */
@Injectable()
export class ProductionPeople {
  constructor(
    private readonly users: UserRepository,
    private readonly perms: PermissionService,
    private readonly supervisors: StageSupervisorRepository,
  ) {}

  /** Active users who hold the key in that factory. */
  async holders(key: PermissionKey, factoryId: string) {
    const ids: string[] = [];
    for (const id of await this.users.findIdsHoldingPermission(key, new Date()))
      if (await this.perms.can(id, key, { factoryId })) ids.push(id);
    return this.supervisors.findUsers(ids);
  }
}
