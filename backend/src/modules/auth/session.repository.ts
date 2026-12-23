import { Injectable } from '@nestjs/common';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class SessionRepository extends BaseRepository {
  /** The session behind an access token, with what the guard needs to know about its user. */
  findForGuard(id: string) {
    return this.db.session.findUnique({
      where: { id },
      select: {
        revokedAt: true,
        expiresAt: true,
        user: {
          select: {
            id: true,
            username: true,
            isActive: true,
            isSuperAdmin: true,
            mustChangePassword: true,
          },
        },
      },
    });
  }

  findById(id: string) {
    return this.db.session.findUnique({ where: { id } });
  }

  getWithUser(id: string) {
    return this.db.session.findUniqueOrThrow({ where: { id }, include: { user: true } });
  }

  /**
   * Locks the row first, so two concurrent refreshes of the SAME token serialize right here: the
   * second one only proceeds once the first has committed its rotation.
   */
  async lockWithUser(id: string) {
    const locked = await this.db.$queryRaw<
      { id: string }[]
    >`SELECT id FROM sessions WHERE id = ${id}::uuid FOR UPDATE`;
    if (locked.length === 0) return null;
    return this.db.session.findUnique({ where: { id }, include: { user: true } });
  }

  async create(data: {
    id: string;
    userId: string;
    refreshTokenHash: string;
    userAgent: string | null;
    ip: string | null;
    expiresAt: Date;
  }): Promise<void> {
    await this.db.session.create({ data });
  }

  /** Ends `id` because `replacedById` took over from it. */
  async markRotated(id: string, replacedById: string): Promise<void> {
    await this.db.session.update({
      where: { id },
      data: { replacedById, revokedAt: new Date(), revokedReason: 'rotated' },
    });
  }

  async revoke(id: string, reason: string): Promise<void> {
    await this.db.session.update({
      where: { id },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  /** Ends every live session of the user (except `exceptId`) and says how many there were. */
  async revokeAllOfUser(userId: string, reason: string, exceptId?: string): Promise<number> {
    const { count } = await this.db.session.updateMany({
      where: { userId, revokedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    return count;
  }
}
