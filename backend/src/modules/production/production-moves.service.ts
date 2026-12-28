import { Injectable } from '@nestjs/common';
import type { ProductionPart } from '@prisma/client';
import { formatSeriesNo } from '../../common/document-number';
import { badRequest, conflict, notFound } from '../../common/errors';
import type { PermissionKey } from '../../common/permissions';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { NotificationService } from '../notifications/notification.service';
import { AccessService } from '../rbac/access.service';
import { CUTTING_NO, PARTS, type BoardCard } from './production-board';
import { ProductionBoardService } from './production-board.service';
import { isUndoable } from './production-card';
import { ProductionMoveRepository, type MoveRow, type NewMove } from './production-move.repository';
import type { CutCountDto, HandOverDto, StartDto, UndoDto, WasteDto } from './production-moves.dto';
import { ProductionPeople } from './production-people.service';
import { ProductionStageRepository } from './production-stage.repository';
import { StageSupervisorRepository } from './stage-supervisor.repository';

const MOVE = 'production.move' as const;

const PART_NAME: Record<ProductionPart, { ar: string; en: string }> = {
  JACKET: { ar: 'جاكت', en: 'jackets' },
  TROUSERS: { ar: 'بنطلون', en: 'trousers' },
};

type Series = NonNullable<Awaited<ReturnType<ProductionMoveRepository['lockSeries']>>>;
type Stage = Awaited<ReturnType<ProductionStageRepository['findAllWithSteps']>>[number];
type Line = { itemId: string; qty: number };

const sum = (lines: { qty: number }[]) => lines.reduce((s, l) => s + l.qty, 0);
/** What a notification of production opens: the card of this model in this series. */
export const cardRef = (seriesId: string, itemId: string) => `${seriesId}_${itemId}`;

/**
 * Every change of where the pieces are. Each one holds its series until it is saved, so two people moving the same
 * pieces take turns: the second finds what is really left and is told that the count changed.
 */
