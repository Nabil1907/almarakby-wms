import { Injectable, Logger } from '@nestjs/common';
import { cairoDate } from '../../common/cairo-time';
import { NotificationRepository } from '../notifications/notification.repository';
import { FactoryRepository } from '../structure/factory.repository';
import { ProductionBoardService } from './production-board.service';
import { isDayOff } from './production-days';
import { ProductionIntegrityService } from './production-integrity.service';
import { ProductionPeople } from './production-people.service';

const LATE = 'production.late';

/** PS-23: every working morning, how many cards are late, to whoever answers for the factory. */
@Injectable()
export class ProductionLateService {
  private readonly logger = new Logger(ProductionLateService.name);

  constructor(
    private readonly board: ProductionBoardService,
    private readonly people: ProductionPeople,
    private readonly factories: FactoryRepository,
    private readonly notifications: NotificationRepository,
    private readonly integrity: ProductionIntegrityService,
  ) {}

  /** The morning's work. Returns how many people were told. */
  async runDaily(): Promise<number> {
    const { ok, differences } = await this.integrity.check();
    if (!ok)
      this.logger.error(
        `Production balances: ${differences.length} difference(s): ${JSON.stringify(differences.slice(0, 5))}`,
      );
    return this.notifyLate();
  }

  /** One notification a day for each person, for the factories they see. The key keeps a second run silent. */
  async notifyLate(): Promise<number> {
    const now = new Date();
    if (isDayOff(now)) return 0;
    const factories = await this.factories.findActiveNames();
    const late = (await this.board.running(factories.map((f) => f.id))).filter(
      (c) => c.lateDays > 0,
    );
    const mine = new Map<string, { nameAr: string; nameEn: string; count: number }[]>();
    for (const f of factories) {
      const count = late.filter((c) => c.factoryId === f.id).length;
      if (count === 0) continue;
      for (const user of await this.people.holders('production.reverse', f.id))
        mine.set(user.id, [
          ...(mine.get(user.id) ?? []),
          { nameAr: f.nameAr, nameEn: f.nameEn, count },
        ]);
    }
    return this.notifications.createForTasks(
      [...mine].map(([userId, list]) => {
        const total = list.reduce((sum, f) => sum + f.count, 0);
        const where = (name: 'nameAr' | 'nameEn', comma: string) =>
          list.map((f) => (list.length > 1 ? `${f[name]} ${f.count}` : f[name])).join(comma);
        return {
          userId,
          type: LATE,
          dedupeKey: `${LATE}:${cairoDate(now)}`,
          payload: {
            documentId: null,
            titleAr: `${lateCards(total)} في مراحل التشغيل: ${where('nameAr', '، ')}`,
            titleEn: `${total} late ${total === 1 ? 'card' : 'cards'} in production: ${where('nameEn', ', ')}`,
          },
        };
      }),
    );
  }
}

const lateCards = (n: number) => {
  if (n === 1) return 'كارت واحد متأخر';
  if (n === 2) return 'كارتين متأخرين';
  return `${n} ${n <= 10 ? 'كروت متأخرة' : 'كارت متأخر'}`;
};
