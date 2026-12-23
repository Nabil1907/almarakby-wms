import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class NotificationRepository extends BaseRepository {
  /** One IN_APP row per user. */
  async createInApp(
    userIds: string[],
    type: string,
    payload: Record<string, unknown>,
    sentAt: Date | null = null,
  ): Promise<void> {
    if (userIds.length === 0) return;
    await this.db.notification.createMany({
      data: userIds.map((userId) => ({
        userId,
        type,
        channel: 'IN_APP' as const,
        payload: payload as Prisma.InputJsonObject,
        sentAt,
      })),
    });
  }

  findInAppOfUser(userId: string, unreadOnly: boolean) {
    return this.db.notification.findMany({
      where: { userId, channel: 'IN_APP', ...(unreadOnly ? { readAt: null } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  findById(id: string) {
    return this.db.notification.findUnique({ where: { id } });
  }

  markRead(id: string) {
    return this.db.notification.update({ where: { id }, data: { readAt: new Date() } });
  }
}
