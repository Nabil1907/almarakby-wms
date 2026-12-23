import { Injectable } from '@nestjs/common';
import type { ScopeType } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

export interface RoleAssignment {
  userId: string;
  roleId: string;
  scopeType: ScopeType;
  factoryId: string | null;
  warehouseId: string | null;
}

@Injectable()
export class UserRoleRepository extends BaseRepository {
  async findUserIdsByRole(roleId: string): Promise<string[]> {
    const rows = await this.db.userRole.findMany({ where: { roleId }, select: { userId: true } });
    return [...new Set(rows.map((r) => r.userId))];
  }

  findSameAssignment(a: RoleAssignment) {
    return this.db.userRole.findFirst({ where: { ...a } });
  }

  findOfUser(id: string, userId: string) {
    return this.db.userRole.findFirst({
      where: { id, userId },
      include: { role: { select: { code: true } } },
    });
  }

  assign(a: RoleAssignment) {
    return this.db.userRole.create({
      data: { ...a },
      include: { role: { select: { code: true, nameAr: true, nameEn: true } } },
    });
  }

  async delete(id: string): Promise<void> {
    await this.db.userRole.delete({ where: { id } });
  }
}
