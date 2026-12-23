import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { badRequest, conflict, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { DocumentLineRepository } from '../documents/document-line.repository';
import { DocumentRepository } from '../documents/document.repository';
import { NumberingService } from '../documents/numbering/numbering.service';
import { AccessService } from '../rbac/access.service';
import { StockEngine } from '../stock/stock.engine';
import { assertPlacement, itemInfoOf } from '../stock/stock-support';
import { D, docNoOf, qty3 } from '../stock/stock-view';
import type {
  CreateCustomerReturnDto,
  DecideGoodsNoteDto,
  GoodsNoteListQuery,
  SoldIssueQuery,
} from './goods-notes.dto';
import { GoodsNoteRepository, type GoodsNote } from './goods-note.repository';
import { GoodsNoteService, rowLength, type GoodsNoteKind } from './goods-note.service';

const ZERO = new Decimal(0);
type SoldIssue = NonNullable<Awaited<ReturnType<GoodsNoteRepository['findSoldIssue']>>>;

const show = (r: { sold: Decimal; left: Decimal }) => ({
  sold: qty3(r.sold),
  returnable: qty3(r.left),
});
const customerOf = (i: Pick<SoldIssue, 'customer' | 'salesOrder'>) =>
  i.salesOrder?.customer ?? i.customer;

/**
 * مرتجع العميل: goods a customer brings back, against the issue they left on.
 *
 * - Never more than was sold on that issue line (or cut from that roll), less what came back before.
 * - They come back at the cost they left with, and keep following it: a cost entered later reaches them too.
 * - A returned piece of fabric is a new roll with its own label.
 * - The order is not opened again and the invoice does not change: what the return is worth is shown on it.
 */
@Injectable()
export class CustomerReturnsService {
  private readonly kind: GoodsNoteKind = {
    type: 'CUSTOMER_RETURN',
    prefix: 'customer_returns',
    title: { ar: 'مرتجع عميل', en: 'Customer Return' },
    post: (doc, userId) => this.post(doc, userId),
    expectedCost: (doc) => this.expectedCost(doc),
    salesValue: (doc) => this.salesValue(doc),
  };

  constructor(
    private readonly tx: TransactionManager,
    private readonly notes: GoodsNoteRepository,
    private readonly shared: GoodsNoteService,
    private readonly documents: DocumentRepository,
    private readonly docLines: DocumentLineRepository,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly numbering: NumberingService,
    private readonly stock: StockEngine,
  ) {}

  list = (q: GoodsNoteListQuery) => this.shared.list(this.kind, q);
  get = (id: string) => this.shared.get(this.kind, id);
  decide = (id: string, dto: DecideGoodsNoteDto) => this.shared.decide(this.kind, id, dto);
  pdf = (id: string) => this.shared.pdf(this.kind, id);

  /** Issues to choose from when goods come back. */
  async soldIssues(q: SoldIssueQuery) {
    const seen = await this.access.visible(['customer_returns.create']);
    return (await this.notes.findSoldIssues(q.q, seen)).map((d) => ({
      id: d.id,
      docNo: docNoOf(d),
      type: d.type,
      factoryId: d.factoryId,
      customer: customerOf(d),
      createdAt: d.createdAt,
      invoiced: !!d.invoice && d.invoice.status !== 'CANCELLED',
    }));
  }

  /** One issue with what can still come back of each line. */
  async soldIssue(id: string) {
    const issue = await this.findIssue(id);
    await this.access.require('customer_returns.create', {
      factoryId: issue.factoryId,
      warehouseId: issue.warehouseId ?? undefined,
    });
    const left = await this.returnable(issue);
    return {
      id: issue.id,
      docNo: docNoOf(issue),
      type: issue.type,
      factoryId: issue.factoryId,
      customer: customerOf(issue),
      createdAt: issue.createdAt,
      lines: issue.lines.map((l) => ({
        id: l.id,
        item: l.item,
        ...(l.rolls.length ? { sold: null, returnable: null } : show(left.get(`${l.id}|`)!)),
        rolls: l.rolls.map((r) => ({
          rollId: r.rollId!,
          code: r.roll!.code,
          ...show(left.get(`${l.id}|${r.rollId}`)!),
        })),
      })),
    };
  }

  private async findIssue(id: string) {
    const issue = await this.notes.findSoldIssue(id);
    if (!issue)
      throw notFound(
        'إذن الصرف غير موجود أو مش إذن بيع معتمد',
        'No posted sale issue with this id',
      );
    return issue;
  }

  /** Sold and still returnable, per issue line and roll. */
  private async returnable(issue: SoldIssue) {
    const left = new Map<string, { sold: Decimal; left: Decimal }>();
    for (const l of issue.lines) {
      if (l.rolls.length === 0)
        left.set(`${l.id}|`, { sold: D(l.qtyActual), left: D(l.qtyActual) });
      for (const r of l.rolls)
        left.set(`${l.id}|${r.rollId}`, { sold: D(r.actualLength), left: D(r.actualLength) });
    }
    for (const b of await this.notes.findReturned(issue.lines.map((l) => l.id))) {
      const row = left.get(b.key);
      if (row) row.left = row.left.minus(D(b.qty));
    }
    return left;
  }

  async create(dto: CreateCustomerReturnDto) {
    const userId = this.ctx.requireUserId();
    const wh = await this.shared.openWarehouse(this.kind, dto.warehouseId);
    return this.tx.run(async () => {
      // Two returns of one issue at once must not both see the same goods as still out.
      await this.documents.lockById(dto.issueDocumentId);
      const issue = await this.findIssue(dto.issueDocumentId);
      if (issue.factoryId !== wh.factoryId || wh.kind === 'WIP')
        throw badRequest(
          'WRONG_WAREHOUSE',
          'المرتجع بيرجع لمخزن في نفس المصنع اللي باع',
          undefined,
          'Returned goods go to a warehouse of the factory that sold them',
        );
      const left = await this.returnable(issue);
      const lines = dto.lines.map((l) => {
        const source = issue.lines.find((x) => x.id === l.sourceLineId);
        const row = left.get(`${l.sourceLineId}|${l.sourceRollId ?? ''}`);
        if (!source || !row)
          throw badRequest(
            'NOT_ON_ISSUE',
            'الصنف أو التوب ده مش في إذن الصرف',
            undefined,
            'This item or roll is not on the issue',
          );
        const amount = D(l.sourceRollId ? l.length : l.qty);
        if (amount.lte(0))
          throw badRequest(
            'NO_QTY',
            'اكتب الكمية اللي رجعت',
            undefined,
            'Enter how much came back',
          );
        if (issue.type === 'FINISHED_ISSUE' && !amount.isInteger())
          throw badRequest(
            'WHOLE_PIECES',
            'القطع لازم رقم صحيح',
            undefined,
            'Pieces must be a whole number',
          );
        row.left = row.left.minus(amount);
        if (row.left.lt(0))
          throw badRequest(
            'MORE_THAN_SOLD',
            `${source.item.code}: المرتجع أكبر من اللي اتباع. الباقي يترجع: ${row.left.plus(amount).toString()}`,
            { itemId: source.itemId, returnable: qty3(row.left.plus(amount)) },
            `${source.item.code}: more than was sold. Still returnable: ${row.left.plus(amount).toString()}`,
          );
        assertPlacement(itemInfoOf(source.item), wh, null);
        return { l, source, amount };
      });

      const { number, year } = await this.numbering.next(wh.factoryId, 'CUSTOMER_RETURN');
      const doc = await this.documents.create({
        type: 'CUSTOMER_RETURN',
        factoryId: wh.factoryId,
        warehouseId: wh.id,
        customerId: customerOf(issue)?.id ?? null,
        relatedDocumentId: issue.id,
        notes: dto.notes ?? null,
        status: 'PENDING_APPROVAL',
        year,
        number,
        createdById: userId,
      });
      for (const [i, { l, source, amount }] of lines.entries()) {
        const line = await this.docLines.create({
          documentId: doc.id,
          lineNo: i + 1,
          itemId: source.itemId,
          sourceLineId: source.id,
          reason: l.reason,
          qtyActual: qty3(amount),
        });
        if (l.sourceRollId)
          await this.docLines.addRoll({
            lineId: line.id,
            sourceRollId: l.sourceRollId,
            lot: source.rolls.find((r) => r.rollId === l.sourceRollId)?.roll?.lot ?? null,
            actualLength: qty3(amount),
          });
      }
      return this.shared.submit(this.kind, doc.id);
    });
  }

  private async post(doc: GoodsNote, userId: string) {
    // The issue cannot be reversed under a return that is being approved.
    await this.documents.lockById(doc.relatedDocumentId!);
    await this.findIssue(doc.relatedDocumentId!);
    for (const line of doc.lines) {
      const base = {
        documentId: doc.id,
        lineId: line.id,
        warehouseId: doc.warehouseId!,
        itemId: line.itemId,
        userId,
      };
      if (line.rolls.length) {
        const costs = await this.rollCosts(line);
        for (const r of line.rolls) {
          const [made] = await this.stock.receiveRolls({
            ...base,
            rolls: [
              {
                lot: r.lot,
                actualLength: r.actualLength!,
                originRollId: r.sourceRollId,
                unitCostEgp: costs.get(r.sourceRollId!) ?? null,
              },
            ],
          });
          await this.docLines.linkRoll(r.id, made.id);
        }
        continue;
      }
      for (const part of await this.layersFor(line))
        await this.stock.receiveQty({
          ...base,
          qty: part.qty,
          unitCostEgp: part.unitCostEgp,
          originLayerId: part.layerId,
        });
    }
  }

  private async rollCosts(line: GoodsNote['lines'][number]) {
    const rows = await this.notes.findRollCosts(line.rolls.map((r) => r.sourceRollId!));
    return new Map(rows.map((r) => [r.id, r.unitCostEgp]));
  }

  /** Splits a returned quantity over the layers it was sold from, skipping what came back before. */
  private async layersFor(line: GoodsNote['lines'][number]) {
    let need = D(line.qtyActual);
    const parts: { layerId: string; qty: Decimal; unitCostEgp: Decimal | null }[] = [];
    const layers = new Map<string, { free: Decimal; unitCostEgp: Decimal | null }>();
    for (const m of await this.notes.findSoldLayers(line.sourceLineId!)) {
      const at = layers.get(m.id) ?? {
        free: D(m.returned).neg(),
        unitCostEgp: m.unitCostEgp && D(m.unitCostEgp),
      };
      at.free = at.free.plus(D(m.sold));
      layers.set(m.id, at);
    }
    for (const [layerId, l] of layers) {
      const qty = Decimal.min(need, l.free);
      if (qty.lte(0)) continue;
      parts.push({ layerId, qty, unitCostEgp: l.unitCostEgp });
      need = need.minus(qty);
    }
    if (need.gt(0))
      throw conflict(
        'MORE_THAN_SOLD',
        `${line.item.code}: المرتجع أكبر من اللي اتباع`,
        { itemId: line.itemId },
        `${line.item.code}: more than was sold`,
      );
    return parts;
  }

  private async expectedCost(doc: GoodsNote): Promise<Decimal | null> {
    if (doc.status !== 'PENDING_APPROVAL') return null;
    let total = ZERO;
    for (const line of doc.lines) {
      const costs = line.rolls.length ? await this.rollCosts(line) : null;
      const parts = costs
        ? line.rolls.map((r) => ({ qty: rowLength(r), unitCostEgp: costs.get(r.sourceRollId!) }))
        : await this.layersFor(line);
      if (parts.some((p) => !p.unitCostEgp)) return null;
      total = parts.reduce((s, p) => s.plus(p.qty.mul(D(p.unitCostEgp))), total);
    }
    return total;
  }

  /** At the prices of the issue's invoice; unknown when it was not invoiced. */
  private async salesValue(doc: GoodsNote): Promise<Decimal | null> {
    const prices = await this.notes.findBilledPrices(doc.relatedDocumentId!);
    let total = ZERO;
    for (const l of doc.lines) {
      const price = prices.get(l.item.parentItemId ?? l.itemId) ?? prices.get(l.itemId);
      if (!price) return null;
      total = total.plus(D(l.qtyActual).mul(D(price)));
    }
    return total;
  }
}
