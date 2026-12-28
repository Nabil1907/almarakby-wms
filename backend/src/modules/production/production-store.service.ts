import { Injectable } from '@nestjs/common';
import { badRequest, conflict, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { FinishedReceiptsService } from '../finished/finished-receipts.service';
import { NotificationService } from '../notifications/notification.service';
import { AccessService } from '../rbac/access.service';
import { docNoOf } from '../stock/stock-view';
import { WarehouseRepository } from '../structure/warehouse.repository';
import { ProductionBoardService, isStore } from './production-board.service';
import { ProductionHandoverRepository, type HandoverRow } from './production-handover.repository';
import { ProductionLedger, seriesNoOf, type LockedSeries } from './production-ledger.service';
import { ProductionMoveRepository } from './production-move.repository';
import { cardRef } from './production-moves.service';
import type { CountHandoverDto, SendToStoreDto } from './production-store.dto';

const RECEIVE = 'finished.receive' as const;
const sum = (lines: { qty: number }[]) => lines.reduce((s, l) => s + l.qty, 0);

/**
 * PS-19: suits leave dressing for the store in two steps. The supervisor sends them, and they stay in dressing, held;
 * the storekeeper counts them, and only what was counted enters the stock.
 */
@Injectable()
export class ProductionStoreService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly handovers: ProductionHandoverRepository,
    private readonly moves: ProductionMoveRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly receipts: FinishedReceiptsService,
    private readonly ledger: ProductionLedger,
    private readonly board: ProductionBoardService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
    private readonly ctx: RequestContext,
  ) {}

  /** What waits for a count in the stores the user receives for. */
  async waiting() {
    const rows = await this.handovers.findPendingForStores(await this.access.visible([RECEIVE]));
    return rows.map(view);
  }

  async get(id: string) {
    const h = await this.load(id);
    await this.access.requireAny([RECEIVE, 'production.view'], {
      factoryId: h.series.factoryId,
      warehouseId: h.warehouseId,
    });
    return view(h);
  }

  async send(dto: SendToStoreDto) {
    const userId = this.ctx.requireUserId();
    return this.tx.run(async () => {
      const series = await this.ledger.lock(dto.seriesId, ['production.move']);
      const before = await this.handovers.findByRequestId(dto.clientRequestId);
      if (before) {
        if (
          before.createdById !== userId ||
          before.seriesId !== dto.seriesId ||
          before.itemId !== dto.itemId
        )
          throw conflict('REQUEST_REUSED', 'حصلت مشكلة في الإرسال. حدّث الصفحة وجرّب تاني');
        return this.sent(before.id);
      }
      this.ledger.assertOpen(series);
      const store = await this.warehouses.findById(dto.warehouseId);
      if (!store || store.factoryId !== series.factoryId || !isStore(store))
        throw badRequest('STORE_NOT_FOUND', 'اختار مخزن منتج تام شغال في نفس المصنع');
      await this.assertSuits(dto);
      const { seriesId, itemId, warehouseId, clientRequestId, lines } = dto;
      const { id } = await this.handovers.create({
        seriesId,
        itemId,
        warehouseId,
        note: dto.note ?? null,
        clientRequestId,
        createdById: userId,
        lines,
      });
      await this.record(series, id, null, { status: 'PENDING', warehouseId, itemId, lines });
      if (dto.receive) {
        await this.access.require(RECEIVE, { factoryId: series.factoryId, warehouseId });
        await this.receive(series, (await this.handovers.findById(id))!, {
          clientRequestId,
          lines,
          paperSerialNo: dto.paperSerialNo,
          notes: dto.note,
        });
      }
      return this.sent(id);
    });
  }

  async count(id: string, dto: CountHandoverDto) {
    const found = await this.load(id);
    await this.access.require(RECEIVE, {
      factoryId: found.series.factoryId,
      warehouseId: found.warehouseId,
    });
    return this.tx.run(async () => {
      const series = await this.ledger.hold(found.seriesId);
      const h = await this.load(id);
      if (h.status !== 'PENDING') {
        // The same press again finds its own work done.
        const mine = await this.moves.findByRequestId(dto.clientRequestId);
        if (h.status === 'CONFIRMED' && mine.length > 0 && h.closedBy?.id === this.ctx.userId)
          return view(h);
        throw closed();
      }
      await this.receive(series, h, dto);
      return view(await this.load(id));
    });
  }

  /** By whoever sent it, or by whoever may undo anyone's moves. The suits are free again in dressing. */
  async cancel(id: string) {
    const userId = this.ctx.requireUserId();
    const found = await this.load(id);
    return this.tx.run(async () => {
      const series = await this.ledger.lock(
        found.seriesId,
        found.createdById === userId
          ? ['production.move', 'production.reverse']
          : ['production.reverse'],
      );
      const h = await this.load(id);
      if (h.status !== 'PENDING') throw closed();
      await this.handovers.cancel(id, userId);
      await this.record(series, id, { status: 'PENDING' }, { status: 'CANCELLED' });
      return this.sent(id);
    });
  }

  // ───────────────────────────── helpers ─────────────────────────────

  /** The receipt, the moves out of dressing and the end of the hand-over: all or nothing. */
  private async receive(
    series: LockedSeries,
    h: HandoverRow,
    dto: Omit<CountHandoverDto, 'lines'> & { lines: { itemId: string; qty: number }[] },
  ) {
    const userId = this.ctx.requireUserId();
    const counted = new Map(dto.lines.map((l) => [l.itemId, l.qty]));
    if (counted.size !== h.lines.length || h.lines.some((l) => !counted.has(l.itemId)))
      throw badRequest('COUNT_ALL_SIZES', 'اكتب عدد كل مقاس اتبعت');
    if (h.lines.some((l) => counted.get(l.itemId)! > l.qtySent))
      throw badRequest('ABOVE_SENT', 'العدد مينفعش يزيد عن اللي اتبعت');
    const lines = dto.lines.filter((l) => l.qty > 0);
    if (lines.length === 0)
      throw badRequest(
        'NOTHING_COUNTED',
        'مفيش ولا بدلة اتعدّت. لو مفيش حاجة وصلت، خلّي اللي سلّم يلغي التسليم',
      );
    const receipt = await this.receipts.create(
      {
        factoryId: series.factoryId,
        warehouseId: h.warehouseId,
        seriesId: h.seriesId,
        paperSerialNo: dto.paperSerialNo ?? null,
        notes: dto.notes ?? null,
        lines: lines.map((l) => ({ itemId: l.itemId, qty: String(l.qty) })),
      },
      'counted',
    );
    await this.handovers.confirm(h.id, { userId, documentId: receipt.id }, dto.lines);
    const dressing = await this.ledger.dressing();
    for (const part of await this.partsOf(h.seriesId, h.itemId))
      await this.ledger.post(series, {
        seriesId: h.seriesId,
        itemId: h.itemId,
        part,
        kind: 'TO_STORE',
        fromStageId: dressing.id,
        toStageId: null,
        handoverId: h.id,
        clientRequestId: dto.clientRequestId,
        createdById: userId,
        lines,
      });
    await this.record(
      series,
      h.id,
      { status: 'PENDING' },
      { status: 'CONFIRMED', documentId: receipt.id, lines: dto.lines },
    );
    const sent = h.lines.reduce((s, l) => s + l.qtySent, 0);
    const got = sum(lines);
    if (got < sent && h.createdById !== userId) {
      const no = seriesNoOf(series);
      await this.notifications.notify([h.createdById], {
        type: 'production.store_short',
        documentId: cardRef(h.seriesId, h.itemId),
        titleAr: `المخزن استلم ${got} من ${sent} بدلة من السري ${no}. الباقي (${sent - got}) لسه في التلبيس`,
        titleEn: `The store received ${got} of ${sent} suits of series ${no}. The other ${sent - got} are still in dressing`,
      });
    }
  }

  private async partsOf(seriesId: string, itemId: string) {
    return (await this.moves.findStartedParts({ seriesId, itemId })).map((p) => p.part);
  }

  /** Rule 1: only sizes that have every part, less what already waits. */
  private async assertSuits(dto: SendToStoreDto) {
    const [parts, balances, waiting, [model], dressing] = await Promise.all([
      this.partsOf(dto.seriesId, dto.itemId),
      this.moves.findBalances(dto.seriesId, dto.itemId),
      this.handovers.findWaiting({ seriesId: dto.seriesId, itemId: dto.itemId }),
      this.moves.findModels([dto.itemId]),
      this.ledger.dressing(),
    ]);
    const sizes = new Map(model?.sizeSkus.map((s) => [s.id, s.size]));
    if (dto.lines.some((l) => !sizes.has(l.itemId)))
      throw badRequest('SIZE_NOT_IN_MODEL', 'فيه مقاس مش تبع الموديل ده');
    for (const l of dto.lines) {
      const here = parts.map(
        (part) =>
          balances.find(
            (b) => b.itemId === l.itemId && b.part === part && b.stageId === dressing.id,
          )?.qty ?? 0,
      );
      const ready = Math.min(...here) - (waiting.find((w) => w.sizeItemId === l.itemId)?.qty ?? 0);
      if (parts.length > 0 && l.qty <= ready) continue;
      const size = sizes.get(l.itemId)!;
      throw conflict(
        'QUANTITY_CHANGED',
        `العدد اتغيّر في مقاس ${size}. راجع الموجود دلوقتي وجرّب تاني`,
        { itemId: l.itemId, size },
        `The count of size ${size} has changed. Check what is there now and try again`,
      );
    }
  }

  private async sent(id: string) {
    const h = await this.load(id);
    return {
      seriesId: h.seriesId,
      itemId: h.itemId,
      cards: await this.board.modelCards(h.seriesId, h.itemId),
      handover: view(h),
    };
  }

  private async load(id: string) {
    const h = await this.handovers.findById(id);
    if (!h) throw notFound('التسليم غير موجود', 'Hand-over not found');
    return h;
  }

  private record(series: LockedSeries, id: string, before: object | null, after: object) {
    return this.audit.record({
      action: 'production.to_store',
      entityType: 'ProductionHandover',
      entityId: id,
      factoryId: series.factoryId,
      before,
      after: { ...after, seriesNo: seriesNoOf(series) },
    });
  }
}

const closed = () => conflict('HANDOVER_CLOSED', 'التسليم ده اتستلم أو اتلغى قبل كده');

const view = (h: HandoverRow) => ({
  id: h.id,
  seriesId: h.seriesId,
  itemId: h.itemId,
  seriesNo: seriesNoOf(h.series),
  factoryId: h.series.factoryId,
  status: h.status,
  warehouse: h.warehouse,
  model: {
    code: h.item.code,
    base: { nameAr: h.item.base.nameAr, nameEn: h.item.base.nameEn },
    variantNameAr: h.item.variantNameAr,
    variantNameEn: h.item.variantNameEn,
  },
  parts: h.item.base.productionParts,
  colorHex: h.item.colorHex ?? h.item.color?.hex ?? null,
  note: h.note,
  createdAt: h.createdAt,
  createdBy: h.createdBy,
  closedAt: h.closedAt,
  closedBy: h.closedBy,
  receipt: h.document && { id: h.document.id, docNo: docNoOf(h.document) },
  lines: h.lines
    .map((l) => ({
      itemId: l.itemId,
      size: l.item.size!,
      sent: l.qtySent,
      received: l.qtyReceived,
    }))
    .sort((a, b) => a.size.localeCompare(b.size, 'en', { numeric: true })),
});
