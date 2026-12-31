import { Injectable } from '@nestjs/common';
import { cairoDate } from '../../common/cairo-time';
import { formatSeriesNo } from '../../common/document-number';
import { notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { AccessService } from '../rbac/access.service';
import type { VisibleScope } from '../rbac/visible-scope';
import { SeriesRepository } from '../finished/series.repository';
import { buildCards, type BoardCard, type BoardRows } from './production-board';
import { nextStep, reachOf, type StageFlow, type StepTotal } from './production-output';
import { ProductionOutputRepository } from './production-output.repository';
import { ProductionHandoverRepository, type HandoverRow } from './production-handover.repository';
import { WarehouseRepository } from '../structure/warehouse.repository';
import { effective, isUndoable, stageLines } from './production-card';
import {
  ProductionMoveRepository,
  type ModelFilter,
  type MoveRow,
} from './production-move.repository';
import { ProductionStageRepository } from './production-stage.repository';
import { StageSupervisorRepository } from './stage-supervisor.repository';

const VIEW = 'production.view' as const;

/** What the board and the production card show. Nothing here changes anything. */
@Injectable()
export class ProductionBoardService {
  constructor(
    private readonly moves: ProductionMoveRepository,
    private readonly outputs: ProductionOutputRepository,
    private readonly handovers: ProductionHandoverRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly stages: ProductionStageRepository,
    private readonly supervisors: StageSupervisorRepository,
    private readonly series: SeriesRepository,
    private readonly access: AccessService,
    private readonly ctx: RequestContext,
  ) {}

  /** Everything the board needs, in one answer. */
  async board(factoryId?: string) {
    const scope = await this.access.visible([VIEW], factoryId);
    return this.withPeople(scope, this.cards({ scope }));
  }

  /** The same for one model, for whoever was checked before. */
  modelBoard(seriesId: string, itemId: string, factoryId: string) {
    const scope = { factoryIds: [factoryId], warehouseIds: [], warehouseFactoryIds: [] };
    return this.withPeople(scope, this.cards({ seriesId, itemId }));
  }

  private async withPeople(scope: VisibleScope, asked: ReturnType<typeof this.cards>) {
    const [stages, supervisors, cards, stores] = await Promise.all([
      this.stages.findAllWithSteps(),
      this.supervisors.findVisible(scope),
      asked,
      this.stores(scope),
    ]);
    return {
      stages: stages.map(({ steps: _steps, ...s }) => s),
      supervisors: supervisors
        .filter((s) => s.user.isActive)
        .map((s) => ({
          stageId: s.stageId,
          factoryId: s.factoryId,
          user: { id: s.user.id, fullNameAr: s.user.fullNameAr, fullNameEn: s.user.fullNameEn },
        })),
      stores,
      cards,
    };
  }

  /** Where suits can be handed to: the finished goods stores that already work. */
  private async stores(scope: VisibleScope) {
    const all = await this.warehouses.findAllWithFactory();
    const seen =
      scope === 'ALL' ? null : new Set([...scope.factoryIds, ...scope.warehouseFactoryIds]);
    return all
      .filter((w) => isStore(w) && (!seen || seen.has(w.factoryId)))
      .map(({ id, factoryId, nameAr, nameEn }) => ({ id, factoryId, nameAr, nameEn }));
  }

  /** The cards of a model after a change: the screen puts them in place of the old ones. */
  modelCards(seriesId: string, itemId: string) {
    return this.cards({ seriesId, itemId });
  }

  /** PS-23, PS-24: every started card of these factories, for whoever asked and was checked before. */
  async running(factoryIds: string[]) {
    if (factoryIds.length === 0) return [];
    const scope = { factoryIds, warehouseIds: [], warehouseFactoryIds: [] };
    const cards = (await this.cards({ scope })).filter((c) => c.started);
    const [stages, series] = await Promise.all([
      this.stages.findAllWithSteps(),
      this.moves.findSeriesNames([...new Set(cards.map((c) => c.seriesId))]),
    ]);
    const stageOf = new Map(stages.map((s) => [s.id, s]));
    const factoryOf = new Map(series.map((s) => [s.id, s.factory]));
    return cards.map((c) => ({
      ...c,
      stage: stageOf.get(c.stageId)!,
      factory: factoryOf.get(c.seriesId)!,
    }));
  }

  private async cards(f: ModelFilter) {
    const [stages, counts, receivers, startedParts, notStarted, flows, totals, pending] =
      await Promise.all([
        this.stages.findAllWithSteps(),
        this.moves.findCounts(f),
        this.moves.findReceivers(f),
        this.moves.findStartedParts(f),
        this.moves.findNotStarted(f),
        this.moves.findFlows(f),
        this.outputs.findStepTotals(f),
        this.handovers.findPending(f),
      ]);
    const shown = [...counts, ...notStarted];
    const [series, models] = await Promise.all([
      this.moves.findSeriesNames([...new Set(shown.map((r) => r.seriesId))]),
      this.moves.findModels([...new Set(shown.map((r) => r.itemId))]),
    ]);
    const seriesOf = new Map(series.map((s) => [s.id, s]));
    const modelOf = new Map(models.map((m) => [m.id, m]));
    const factoryIds = [...new Set(series.map((s) => s.factoryId))];
    const cutters = await this.cutters(stages[0].id, factoryIds);
    const cards = buildCards({
      stages,
      counts,
      waiting: pending.flatMap((h) =>
        h.lines.map((l) => ({
          seriesId: h.seriesId,
          itemId: h.itemId,
          sizeItemId: l.itemId,
          qty: l.qtySent,
        })),
      ),
      receivers,
      startedParts,
      notStarted,
      cutterOf: (id) => cutters.get(seriesOf.get(id)!.factoryId) ?? null,
      stepOf: stepFinder(stages, flows, totals),
      now: new Date(),
    });
    return cards
      .map((c) => {
        const s = seriesOf.get(c.seriesId)!;
        const m = modelOf.get(c.itemId)!;
        return {
          ...c,
          seriesNo: formatSeriesNo(s.factory.seriesPrefix, s.no),
          factoryId: s.factoryId,
          colorHex: m.colorHex ?? m.color?.hex ?? null,
          model: modelName(m),
          handovers: c.waiting
            ? pending
                .filter((h) => h.seriesId === c.seriesId && h.itemId === c.itemId)
                .map(waitingView)
            : [],
        };
      })
      .sort(oldestFirst);
  }

  /** The cutting supervisor of each factory that has exactly one. */
  private async cutters(stageId: string, factoryIds: string[]) {
    if (factoryIds.length === 0) return new Map<string, never>();
    const links = await this.supervisors.findVisible({
      factoryIds,
      warehouseIds: [],
      warehouseFactoryIds: [],
    });
    return new Map(
      factoryIds.flatMap((factoryId) => {
        const mine = links.filter(
          (l) => l.stageId === stageId && l.factoryId === factoryId && l.user.isActive,
        );
        if (mine.length !== 1) return [];
        const { id, fullNameAr, fullNameEn } = mine[0].user;
        return [[factoryId, { id, fullNameAr, fullNameEn }] as const];
      }),
    );
  }

  // ───────────────────────────── the production card ─────────────────────────────

  /** The card of one model of a series: the paper's seven stages, then every move in order. */
  async card(seriesId: string, itemId: string) {
    const [series] = await this.moves.findSeriesNames([seriesId]);
    if (!series) throw notFound('السري غير موجود', 'Series not found');
    await this.access.require(VIEW, { factoryId: series.factoryId });
    const [[model], stages, history, balances, plan, waiting] = await Promise.all([
      this.moves.findModels([itemId]),
      this.stages.findAllWithSteps(),
      this.moves.findMoves(seriesId, itemId),
      this.moves.findBalances(seriesId, itemId),
      this.series.findPlan(seriesId),
      this.handovers.findPending({ seriesId, itemId }),
    ]);
    const sizeIds = new Set(model?.sizeSkus.map((s) => s.id));
    const planned = new Map(
      plan.filter((p) => sizeIds.has(p.itemId)).map((p) => [p.itemId, p.plannedQty]),
    );
    if (!model || (planned.size === 0 && history.length === 0))
      throw notFound('الموديل ده مش في السري', 'This model is not in the series');

    const real = effective(history);
    const starts = real.filter((m) => m.kind === 'START');
    const parts = starts.length ? starts.map((m) => m.part) : model.base.productionParts;
    const cutOf = (skuId: string) =>
      Object.fromEntries(
        parts.map((part) => [
          part,
          real
            .filter((m) => m.part === part && (m.kind === 'START' || m.kind === 'ADJUST'))
            .flatMap((m) => m.lines)
            .filter((l) => l.itemId === skuId)
            .reduce((s, l) => s + l.qty, 0),
        ]),
      );
    const started = starts.length > 0;
    const undo = await this.undoRight(series.factoryId);
    return {
      seriesId,
      itemId,
      seriesNo: formatSeriesNo(series.factory.seriesPrefix, series.no),
      isClosed: series.isClosed,
      factory: {
        id: series.factory.id,
        nameAr: series.factory.nameAr,
        nameEn: series.factory.nameEn,
      },
      customer: series.customer,
      colorHex: model.colorHex ?? model.color?.hex ?? null,
      model: modelName(model),
      started,
      parts,
      sizes: model.sizeSkus
        .map((s) => ({
          itemId: s.id,
          size: s.size!,
          planned: planned.get(s.id) ?? 0,
          cut: started ? cutOf(s.id) : {},
        }))
        .sort((a, b) => a.size.localeCompare(b.size, 'en', { numeric: true })),
      stages: stages.map(({ steps: _steps, ...s }) => s),
      lines: stageLines(stages, parts, history, balances),
      waiting: waiting.map(waitingView),
      moves: history.map((m) => ({
        id: m.id,
        part: m.part,
        kind: m.kind,
        fromStageId: m.fromStageId,
        toStageId: m.toStageId,
        qty: m.lines.reduce((s, l) => s + l.qty, 0),
        lines: m.lines,
        note: m.note,
        supervisor: m.supervisor,
        createdBy: m.createdBy,
        createdAt: m.createdAt,
        undone: !!m.reversedBy,
        reversesMoveId: m.reversesMoveId,
        canUndo: !series.isClosed && isUndoable(m, history) && undo(m),
      })),
    };
  }

  /** PS-11: one's own move on the same Cairo day; any other needs `production.reverse`. */
  async undoRight(factoryId: string): Promise<(m: MoveRow) => boolean> {
    const [anyone, own] = await Promise.all([
      this.access.has('production.reverse', { factoryId }),
      this.access.has('production.move', { factoryId }),
    ]);
    const today = cairoDate(new Date());
    return (m) =>
      anyone || (own && m.createdById === this.ctx.userId && cairoDate(m.createdAt) === today);
  }
}

type Model = Awaited<ReturnType<ProductionMoveRepository['findModels']>>[number];
export const modelName = (m: Model) => ({
  code: m.code,
  base: { nameAr: m.base.nameAr, nameEn: m.base.nameEn },
  variantNameAr: m.variantNameAr,
  variantNameEn: m.variantNameEn,
});

type Store = Awaited<ReturnType<WarehouseRepository['findAllWithFactory']>>[number];
/** A finished goods store that suits can enter today. */
export const isStore = (w: Pick<Store, 'kind' | 'isActive' | 'isDamaged' | 'liveFrom'>) =>
  w.kind === 'FINISHED' &&
  w.isActive &&
  !w.isDamaged &&
  !!w.liveFrom &&
  w.liveFrom.getTime() <= Date.now();

const waitingView = (h: HandoverRow) => ({
  id: h.id,
  qty: h.lines.reduce((s, l) => s + l.qtySent, 0),
  warehouse: h.warehouse,
  createdAt: h.createdAt,
  createdBy: h.createdBy,
});

/** Rule 17 for any card, from everything that was read for the board. */
function stepFinder(
  stages: Awaited<ReturnType<ProductionStageRepository['findAllWithSteps']>>,
  flows: StageFlow[],
  totals: StepTotal[],
): BoardRows['stepOf'] {
  const flowsOf = new Map<string, StageFlow[]>();
  for (const f of flows) {
    const key = `${f.seriesId}|${f.itemId}|${f.part}`;
    flowsOf.set(key, [...(flowsOf.get(key) ?? []), f]);
  }
  const made = new Map(totals.map((t) => [`${t.seriesId}|${t.stepId}|${t.sizeItemId}`, t.qty]));
  return ({ seriesId, itemId, stageId, part }) => {
    const stage = stages.find((s) => s.id === stageId)!;
    const steps = stage.steps.filter((s) => s.part === part && s.isActive);
    if (steps.length === 0) return null;
    return nextStep(
      steps,
      reachOf(flowsOf.get(`${seriesId}|${itemId}|${part}`) ?? [], stage.no),
      (stepId, sizeItemId) => made.get(`${seriesId}|${stepId}|${sizeItemId}`) ?? 0,
    );
  };
}

/** The oldest first; what has not started waits at the end. */
const oldestFirst = (a: BoardCard & { seriesNo: string }, b: BoardCard & { seriesNo: string }) =>
  (a.since?.getTime() ?? Infinity) - (b.since?.getTime() ?? Infinity) ||
  a.seriesNo.localeCompare(b.seriesNo, 'en', { numeric: true }) ||
  a.id.localeCompare(b.id);
