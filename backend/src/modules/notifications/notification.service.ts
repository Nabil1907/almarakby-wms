import { Injectable } from '@nestjs/common';
import { notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';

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
    private readonly tx: TransactionManager,
    private readonly ctx: RequestContext,
  ) {}

  /** Writes one IN_APP row per user. Pass `tx` to notify inside the same transaction as the document change. */
  async notify(userIds: string[], input: NotifyInput): Promise<void> {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) return;
    await this.tx.client.notification.createMany({
      data: unique.map((userId) => ({
        userId,
        type: input.type,
        channel: 'IN_APP',
        payload: {
          documentId: input.documentId ?? null,
          titleAr: input.titleAr,
          titleEn: input.titleEn,
        },
        sentAt: new Date(),
      })),
    });
  }

  list(userId: string, unreadOnly = false) {
    return this.tx.client.notification.findMany({
      where: { userId, channel: 'IN_APP', ...(unreadOnly ? { readAt: null } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async markRead(userId: string, id: string) {
    const row = await this.tx.client.notification.findUnique({ where: { id } });
    if (!row || row.userId !== userId)
      throw notFound('الإشعار غير موجود', 'Notification not found');
    if (row.readAt) return row;
    return this.tx.client.notification.update({ where: { id }, data: { readAt: new Date() } });
  }
}