@Injectable()
export class ProductionMovesService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly moves: ProductionMoveRepository,
    private readonly stages: ProductionStageRepository,
    private readonly supervisors: StageSupervisorRepository,
    private readonly board: ProductionBoardService,
    private readonly people: ProductionPeople,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
    private readonly ctx: RequestContext,
  ) {}

  /** PS-04: every part of the model goes into cutting with the planned counts. */
  start(dto: StartDto) {
    return this.change(dto, async (series, userId) => {
      const plan = await this.moves.findNotStarted(dto);
      if (plan.length === 0) {
        const started = await this.moves.findStartedItemIds(series.id);
        throw started.has(dto.itemId)
          ? conflict('ALREADY_STARTED', 'الموديل ده بدأ قص قبل كده')
          : badRequest(
              'NOT_TO_START',
              'الموديل ده مش في خطة السري، أو اتستلم منه منتج تام قبل كده',
            );
      }
      const cutting = (await this.stages.findAllWithSteps()).find((s) => s.no === CUTTING_NO)!;
      const supervisorId = await this.cutter(cutting.id, series.factoryId, userId);
      const parts = PARTS.filter((p) => plan[0].parts.includes(p));
      for (const part of parts)
        await this.post(series, {
          ...this.header(dto, part, userId),
          kind: 'START',
          fromStageId: null,
          toStageId: cutting.id,
          supervisorId,
          lines: plan.map((p) => ({ itemId: p.sizeItemId, qty: p.qty })),
        });
    });
  }

  /** PS-07, PS-08, PS-09: to the next stage, back to an earlier one, or past the stages it does not need. */
  handOver(dto: HandOverDto) {
    return this.change(dto, async (series, userId) => {
      const stages = await this.stages.findAllWithSteps();
      const [from, to] = [dto.fromStageId, dto.toStageId].map((id) => this.stageIn(stages, id));
      if (from.id === to.id) throw badRequest('SAME_STAGE', 'الشغل موجود في المرحلة دي بالفعل');
      const back = to.no < from.no;
      if (!dto.note && (back || to.no > from.no + 1))
        throw badRequest(
          'NOTE_REQUIRED',
          back ? 'اكتب سبب الرجوع في الملاحظات' : 'اكتب سبب تخطّي المرحلة في الملاحظات',
          undefined,
          back ? 'Say in the note why it goes back' : 'Say in the note why the stage is skipped',
        );
      await this.assertReceiver(to, series.factoryId, dto.supervisorId);
      await this.assertSizes(dto.itemId, dto.lines);
      await this.post(series, {
        ...this.header(dto, dto.part, userId),
        kind: back ? 'BACK' : 'FORWARD',
        fromStageId: from.id,
        toStageId: to.id,
        supervisorId: dto.supervisorId,
        note: dto.note ?? null,
        lines: dto.lines,
      });
      if (dto.supervisorId !== userId) {
        const no = this.no(series);
        const n = sum(dto.lines);
        const part = PART_NAME[dto.part];
        await this.notifications.notify([dto.supervisorId], {
          type: back ? 'production.returned' : 'production.handed_over',
          documentId: cardRef(series.id, dto.itemId),
          titleAr: back
            ? `رجع لك ${n} ${part.ar} من السري ${no} في ${to.nameAr}`
            : `استلمت ${n} ${part.ar} من السري ${no} في ${to.nameAr}`,
          titleEn: back
            ? `${n} ${part.en} of series ${no} came back to you in ${to.nameEn}`
            : `You received ${n} ${part.en} of series ${no} in ${to.nameEn}`,
        });
      }
    });
  }

  /** PS-04: what was really cut, which may be above the plan. Only while some of it is still in cutting. */
  setCutCount(dto: CutCountDto) {
    return this.change(dto, async (series, userId) => {
      const cutting = (await this.stages.findAllWithSteps()).find((s) => s.no === CUTTING_NO)!;
      const here = (await this.moves.findBalances(series.id, dto.itemId)).filter(
        (b) => b.part === dto.part && b.stageId === cutting.id,
      );
      if (here.length === 0)
        throw conflict('NOT_IN_CUTTING', 'العدد الفعلي بيتعدّل والقطع لسه في القص بس');
      await this.assertSizes(dto.itemId, dto.lines);
      const cut = new Map(
        (await this.moves.findCutAndWaste(series.id))
          .filter((r) => r.part === dto.part)
          .map((r) => [r.item_id, r.cut]),
      );
      const lines = dto.lines
        .map((l) => ({ itemId: l.itemId, qty: l.qty - (cut.get(l.itemId) ?? 0) }))
        .filter((l) => l.qty !== 0);
      if (lines.length === 0) return;
      const left = new Map(here.map((b) => [b.itemId, b.qty]));
      for (const l of lines) left.set(l.itemId, (left.get(l.itemId) ?? 0) + l.qty);
      if ([...left.values()].every((qty) => qty <= 0))
        throw badRequest(
          'NOTHING_LEFT_IN_CUTTING',
          'كده مش هيفضل ولا قطعة في القص. لو القص مابدأش، تراجع عن البداية',
        );
      await this.post(series, {
        ...this.header(dto, dto.part, userId),
        kind: 'ADJUST',
        fromStageId: null,
        toStageId: cutting.id,
        note: dto.note ?? null,
        lines,
      });
    });
  }

  /** PS-10: ruined pieces leave the stage, and the owner is told. */
  waste(dto: WasteDto) {
    return this.change(dto, async (series, userId) => {
      const stage = this.stageIn(await this.stages.findAllWithSteps(), dto.stageId);
      await this.assertSizes(dto.itemId, dto.lines);
      await this.post(series, {
        ...this.header(dto, dto.part, userId),
        kind: 'WASTE',
        fromStageId: stage.id,
        toStageId: null,
        note: dto.note,
        lines: dto.lines,
      });
      const no = this.no(series);
      const n = sum(dto.lines);
      const owners = await this.people.holders('production.correct', series.factoryId);
      await this.notifications.notify(
        owners.map((u) => u.id).filter((id) => id !== userId),
        {
          type: 'production.waste',
          documentId: cardRef(series.id, dto.itemId),
          titleAr: `تلف ${n} ${PART_NAME[dto.part].ar} من السري ${no} في ${stage.nameAr}: ${dto.note}`,
          titleEn: `${n} ${PART_NAME[dto.part].en} of series ${no} were ruined in ${stage.nameEn}: ${dto.note}`,
        },
      );
    });
  }

  /** PS-11: takes back the last move of these pieces. The move stays in the history beside its reversal. */
  async undo(id: string, dto: UndoDto) {
    const found = await this.moves.findById(id);
    if (!found) throw notFound('الحركة غير موجودة', 'Move not found');
    return this.tx.run(async () => {
      const series = await this.lock(found.seriesId, ['production.move', 'production.reverse']);
      const history = await this.moves.findMoves(found.seriesId, found.itemId);
      const move = history.find((m) => m.id === id)!;
      if (move.reversedBy) throw conflict('ALREADY_UNDONE', 'الحركة دي اتلغت قبل كده');
      if (move.kind === 'REVERSAL')
        throw badRequest('CANNOT_UNDO_UNDO', 'ده إلغاء لحركة. لو محتاجها تاني، سجّلها من جديد');
      if (move.kind === 'TO_STORE')
        throw badRequest(
          'UNDO_FROM_RECEIPT',
          'القطع دي دخلت المخزن. الإلغاء بيتعمل من إذن استلام المنتج التام',
        );
      // Both parts started with one press, so they are taken back together.
      const group =
        move.kind === 'START' ? history.filter((m) => m.kind === 'START' && !m.reversedBy) : [move];
      if (group.some((m) => !isUndoable(m, history)))
        throw conflict('MOVED_ON', 'القطع اتحركت بعد كده. تراجع عن آخر حركة الأول');
      const may = await this.board.undoRight(series.factoryId);
      if (!may(move))
        await this.access.require('production.reverse', { factoryId: series.factoryId });
      for (const m of group) await this.post(series, this.reversalOf(m, dto.reason));
      return this.answer(found.seriesId, found.itemId);
    });
  }

  // ───────────────────────────── helpers ─────────────────────────────

  /** One press: holds the series, does the work once however often the same press arrives, and shows the result. */
  private change(
    dto: { seriesId: string; itemId: string; clientRequestId: string },
    work: (series: Series, userId: string) => Promise<void>,
  ) {
    const userId = this.ctx.requireUserId();
    return this.tx.run(async () => {
      const series = await this.lock(dto.seriesId, [MOVE]);
      const before = await this.moves.findByRequestId(dto.clientRequestId);
      if (before.length === 0) {
        this.assertOpen(series);
        await work(series, userId);
      } else if (
        before.some(
          (m) => m.createdById !== userId || m.seriesId !== dto.seriesId || m.itemId !== dto.itemId,
        )
      )
        throw conflict('REQUEST_REUSED', 'حصلت مشكلة في الإرسال. حدّث الصفحة وجرّب تاني');
      return this.answer(dto.seriesId, dto.itemId);
    });
  }

  private async answer(
    seriesId: string,
    itemId: string,
  ): Promise<{ seriesId: string; itemId: string; cards: BoardCard[] }> {
    return { seriesId, itemId, cards: await this.board.modelCards(seriesId, itemId) };
  }

  private async lock(seriesId: string, keys: PermissionKey[]): Promise<Series> {
    const series = await this.moves.lockSeries(seriesId);
    if (!series) throw notFound('السري غير موجود', 'Series not found');
    await this.access.requireAny(keys, { factoryId: series.factoryId });
    return series;
  }

  private assertOpen(series: Series) {
    if (series.isClosed) throw badRequest('SERIES_CLOSED', 'السري مقفول');
  }

  private header(dto: StartDto, part: ProductionPart, userId: string) {
    const { seriesId, itemId, clientRequestId } = dto;
    return { seriesId, itemId, clientRequestId, part, createdById: userId };
  }

  private reversalOf(m: MoveRow, reason: string): NewMove {
    return {
      seriesId: m.seriesId,
      itemId: m.itemId,
      part: m.part,
      kind: 'REVERSAL',
      fromStageId: m.toStageId,
      toStageId: m.fromStageId,
      reversesMoveId: m.id,
      note: reason,
      createdById: this.ctx.requireUserId(),
      lines: m.lines,
    };
  }

  private async post(series: Series, move: NewMove): Promise<void> {
    this.assertOpen(series);
    const saved = await this.moves.append(move);
    if ('shortOf' in saved) {
      const [model] = await this.moves.findModels([move.itemId]);
      const size = model?.sizeSkus.find((s) => s.id === saved.shortOf)?.size ?? '';
      throw conflict(
        'QUANTITY_CHANGED',
        `العدد اتغيّر في مقاس ${size}. راجع الموجود دلوقتي وجرّب تاني`,
        { itemId: saved.shortOf, size },
        `The count of size ${size} has changed. Check what is there now and try again`,
      );
    }
    const { lines, clientRequestId: _request, createdById: _by, ...what } = move;
    await this.audit.record({
      action: move.kind === 'REVERSAL' ? 'production.reverse' : MOVE,
      entityType: 'ProductionMove',
      entityId: saved.id,
      factoryId: series.factoryId,
      before: null,
      after: { ...what, seriesNo: this.no(series), pieces: sum(lines), lines },
      reason: move.note ?? null,
    });
  }

  private no = (s: Series) => formatSeriesNo(s.factory.seriesPrefix, s.no);

  private stageIn(stages: Stage[], id: string): Stage {
    const stage = stages.find((s) => s.id === id);
    if (!stage) throw notFound('المرحلة غير موجودة', 'Stage not found');
    return stage;
  }

  /** Who answers for cutting: whoever pressed when it is their stage, else the only one linked to it. */
  private async cutter(stageId: string, factoryId: string, userId: string) {
    const linked = await this.supervisors.findReceivers(stageId, factoryId);
    if (linked.includes(userId)) return userId;
    return linked.length === 1 ? linked[0] : null;
  }

  private async assertReceiver(stage: Stage, factoryId: string, userId: string) {
    if (!(await this.supervisors.findReceivers(stage.id, factoryId)).includes(userId))
      throw badRequest(
        'NOT_STAGE_SUPERVISOR',
        `المستلم مش من مشرفين ${stage.nameAr}`,
        undefined,
        `The receiver is not a supervisor of ${stage.nameEn}`,
      );
  }

  private async assertSizes(itemId: string, lines: Line[]) {
    const [model] = await this.moves.findModels([itemId]);
    const known = new Set(model?.sizeSkus.map((s) => s.id));
    if (lines.some((l) => !known.has(l.itemId)))
      throw badRequest('SIZE_NOT_IN_MODEL', 'فيه مقاس مش تبع الموديل ده');
  }
}
