import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { PrismaService } from '../../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

export interface NotifyInput {
  type: string;
  documentId?: string | null;
  titleAr: string;
  titleEn: string;
}

/**
 * In-app notifications now; WhatsApp (Sprint 9) reuses the same `notify()` call, just adding a
 * second row per user with `channel: 'WHATSAPP'` once that channel is wired up.
 */
@Injectable()
export class NotificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: RequestContext,
  ) {}

  /** Writes one IN_APP row per user. Pass `tx` to notify inside the same transaction as the document change. */
  async notify(userIds: string[], input: NotifyInput, tx: Tx | PrismaService = this.prisma): Promise<void> {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) return;
    await tx.notification.createMany({
      data: unique.map((userId) => ({
        userId,
        type: input.type,
        channel: 'IN_APP',
        payload: { documentId: input.documentId ?? null, titleAr: input.titleAr, titleEn: input.titleEn },
        sentAt: new Date(),
      })),
    });
  }

  list(userId: string, unreadOnly = false) {
    return this.prisma.notification.findMany({
      where: { userId, channel: 'IN_APP', ...(unreadOnly ? { readAt: null } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async markRead(userId: string, id: string) {
    const row = await this.prisma.notification.findUnique({ where: { id } });
    if (!row || row.userId !== userId) throw notFound('الإشعار غير موجود', 'Notification not found');
    if (row.readAt) return row;
    return this.prisma.notification.update({ where: { id }, data: { readAt: new Date() } });
  }
}
