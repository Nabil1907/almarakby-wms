import { Injectable } from '@nestjs/common';
import { formatSeriesNo } from '../../common/document-number';
import { badRequest, conflict, notFound } from '../../common/errors';
import type { PermissionKey } from '../../common/permissions';
import { RequestContext } from '../../common/request-context';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../rbac/access.service';
import { DRESSING_NO } from './production-board';
import { ProductionHandoverRepository } from './production-handover.repository';
import { ProductionMoveRepository, type MoveRow, type NewMove } from './production-move.repository';
import { ProductionStageRepository } from './production-stage.repository';

export type LockedSeries = NonNullable<Awaited<ReturnType<ProductionMoveRepository['lockSeries']>>>;

export const seriesNoOf = (s: { no: number; factory: { seriesPrefix: string } }) =>
  formatSeriesNo(s.factory.seriesPrefix, s.no);

/** The one way a move is written: on a series that is held and open, never below zero, and in the audit log. */
@Injectable()
export class ProductionLedger {
  constructor(
    private readonly moves: ProductionMoveRepository,
    private readonly handovers: ProductionHandoverRepository,
    private readonly stages: ProductionStageRepository,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  /** Holds the series until the transaction ends, for whoever has one of the keys in its factory. */
  async lock(seriesId: string, keys: PermissionKey[]): Promise<LockedSeries> {
    const series = await this.hold(seriesId);
    await this.access.requireAny(keys, { factoryId: series.factoryId });
    return series;
  }

  /** The same, when the caller already checked the permission. */
  async hold(seriesId: string): Promise<LockedSeries> {
    const series = await this.moves.lockSeries(seriesId);
    if (!series) throw notFound('السري غير موجود', 'Series not found');
    return series;
  }

  assertOpen(series: LockedSeries) {
    if (series.isClosed) throw badRequest('SERIES_CLOSED', 'السري مقفول');
  }

  async dressing() {
    return (await this.stages.findAllWithSteps()).find((s) => s.no === DRESSING_NO)!;
  }

  async post(series: LockedSeries, move: NewMove): Promise<void> {
    this.assertOpen(series);
    // What leaves for the store was already taken out of what waits for it.
    if (move.kind !== 'TO_STORE') await this.assertNotWaiting(move);
    const saved = await this.moves.append(move);
    if ('shortOf' in saved) {
      const size = await this.sizeOf(move.itemId, saved.shortOf);
      throw conflict(
        'QUANTITY_CHANGED',
        `العدد اتغيّر في مقاس ${size}. راجع الموجود دلوقتي وجرّب تاني`,
        { itemId: saved.shortOf, size },
        `The count of size ${size} has changed. Check what is there now and try again`,
      );
    }
    const { lines, clientRequestId: _request, createdById: _by, ...what } = move;
    await this.audit.record({
      action: move.kind === 'REVERSAL' ? 'production.reverse' : 'production.move',
      entityType: 'ProductionMove',
      entityId: saved.id,
      factoryId: series.factoryId,
      before: null,
      after: {
        ...what,
        seriesNo: seriesNoOf(series),
        pieces: lines.reduce((s, l) => s + l.qty, 0),
        lines,
      },
      reason: move.note ?? null,
    });
  }

  reversalOf(m: MoveRow, reason: string): NewMove {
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

  /** PS-09, PS-19: pieces that wait for the storekeeper's count stay where they are. */
  private async assertNotWaiting(move: NewMove) {
    if (!move.fromStageId || move.fromStageId !== (await this.dressing()).id) return;
    const { seriesId, itemId, part } = move;
    const waiting = new Map(
      (await this.handovers.findWaiting({ seriesId, itemId })).map((w) => [w.sizeItemId, w.qty]),
    );
    if (waiting.size === 0) return;
    const here = new Map(
      (await this.moves.findBalances(seriesId, itemId))
        .filter((b) => b.part === part && b.stageId === move.fromStageId)
        .map((b) => [b.itemId, b.qty]),
    );
    for (const l of move.lines) {
      const held = waiting.get(l.itemId) ?? 0;
      const all = here.get(l.itemId) ?? 0;
      // More than there is at all is a changed count, and is refused as one.
      if (held === 0 || l.qty > all || l.qty <= all - held) continue;
      const size = await this.sizeOf(itemId, l.itemId);
      throw conflict(
        'WAITING_FOR_STORE',
        `فيه ${held} من مقاس ${size} مستنيين استلام المخزن. الغي التسليم الأول لو محتاج تحركهم`,
        { itemId: l.itemId, size, waiting: held },
        `${held} of size ${size} are waiting for the store. Cancel that hand-over first to move them`,
      );
    }
  }

  private async sizeOf(modelId: string, skuId: string) {
    const [model] = await this.moves.findModels([modelId]);
    return model?.sizeSkus.find((s) => s.id === skuId)?.size ?? '';
  }
}
