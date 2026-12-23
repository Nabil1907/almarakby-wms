import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { badRequest, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { DocumentLineRepository } from '../documents/document-line.repository';
import { DocumentRepository } from '../documents/document.repository';
import { NumberingService } from '../documents/numbering/numbering.service';
import { CostLayerRepository } from '../stock/cost-layer.repository';
import { RollRepository } from '../stock/roll.repository';
import { StockEngine } from '../stock/stock.engine';
import { D, qty3 } from '../stock/stock-view';
import type { CreateScrapDto, DecideGoodsNoteDto, GoodsNoteListQuery } from './goods-notes.dto';
import { GoodsNoteRepository, type GoodsNote } from './goods-note.repository';
import { GoodsNoteService, rowLength, type GoodsNoteKind } from './goods-note.service';

/**
 * إذن الهالك: goods that are written off. The storekeeper writes it with a reason and a photo, and nothing
 * leaves stock before the owner approves. Customers' goods can be scrapped too: the paper names their owner.
 */
@Injectable()
export class ScrapService {
  private readonly kind: GoodsNoteKind = {
    type: 'SCRAP',
    prefix: 'scrap',
    title: { ar: 'إذن هالك', en: 'Scrap Note' },
    beforeApproval: (doc) => this.shared.requirePhoto(doc.id),
    post: (doc, userId) => this.post(doc, userId),
    expectedCost: (doc) => this.expectedCost(doc),
  };

  constructor(
    private readonly tx: TransactionManager,
    private readonly notes: GoodsNoteRepository,
    private readonly shared: GoodsNoteService,
    private readonly documents: DocumentRepository,
    private readonly docLines: DocumentLineRepository,
    private readonly rolls: RollRepository,
    private readonly layers: CostLayerRepository,
    private readonly ctx: RequestContext,
    private readonly numbering: NumberingService,
    private readonly stock: StockEngine,
  ) {}

  list = (q: GoodsNoteListQuery) => this.shared.list(this.kind, q);
  get = (id: string) => this.shared.get(this.kind, id);
  decide = (id: string, dto: DecideGoodsNoteDto) => this.shared.decide(this.kind, id, dto);
  pdf = (id: string) => this.shared.pdf(this.kind, id);

  async create(dto: CreateScrapDto) {
    const userId = this.ctx.requireUserId();
    const wh = await this.shared.openWarehouse(this.kind, dto.warehouseId);
    const rollIds = dto.lines.flatMap((l) => l.rollId ?? []);
    if (new Set(rollIds).size !== rollIds.length)
      throw badRequest('ROLL_TWICE', 'نفس التوب مكتوب مرتين', undefined, 'A roll is listed twice');
    return this.tx.run(async () => {
      const { number, year } = await this.numbering.next(wh.factoryId, 'SCRAP');
      const doc = await this.documents.create({
        type: 'SCRAP',
        factoryId: wh.factoryId,
        warehouseId: wh.id,
        notes: dto.notes ?? null,
        status: 'PENDING_APPROVAL',
        year,
        number,
        createdById: userId,
      });
      for (const [i, l] of dto.lines.entries()) {
        const roll = l.rollId ? await this.rolls.findById(l.rollId) : null;
        if (l.rollId && (!roll || roll.warehouseId !== wh.id || roll.itemId !== l.itemId))
          throw notFound('التوب مش في المخزن ده', 'The roll is not in this warehouse');
        const amount = roll ? D(l.length ?? roll.remainingLength) : D(l.qty);
        if (amount.lte(0) || (roll && amount.gt(D(roll.remainingLength))))
          throw badRequest(
            'INVALID_QTY',
            roll?.lengthPending
              ? `التوب ${roll.code} طوله ناقص، سجّل طوله الأول`
              : 'الكمية غير صالحة',
            undefined,
            roll?.lengthPending
              ? `The length of roll ${roll.code} is missing: record it first`
              : 'The quantity is not valid',
          );
        const line = await this.docLines.create({
          documentId: doc.id,
          lineNo: i + 1,
          itemId: l.itemId,
          ownerCustomerId: roll ? roll.ownerCustomerId : (l.ownerCustomerId ?? null),
          reason: l.reason,
          qtyActual: qty3(amount),
        });
        if (roll)
          await this.docLines.addRoll({
            lineId: line.id,
            rollId: roll.id,
            actualLength: qty3(amount),
          });
      }
      return this.shared.submit(this.kind, doc.id);
    });
  }

  private async post(doc: GoodsNote, userId: string) {
    for (const line of doc.lines) {
      const base = { documentId: doc.id, lineId: line.id, type: 'SCRAP' as const, userId };
      for (const r of line.rolls)
        await this.stock.consumeRoll({
          ...base,
          rollId: r.rollId!,
          length: r.actualLength!,
          expectOwnerCustomerId: line.ownerCustomerId,
        });
      if (line.rolls.length === 0)
        await this.stock.consumeQty({
          ...base,
          warehouseId: doc.warehouseId!,
          itemId: line.itemId,
          ownerCustomerId: line.ownerCustomerId,
          qty: line.qtyActual!,
        });
    }
  }

  /** Rolls at their own cost, quantities at the newest one: the exact cost is known when it posts. */
  private async expectedCost(doc: GoodsNote): Promise<Decimal | null> {
    let total = new Decimal(0);
    for (const line of doc.lines.filter((l) => !l.ownerCustomerId)) {
      const costs = new Map(
        (await this.notes.findRollCosts(line.rolls.map((r) => r.rollId!))).map((r) => [
          r.id,
          r.unitCostEgp,
        ]),
      );
      const parts = line.rolls.length
        ? line.rolls.map((r) => ({ qty: rowLength(r), cost: costs.get(r.rollId!) }))
        : [
            {
              qty: D(line.qtyActual),
              cost: (
                await this.layers.findNewest({
                  itemId: line.itemId,
                  warehouseId: doc.warehouseId!,
                  ownerCustomerId: null,
                })
              )?.unitCostEgp,
            },
          ];
      if (parts.some((p) => !p.cost)) return null;
      total = parts.reduce((s, p) => s.plus(p.qty.mul(D(p.cost))), total);
    }
    return total;
  }
}
