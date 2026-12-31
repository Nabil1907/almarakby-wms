import { Injectable } from '@nestjs/common';
import { cairoDate } from '../../common/cairo-time';
import { badRequest, conflict } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { addDays, weekNow, weekOf, type Week } from '../production/production-days';
import { AccessService } from '../rbac/access.service';
import { SettingRepository } from '../settings/setting.repository';
import { WageSettlementRepository } from './wage-settlement.repository';
import { payWeek } from './wage-weeks';

const START = 'wages.startWeek';
const PRICES = 'wages.prices' as const;

/** WG-04: the week pay starts from. What was made or taken before it is never part of pay. */
@Injectable()
export class WageSetupService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly settings: SettingRepository,
    private readonly settlements: WageSettlementRepository,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  async view() {
    await this.access.requireAny(['wages.view', 'wages.advance', PRICES]);
    const [startWeek, used] = await Promise.all([this.find(), this.settlements.anyLive()]);
    return {
      startWeek,
      canChange: !used,
      today: cairoDate(new Date()),
      weeks: { paying: payWeek().from, running: weekNow().from },
    };
  }

  async setStart(startWeek: string) {
    await this.access.requireAllScope(PRICES);
    if (weekOf(startWeek).from !== startWeek)
      throw badRequest(
        'NOT_A_SATURDAY',
        'الأسبوع لازم يبدأ يوم سبت',
        undefined,
        'A week starts on a Saturday',
      );
    if (startWeek > addDays(weekNow().from, 7))
      throw badRequest(
        'WEEK_TOO_FAR',
        'اختار أسبوع لحد الأسبوع الجاي',
        undefined,
        'Choose a week up to the next one',
      );
    return this.tx.run(async () => {
      const before = await this.settings.lockByKey(START, 'UPDATE');
      if (await this.settlements.anyLive())
        throw conflict(
          'WAGES_STARTED',
          'فيه قبض اتصرف خلاص، فبداية الأجور مش بتتغيّر',
          undefined,
          'Someone has already been paid, so the start week cannot change',
        );
      await this.settings.save(START, startWeek, this.ctx.userId);
      await this.audit.record({
        action: PRICES,
        entityType: 'Setting',
        entityId: START,
        before: { startWeek: before?.value ?? null },
        after: { startWeek },
      });
      return { startWeek };
    });
  }

  private async find(): Promise<string | null> {
    return textOf(await this.settings.findByKey(START));
  }

  /** The start week, or a refusal while nobody chose it. */
  async start(): Promise<string> {
    return started(await this.find());
  }

  /** The same inside a write: it cannot change until the transaction ends. */
  async holdStart(): Promise<string> {
    return started(textOf(await this.settings.lockByKey(START, 'SHARE')));
  }

  /** The week a page shows: the one asked for, or the last that ended. Never before the start or after this one. */
  weekFrom(date: string | undefined, start: string): Week {
    const latest = [weekNow().from, start].sort()[1];
    const week = weekOf(date ?? [payWeek().from, start].sort()[1]);
    if (week.from < start)
      throw badRequest(
        'BEFORE_WAGES',
        'الأسبوع ده قبل بداية الأجور',
        undefined,
        'That week is before pay starts',
      );
    if (week.from > latest)
      throw badRequest(
        'WEEK_NOT_STARTED',
        'الأسبوع ده لسه مابدأش',
        undefined,
        'That week has not started yet',
      );
    return week;
  }
}

const textOf = (row: { value: unknown } | null) =>
  typeof row?.value === 'string' ? row.value : null;

function started(week: string | null): string {
  if (!week)
    throw conflict(
      'WAGES_NOT_STARTED',
      'لسه محدش اختار الأجور تبدأ من أنهي أسبوع',
      undefined,
      'Nobody has chosen the week pay starts from yet',
    );
  return week;
}
