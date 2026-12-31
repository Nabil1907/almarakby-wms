import { Injectable } from '@nestjs/common';
import { badRequest } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { weekOf } from '../production/production-days';
import { ProductionStageRepository } from '../production/production-stage.repository';
import { AccessService } from '../rbac/access.service';
import { D, money } from '../stock/stock-view';
import { priceBook, type PriceRow } from './wage-account';
import { WagePriceRepository, type TouchedWeeks } from './wage-price.repository';
import { WageSetupService } from './wage-setup.service';
import { priceWeeks } from './wage-weeks';
import type { PriceListDto, SavePricesDto } from './wages.dto';

const PRICES = 'wages.prices' as const;

/** أسعار القطعة: one price a step for every model and both factories (assumption A2), from a week on. */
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
    const priceOf = priceBook(rows);
    const madeOf = new Map(made.map((m) => [m.stepId, m.qty]));
    return {
      fromWeek,
      weeks,
      steps: stages.flatMap((stage) =>
        stage.steps
          .filter((s) => s.isActive || madeOf.has(s.id))
          .map((s) => {
            const price = priceOf(s.id, fromWeek);
            const later = rows.find((r) => r.stepId === s.id && r.fromWeek > fromWeek);
            const qty = madeOf.get(s.id) ?? 0;
            return {
              id: s.id,
              stageNo: stage.no,
              part: s.part,
              nameAr: s.nameAr,
              nameEn: s.nameEn,
              price: price && money(price),
              made: qty,
              pay: price && money(price.mul(qty)),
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
    const rows = await this.prices.findAll();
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
      const rows = await this.prices.findAll();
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
