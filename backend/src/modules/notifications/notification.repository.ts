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

  /** Announces waiting tasks; one that was announced before is skipped. */
  async createForTasks(
    rows: { userId: string; type: string; dedupeKey: string; payload: Prisma.InputJsonObject }[],
  ): Promise<number> {
    if (rows.length === 0) return 0;
    const { count } = await this.db.notification.createMany({
      data: rows.map((r) => ({ ...r, channel: 'IN_APP' as const, sentAt: new Date() })),
      skipDuplicates: true,
    });
    return count;
  }

  /** Which of these tasks the user was already told about. */
  async findAnnounced(dedupeKeys: string[]): Promise<Set<string>> {
    const rows = await this.db.notification.findMany({
      where: { dedupeKey: { in: dedupeKeys } },
      select: { userId: true, dedupeKey: true },
    });
    return new Set(rows.map((r) => `${r.userId}|${r.dedupeKey}`));
  }

  /** Notifications of these kinds whose task has not been finished yet, read or not. */
  findOpenTasks(where: { types: string[]; prefix: string }) {
    return this.db.notification.findMany({
      where: {
        channel: 'IN_APP',
        doneAt: null,
        OR: [{ type: { in: where.types } }, { type: { startsWith: where.prefix } }],
      },
      select: { id: true, userId: true, type: true, dedupeKey: true, payload: true },
    });
  }

  /**
   * The task is finished: nothing is left to look at, so it counts as read. The key is given up, so that the
   * same task is announced again if it ever comes back.
   */
  async markDone(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const now = new Date();
    await this.db.notification.updateMany({
      where: { id: { in: ids }, readAt: null },
      data: { readAt: now },
    });
    await this.db.notification.updateMany({
      where: { id: { in: ids } },
      data: { doneAt: now, dedupeKey: null },
    });
  }

  async markAllRead(userId: string): Promise<number> {
    const { count } = await this.db.notification.updateMany({
      where: { userId, channel: 'IN_APP', readAt: null },
      data: { readAt: new Date() },
    });
    return count;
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
