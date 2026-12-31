import { Injectable } from '@nestjs/common';
import { cairoDate } from '../../common/cairo-time';
import { badRequest, conflict } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { addDays, isDayOff, weekOf } from '../production/production-days';
import { WorkerRepository } from '../production/worker.repository';
import { AccessService } from '../rbac/access.service';
import { D, money } from '../stock/stock-view';
import { accountOf, byWorker, priceBook } from './wage-account';
import { WageAccountRepository } from './wage-account.repository';
import { WageAdvanceRepository } from './wage-advance.repository';
import { WagePriceRepository } from './wage-price.repository';
import { WageSettlementRepository } from './wage-settlement.repository';
import { WageSetupService } from './wage-setup.service';
import { byStation, stationsOf } from './wage-stations';
import { asDate, paydayOf } from './wage-weeks';
import type { AdvanceChangeDto, DayDto, SaveAdvancesDto } from './wages.dto';

const KEY = 'wages.advance' as const;
type DayEntry = Awaited<ReturnType<WageAdvanceRepository['findDay']>>[number];

/** المصروف والسلف: what each craftsman of a factory took on one day. It comes off their pay by itself. */
@Injectable()
export class WageAdvancesService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly advances: WageAdvanceRepository,
    private readonly accounts: WageAccountRepository,
    private readonly settlements: WageSettlementRepository,
    private readonly prices: WagePriceRepository,
    private readonly workers: WorkerRepository,
    private readonly setup: WageSetupService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  /** One day. What anyone earned is in the answer only for whoever may see pay. */
  async day(factoryId: string, asked?: string): Promise<DayDto> {
    await this.access.require(KEY, { factoryId });
    const seesPay = await this.access.has('wages.view', { factoryId });
    const start = await this.setup.start();
    const today = cairoDate(new Date());
    // Before the first day of pay there is nothing to open yet: the page then shows that first day.
    const day = asked === undefined ? [today, start].sort()[1] : this.checkDay(asked, start);
    const week = weekOf(day);
    const query = { factoryId, start, to: day, weekFrom: week.from };
    const [people, outputs, taken, covering, prices] = await Promise.all([
      this.accounts.findWorkers(factoryId),
      this.accounts.findOutputs(query),
      this.accounts.findMoney(query),
      this.settlements.findCovering(factoryId, week.from),
      this.prices.findAll(),
    ]);
    const ids = people.map((p) => p.id);
    const [entries, usual] = await Promise.all([
      this.advances.findDay(ids, day),
      this.advances.findUsual(ids, day),
    ]);
    const [made, took, todays] = [byWorker(outputs), byWorker(taken), byWorker(entries)];
    const usualOf = new Map(usual.map((u) => [u.workerId, u.amount]));
    const priceOf = priceBook(prices);
    return {
      day,
      today,
      week,
      days: Array.from({ length: 7 }, (_, i) => addDays(week.from, i)).map((date) => ({
        date,
        isOff: isDayOff(asDate(date)),
        canOpen: date >= start && date <= today,
      })),
      rows: people
        .filter((p) => p.isActive || made.has(p.id) || took.has(p.id))
        .map((p) => {
          const own = made.get(p.id) ?? [];
          const account = accountOf(
            own,
            (took.get(p.id) ?? []).filter((m) => m.takenOn < day),
            priceOf,
            week,
          );
          const entry = (kind: DayEntry['kind']) => {
            const e = todays.get(p.id)?.find((x) => x.kind === kind);
            return e
              ? {
                  amount: money(e.amount),
                  settledOn: e.settledWeekTo && paydayOf({ to: e.settledWeekTo }),
                }
              : null;
          };
          const paid = covering.get(p.id);
          return {
            id: p.id,
            name: p.name,
            isActive: p.isActive,
            stations: stationsOf(own, week, p.onNow),
            pocket: entry('POCKET'),
            advance: entry('ADVANCE'),
            usual: usualOf.has(p.id) ? money(D(usualOf.get(p.id)!)) : null,
            weekTaken: money(account.pocketMoney.plus(account.advances)),
            paidOn: paid ? paydayOf({ to: paid.weekTo }) : null,
            ...(seesPay && {
              pay: {
                piecePay: account.piecePay && money(account.piecePay),
                before: account.before && money(account.before),
                left: account.net && money(account.net),
              },
            }),
          };
        })
        .sort(byStation),
    };
  }

  /** One day of the whole factory in one save: everything or nothing. */
  async save(dto: SaveAdvancesDto) {
    await this.access.require(KEY, { factoryId: dto.factoryId });
    const userId = this.ctx.requireUserId();
    const changes = [...dto.changes].sort((a, b) => (a.workerId < b.workerId ? -1 : 1));
    const workerIds = [...new Set(changes.map((c) => c.workerId))];
    return this.tx.run(
      async () => {
        this.checkDay(dto.day, await this.setup.holdStart());
        // In id order, as a payment does, and nothing is read before the locks: a payday sees either all of it or none.
        for (const id of workerIds) await this.workers.lock(id);
        const names = new Map(
          (await this.accounts.findWorkers(dto.factoryId, workerIds)).map((w) => [w.id, w.name]),
        );
        if (names.size !== workerIds.length)
          throw badRequest(
            'WORKER_NOT_FOUND',
            'الصنايعي مش موجود في المصنع ده',
            undefined,
            'That craftsman is not in this factory',
          );
        const entries = await this.advances.findDay(workerIds, dto.day);
        const now = (c: AdvanceChangeDto) =>
          entries.find((e) => e.workerId === c.workerId && e.kind === c.kind);
        const todo = changes.filter((c) => !isDone(c, now(c)));
        this.refuse(todo, now, names);
        if ((await this.advances.findUsedIds(todo.map((c) => c.id))).length)
          throw conflict(
            'REQUEST_REUSED',
            'الحفظ ده اتبعت قبل كده بأرقام تانية. افتح الصفحة تاني',
            undefined,
            'This save was already sent with other amounts. Reload the page',
          );
        for (const c of todo) {
          const old = now(c);
          const removed = D(c.amount).isZero();
          if (old)
            await this.advances.cancel(
              old.id,
              userId,
              removed ? 'اتشال من صفحة المصروف' : `اتغيّر إلى ${money(D(c.amount))}`,
            );
          if (!removed)
            await this.advances.create({
              id: c.id,
              workerId: c.workerId,
              kind: c.kind,
              amount: c.amount,
              takenOn: dto.day,
              createdById: userId,
            });
          await this.audit.record({
            action: KEY,
            entityType: 'WageAdvance',
            entityId: removed ? old!.id : c.id,
            factoryId: dto.factoryId,
            before: old && this.logged(c, dto.day, names, old.amount),
            after: removed ? null : this.logged(c, dto.day, names, c.amount),
          });
        }
        return { saved: todo.length };
      },
      { timeout: 30_000 },
    );
  }

  private logged(
    c: AdvanceChangeDto,
    day: string,
    names: Map<string, string>,
    amount: Parameters<typeof D>[0],
  ) {
    return { worker: names.get(c.workerId), kind: c.kind, day, amount: money(D(amount)) };
  }

  private refuse(
    changes: AdvanceChangeDto[],
    now: (c: AdvanceChangeDto) => DayEntry | undefined,
    names: Map<string, string>,
  ) {
    const people = (rows: AdvanceChangeDto[]) => [
      ...new Set(rows.map((c) => names.get(c.workerId)!)),
    ];
    // WG-07: someone else wrote in the box after this screen loaded it.
    const moved = people(changes.filter((c) => !D(now(c)?.amount ?? 0).eq(c.loaded)));
    if (moved.length)
      throw conflict(
        'ADVANCE_CHANGED',
        `فيه حد غيّر مبلغ ${moved.join('، ')} من شوية. راجع الأرقام واحفظ تاني`,
        { workers: moved },
        `Someone changed the amount of ${moved.join(', ')} a moment ago. Check the numbers and save again`,
      );
    const settled = people(changes.filter((c) => now(c)?.settledWeekTo));
    if (settled.length)
      throw conflict(
        'ADVANCE_SETTLED',
        `المبلغ ده اتخصم خلاص في قبض ${settled.join('، ')}`,
        { workers: settled },
        `That amount was already taken off the pay of ${settled.join(', ')}`,
      );
  }

  private checkDay(day: string, start: string): string {
    if (day < start)
      throw badRequest(
        'BEFORE_WAGES',
        'اليوم ده قبل بداية الأجور',
        undefined,
        'That day is before pay starts',
      );
    if (day > cairoDate(new Date()))
      throw badRequest('FUTURE_DATE', 'اليوم ده لسه مجاش', undefined, 'That day is not here yet');
    return day;
  }
}

/** Already as asked: the same save arrived twice, or there is nothing to take away. */
const isDone = (c: AdvanceChangeDto, now?: DayEntry) =>
  D(c.amount).isZero()
    ? !now
    : !!now && D(now.amount).eq(c.amount) && (now.id === c.id || D(c.loaded).eq(c.amount));
