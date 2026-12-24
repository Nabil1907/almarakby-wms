import { Injectable } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

const userView = {
  id: true,
  username: true,
  fullNameAr: true,
  fullNameEn: true,
  preferredLanguage: true,
  phone: true,
  photoId: true,
  isActive: true,
  isSuperAdmin: true,
  mustChangePassword: true,
  lastLoginAt: true,
  lockedUntil: true,
  createdAt: true,
  userRoles: {
    select: {
      id: true,
      scopeType: true,
      factoryId: true,
      warehouseId: true,
      role: { select: { id: true, code: true, nameAr: true, nameEn: true } },
      factory: { select: { id: true, code: true, nameAr: true, nameEn: true } },
      warehouse: { select: { id: true, code: true, nameAr: true, nameEn: true } },
    },
  },
} satisfies Prisma.UserSelect;

/** What goes into audit before/after: the user without secrets (redaction is a second net). */
const auditView = {
  id: true,
  username: true,
  fullNameAr: true,
  fullNameEn: true,
  preferredLanguage: true,
  phone: true,
  isActive: true,
  isSuperAdmin: true,
  mustChangePassword: true,
} satisfies Prisma.UserSelect;

/** What a user sees about themselves. */
const profileView = {
  id: true,
  username: true,
  fullNameAr: true,
  fullNameEn: true,
  preferredLanguage: true,
  phone: true,
  photoId: true,
  isSuperAdmin: true,
  mustChangePassword: true,
} satisfies Prisma.UserSelect;

const nameView = {
  id: true,
  fullNameAr: true,
  fullNameEn: true,
  username: true,
} satisfies Prisma.UserSelect;

export interface UserListFilter {
  search?: string;
  active?: boolean;
  roleId?: string;
  factoryId?: string;
}

