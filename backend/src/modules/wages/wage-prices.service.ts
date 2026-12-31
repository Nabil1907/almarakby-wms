import { Injectable } from '@nestjs/common';
import { badRequest } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { weekOf } from '../production/production-days';
import { ProductionStageRepository } from '../production/production-stage.repository';
import { AccessService } from '../rbac/access.service';
import { D, money } from '../stock/stock-view';
import { ownPriceBook, priceBook, stepPriceBook, type PriceRow } from './wage-account';
import { byStation } from './wage-stations';
import { WagePriceRepository, type TouchedWeeks } from './wage-price.repository';
import { WageSetupService } from './wage-setup.service';
import { priceWeeks } from './wage-weeks';
import type { PriceListDto, SavePricesDto, SaveWorkerPricesDto, StepWorkersDto } from './wages.dto';

const PRICES = 'wages.prices' as const;

/**
 * أسعار القطعة: one price a step for every model and both factories (assumption A2), from a week on. A craftsman may
 * have a price of their own on a step in place of it.
 */
@Injectable()
export class WagePricesService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly prices: WagePriceRepository,
    private readonly stages: ProductionStageRepository,
    private readonly setup: WageSetupService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  async list(asked?: string): Promise<PriceListDto> {
    const scope = await this.access.visible(['wages.view']);
    await this.setup.start();
    const weeks = priceWeeks();
    const fromWeek = this.checkWeek(asked ?? weeks[0]);
    const [rows, stages, made] = await Promise.all([
      this.prices.findAll(),
      this.stages.findAllWithSteps(),
      this.prices.findMade(
        scope === 'ALL' ? 'ALL' : scope.factoryIds,
        fromWeek,
        weekOf(fromWeek).to,
      ),
    ]);
    const [priceOf, own] = [stepPriceBook(rows.steps), ownPriceBook(rows.workers)];
    const seen =
      scope === 'ALL'
        ? null
        : new Set((await this.prices.findPeople(scope.factoryIds)).map((p) => p.id));
    return {
      fromWeek,
      weeks,
      steps: stages.flatMap((stage) =>
        stage.steps
          .filter((s) => s.isActive || made.some((m) => m.stepId === s.id))
          .map((s) => {
            const price = priceOf(s.id, fromWeek);
            const later = rows.steps.find((r) => r.stepId === s.id && r.fromWeek > fromWeek);
            const work = made.filter((m) => m.stepId === s.id);
            const special = work.flatMap((m) => {
              const mine = own(m, fromWeek);
              return mine ? [{ qty: m.qty, pay: mine.mul(m.qty) }] : [];
            });
            const people = new Set(
              rows.workers
                .filter((r) => r.stepId === s.id && (!seen || seen.has(r.workerId)))
                .filter((r) => own(r, fromWeek))
                .map((r) => r.workerId),
            );
            return {
              id: s.id,
              stageNo: stage.no,
              part: s.part,
              nameAr: s.nameAr,
              nameEn: s.nameEn,
              price: price && money(price),
              made: work.reduce((sum, m) => sum + m.qty, 0),
              own: {
                people: people.size,
                made: special.reduce((sum, m) => sum + m.qty, 0),
                pay: money(special.reduce((sum, m) => sum.plus(m.pay), D(0))),
              },
              later:
                later && price && !D(later.price).eq(price)
                  ? { fromWeek: later.fromWeek, price: money(D(later.price)) }
                  : null,
            };
          }),
      ),
    };
  }

  /** WG-02: how many were already paid for work this price would touch. They keep the price they were paid at. */
  async check(dto: SavePricesDto) {
    await this.access.requireAllScope(PRICES);
    const { steps: rows } = await this.prices.findAll();
    this.checkWeek(dto.fromWeek);
    return { alreadyPaid: await this.prices.countPaid(touched(dto, rows)) };
  }

  async save(dto: SavePricesDto) {
    await this.access.requireAllScope(PRICES);
    this.checkWeek(dto.fromWeek);
    if (dto.prices.some((p) => D(p.price).lte(0)))
      throw badRequest(
        'BAD_PRICE',
        'السعر لازم يكون أكبر من صفر',
        undefined,
        'A price must be above zero',
      );
    const userId = this.ctx.requireUserId();
    return this.tx.run(async () => {
      await this.setup.holdStart();
      const names = new Map(
        (await this.stages.findAllWithSteps()).flatMap((s) => s.steps.map((p) => [p.id, p.nameAr])),
      );
      if (dto.prices.some((p) => !names.has(p.stepId)))
        throw badRequest('STEP_NOT_FOUND', 'الخطوة غير موجودة أو موقوفة');
      const { steps: rows } = await this.prices.findAll();
      const old = (stepId: string) =>
        rows.find((r) => r.stepId === stepId && r.fromWeek === dto.fromWeek) ?? null;
      for (const p of dto.prices) {
        await this.prices.save(p.stepId, dto.fromWeek, p.price, userId);
        const step = { step: names.get(p.stepId), fromWeek: dto.fromWeek };
        const was = old(p.stepId);
        await this.audit.record({
          action: PRICES,
          entityType: 'WagePrice',
          entityId: p.stepId,
          before: was && { ...step, price: money(D(was.price)) },
          after: { ...step, price: money(D(p.price)) },
        });
      }
      return { saved: dto.prices.length };
    });
  }

  /** Everyone who may get a price of their own on a step: those who work on it first. */
  async workers(stepId: string, asked?: string): Promise<StepWorkersDto> {
    const scope = await this.access.visible(['wages.view']);
    await this.setup.start();
    const fromWeek = this.checkWeek(asked ?? priceWeeks()[0]);
    await this.nameOf(stepId);
    const factoryIds = scope === 'ALL' ? 'ALL' : scope.factoryIds;
    const [rows, people, made] = await Promise.all([
      this.prices.findAll(),
      this.prices.findPeople(factoryIds),
      this.prices.findMade(factoryIds, fromWeek, weekOf(fromWeek).to),
    ]);
    const own = ownPriceBook(rows.workers);
    const price = stepPriceBook(rows.steps)(stepId, fromWeek);
    return {
      fromWeek,
      price: price && money(price),
      workers: people
        .map((p) => {
          const work = { workerId: p.id, stepId };
          const mine = own(work, fromWeek);
          const places = p.assignments.map((a) => a.workstation);
          const later = rows.workers.find(
            (r) => r.workerId === p.id && r.stepId === stepId && r.fromWeek > fromWeek,
          );
          const qty = made.find((m) => m.workerId === p.id && m.stepId === stepId)?.qty ?? 0;
          return {
            id: p.id,
            name: p.name,
            isActive: p.isActive,
            factory: p.factory,
            stations: places.map(({ kind, code }) => ({ kind, code })),
            isOnStep: qty !== 0 || places.some((s) => s.stepId === stepId),
            made: qty,
            price: mine && money(mine),
            later: later
              ? {
                  fromWeek: later.fromWeek,
                  price: later.price === null ? null : money(D(later.price)),
                }
              : null,
          };
        })
        .filter((p) => p.isActive || p.made !== 0 || p.price)
        .sort((a, b) => Number(b.isOnStep) - Number(a.isOnStep) || byStation(a, b)),
    };
  }

  /** As `check`, for the prices of single craftsmen. */
  async checkWorkers(stepId: string, dto: SaveWorkerPricesDto) {
    await this.access.requireAllScope(PRICES);
    this.checkWeek(dto.fromWeek);
    const rows = await this.prices.findAll();
    const paid = await this.prices.findPaid(
      stepId,
      dto.prices.map((p) => p.workerId),
      dto.fromWeek,
    );
    const changed = new Set(dto.prices.map((p) => p.workerId));
    const priceOf = priceBook({
      steps: rows.steps,
      workers: [
        ...rows.workers.filter(
          (r) => !(r.stepId === stepId && r.fromWeek === dto.fromWeek && changed.has(r.workerId)),
        ),
        ...dto.prices.map((p) => ({ ...p, stepId, fromWeek: dto.fromWeek })),
      ],
    });
    const before = priceBook(rows);
    const touched = paid.filter((o) => {
      const week = weekOf(o.day).from;
      const now = priceOf(o, week);
      // Only what this save changes: an older difference was already known.
      return now && !now.eq(o.price) && !before(o, week)?.eq(now);
    });
    return { alreadyPaid: new Set(touched.map((o) => o.workerId)).size };
  }

  async saveWorkers(stepId: string, dto: SaveWorkerPricesDto) {
    await this.access.requireAllScope(PRICES);
    this.checkWeek(dto.fromWeek);
    if (dto.prices.some((p) => p.price !== null && D(p.price).lte(0)))
      throw badRequest(
        'BAD_PRICE',
        'السعر لازم يكون أكبر من صفر',
        undefined,
        'A price must be above zero',
      );
    const userId = this.ctx.requireUserId();
    return this.tx.run(async () => {
      await this.setup.holdStart();
      const step = await this.nameOf(stepId);
      const names = new Map((await this.prices.findPeople('ALL')).map((p) => [p.id, p.name]));
      if (dto.prices.some((p) => !names.has(p.workerId)))
        throw badRequest('WORKER_NOT_FOUND', 'الصنايعي غير موجود');
      const own = ownPriceBook((await this.prices.findAll()).workers);
      for (const { workerId, price } of dto.prices) {
        await this.prices.saveOwn({ workerId, stepId, fromWeek: dto.fromWeek, price }, userId);
        const was = own({ workerId, stepId }, dto.fromWeek);
        const line = { step, worker: names.get(workerId), fromWeek: dto.fromWeek };
        await this.audit.record({
          action: PRICES,
          entityType: 'WageWorkerPrice',
          entityId: workerId,
          before: was && { ...line, price: money(was) },
          after: { ...line, price: price === null ? null : money(D(price)) },
        });
      }
      return { saved: dto.prices.length };
    });
  }

  private async nameOf(stepId: string): Promise<string> {
    const steps = (await this.stages.findAllWithSteps()).flatMap((s) => s.steps);
    const found = steps.find((s) => s.id === stepId);
    if (!found) throw badRequest('STEP_NOT_FOUND', 'الخطوة غير موجودة أو موقوفة');
    return found.nameAr;
  }

  private checkWeek(week: string): string {
    if (!priceWeeks().includes(week))
      throw badRequest(
        'PRICE_WEEK',
        'السعر بيمشي من الأسبوع اللي بيتقبض أو الحالي أو الجاي بس',
        undefined,
        'A price can start from the week being paid, the running week or the next one only',
      );
    return week;
  }
}

/** The weeks each new price will be the price of: up to the next price, and back to the start when it is the first. */
function touched({ fromWeek, prices }: SavePricesDto, rows: PriceRow[]): TouchedWeeks[] {
  return prices.map(({ stepId, price }) => {
    const own = rows.filter((r) => r.stepId === stepId);
    return {
      stepId,
      price,
      from: own.some((r) => r.fromWeek < fromWeek) ? fromWeek : null,
      to: own.find((r) => r.fromWeek > fromWeek)?.fromWeek ?? null,
    };
  });
}
