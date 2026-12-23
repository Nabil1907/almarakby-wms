import { Injectable } from '@nestjs/common';
import { notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { NotificationRepository } from './notification.repository';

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
    private readonly notifications: NotificationRepository,
    private readonly ctx: RequestContext,
  ) {}

  /** Writes one IN_APP row per user. Called inside a transaction it joins it, so it commits with the document change. */
  async notify(userIds: string[], input: NotifyInput): Promise<void> {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) return;
    await this.notifications.createInApp(
      unique,
      input.type,
      { documentId: input.documentId ?? null, titleAr: input.titleAr, titleEn: input.titleEn },
      new Date(),
    );
  }

  list(userId: string, unreadOnly = false) {
    return this.notifications.findInAppOfUser(userId, unreadOnly);
  }

  async markAllRead(userId: string) {
    return { read: await this.notifications.markAllRead(userId) };
  }

  async markRead(userId: string, id: string) {
    const row = await this.notifications.findById(id);
    if (!row || row.userId !== userId)
      throw notFound('الإشعار غير موجود', 'Notification not found');
    if (row.readAt) return row;
    return this.notifications.markRead(id);
  }
}