@Injectable()
export class UserRepository extends BaseRepository {
  async findPage(q: UserListFilter, page: number, pageSize: number) {
    const search = q.search?.trim();
    const where: Prisma.UserWhereInput = {
      isActive: q.active,
      ...(search
        ? {
            OR: [
              { fullNameAr: { contains: search, mode: 'insensitive' } },
              { fullNameEn: { contains: search, mode: 'insensitive' } },
              { username: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(q.roleId || q.factoryId
        ? {
            userRoles: {
              some: {
                roleId: q.roleId,
                ...(q.factoryId
                  ? { OR: [{ factoryId: q.factoryId }, { scopeType: 'ALL' as const }] }
                  : {}),
              },
            },
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.db.user.findMany({
        where,
        select: userView,
        orderBy: { fullNameAr: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.db.user.count({ where }),
    ]);
    return { items, total };
  }

  /** The user as the admin screens show them: profile plus role assignments. */
  findWithRoles(id: string) {
    return this.db.user.findUnique({ where: { id }, select: userView });
  }

  getWithRoles(id: string) {
    return this.db.user.findUniqueOrThrow({ where: { id }, select: userView });
  }

  findForAudit(id: string) {
    return this.db.user.findUnique({ where: { id }, select: auditView });
  }

  getForAudit(id: string) {
    return this.db.user.findUniqueOrThrow({ where: { id }, select: auditView });
  }

  /** What a user sees about themselves (`GET /me`). */
  getProfile(id: string) {
    return this.db.user.findUniqueOrThrow({ where: { id }, select: profileView });
  }

  /** The whole row, password hash included: for authentication and internal checks only. */
  findById(id: string) {
    return this.db.user.findUnique({ where: { id } });
  }

  getById(id: string) {
    return this.db.user.findUniqueOrThrow({ where: { id } });
  }

  findByUsername(username: string) {
    return this.db.user.findUnique({ where: { username } });
  }

  findName(id: string) {
    return this.db.user.findUnique({
      where: { id },
      select: { id: true, fullNameAr: true, fullNameEn: true, isSuperAdmin: true },
    });
  }

  /** Everyone, for the audit log's user filter. */
  findAllNames() {
    return this.db.user.findMany({ select: nameView, orderBy: { fullNameAr: 'asc' } });
  }

  /** Active users somebody can delegate to: not themselves, not a super admin. */
  findDelegationCandidates(selfId: string) {
    return this.db.user.findMany({
      where: { isActive: true, isSuperAdmin: false, id: { not: selfId } },
      select: nameView,
      orderBy: { fullNameAr: 'asc' },
    });
  }

  async findActiveSuperAdminIds(): Promise<string[]> {
    const rows = await this.db.user.findMany({
      where: { isActive: true, isSuperAdmin: true },
      select: { id: true },
    });
    return rows.map((u) => u.id);
  }

  create(data: {
    username: string;
    fullNameAr: string;
    fullNameEn: string;
    phone: string | null;
    passwordHash: string;
  }) {
    return this.db.user.create({ data: { ...data, mustChangePassword: true }, select: userView });
  }

  async updateProfile(
    id: string,
    data: { fullNameAr?: string; fullNameEn?: string; phone?: string | null },
  ): Promise<void> {
    await this.db.user.update({ where: { id }, data });
  }

  /** The person's picture now, held until the caller's transaction ends: of two changes at once none is lost. */
  async lockPhoto(id: string): Promise<{ photoId: string | null } | undefined> {
    const rows = await this.db.$queryRaw<
      { photoId: string | null }[]
    >`SELECT photo_id AS "photoId" FROM users WHERE id = ${id}::uuid FOR UPDATE`;
    return rows[0];
  }

  async setPhoto(id: string, photoId: string | null): Promise<void> {
    await this.db.user.update({ where: { id }, data: { photoId } });
  }

  async isPhotoInUse(photoId: string): Promise<boolean> {
    return (await this.db.user.count({ where: { photoId } })) > 0;
  }

  setLanguage(id: string, preferredLanguage: User['preferredLanguage'] | undefined) {
    return this.db.user.update({ where: { id }, data: { preferredLanguage }, select: profileView });
  }

  async setActive(id: string, isActive: boolean): Promise<void> {
    await this.db.user.update({ where: { id }, data: { isActive } });
  }

  /** A password somebody else chose: the user must change it, and any lockout ends. */
  async setTemporaryPassword(id: string, passwordHash: string): Promise<void> {
    await this.db.user.update({
      where: { id },
      data: { passwordHash, mustChangePassword: true, failedLoginCount: 0, lockedUntil: null },
    });
  }

  async setOwnPassword(id: string, passwordHash: string): Promise<void> {
    await this.db.user.update({ where: { id }, data: { passwordHash, mustChangePassword: false } });
  }

  async recordLogin(id: string, at: Date): Promise<void> {
    await this.db.user.update({
      where: { id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: at },
    });
  }

  async setFailedLogins(id: string, failedLoginCount: number): Promise<void> {
    await this.db.user.update({ where: { id }, data: { failedLoginCount } });
  }

  /** Locks the account and restarts the failure count. */
  async lockUntil(id: string, lockedUntil: Date): Promise<void> {
    await this.db.user.update({ where: { id }, data: { failedLoginCount: 0, lockedUntil } });
  }

  /** Active users who hold the key anywhere: by role, by an open override, or as super admin. */
  async findIdsHoldingPermission(permissionKey: string, now: Date): Promise<string[]> {
    const rows = await this.db.user.findMany({
      where: {
        isActive: true,
        OR: [
          { isSuperAdmin: true },
          {
            userRoles: {
              some: {
                role: {
                  isActive: true,
                  rolePermissions: { some: { permissionKey } },
                },
              },
            },
          },
          {
            permissionOverrides: {
              some: {
                permissionKey,
                effect: 'ALLOW',
                revokedAt: null,
                OR: [{ validTo: null }, { validTo: { gt: now } }],
              },
            },
          },
        ],
      },
      select: { id: true },
    });
    return rows.map((u) => u.id);
  }

  async findActiveIds(): Promise<string[]> {
    const rows = await this.db.user.findMany({ where: { isActive: true }, select: { id: true } });
    return rows.map((u) => u.id);
  }

  /** The name printed at the foot of a document. */
  async findArabicName(id: string): Promise<string | null> {
    const u = await this.db.user.findUnique({ where: { id }, select: { fullNameAr: true } });
    return u?.fullNameAr ?? null;
  }
}
