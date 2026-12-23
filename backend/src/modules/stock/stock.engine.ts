import { Injectable } from '@nestjs/common';
import type {
  CostLayer,
  MovementType,
  Roll,
  RollStatus,
  StockMovement,
  TransitLot,
} from '@prisma/client';
import Decimal from 'decimal.js';
import { badRequest, conflict, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { AuditService } from '../audit/audit.service';
import {
  D,
  assertLive,
  assertMeasured,
  assertPlacement,
  assertUsable,
  cost,
  fmtCost,
  fmtQty,
  flushBalances,
  insufficient,
  keyOf,
  lockBalances,
  Lookups,
  positive,
  snapshotBalances,
  stockError,
} from './stock-support';
import type {
  AdjustDifference,
  AdjustInput,
  AdjustResult,
  BalanceKey,
  ConsumeQtyInput,
  ConsumeQtyResult,
  ConsumeRollInput,
  ConsumeRollResult,
  EndTransitInput,
  EndTransitResult,
  WriteOffTransitInput,
  WriteOffTransitResult,
  MarkRemnantInput,
  ReceiveQtyInput,
  ReceiveQtyResult,
  ReceiveRollsInput,
  ReverseInput,
  ReverseResult,
  SetCostInput,
  SetRollLengthInput,
  SetCostResult,
  StartTransitInput,
  StartTransitResult,
  TransitDifference,
} from './stock.types';
import { BalanceRepository } from './balance.repository';
import { CostLayerRepository } from './cost-layer.repository';
import { MovementRepository } from './movement.repository';
import { RollRepository } from './roll.repository';
import { TransitLotRepository } from './transit-lot.repository';
import { ItemRepository } from '../catalog/item.repository';
import { WarehouseRepository } from '../structure/warehouse.repository';
import { LocationRepository } from '../structure/location.repository';
import { DocumentRepository } from '../documents/document.repository';
import { toDbDecimal } from '../../prisma/decimal';

const FINAL_STATUS: Record<string, RollStatus> = {
  SALE: 'SOLD',
  ISSUE_TO_WIP: 'CONSUMED',
  SCRAP: 'CONSUMED',
  RETURN_OUT: 'CONSUMED',
  RECLASSIFY_OUT: 'CONSUMED',
};

interface MoveArgs {
  documentId: string;
  lineId?: string | null;
  itemId: string;
  warehouseId: string;
  rollId?: string | null;
  ownerCustomerId: string | null;
  qty: Decimal;
  type: MovementType;
  unitCostEgp?: Decimal | null;
  costLayerId?: string | null;
  reverses?: bigint | null;
  userId: string;
}

/**
 * The only writer of stock_movements, stock_balances, rolls and cost_layers.
 *
 * Every method joins the caller's transaction (so a rolled-back document leaves nothing behind),
 * locks in one fixed order (balances by item/warehouse/owner → layers oldest first → rolls by code),
 * writes the movements, keeps balances / layers / rolls in step, and writes ONE audit row.
 */
@Injectable()
export class StockEngine {
  /** Replaceable in tests. */
  clock: () => Date = () => new Date();

  constructor(
    private readonly balances: BalanceRepository,
    private readonly layers: CostLayerRepository,
    private readonly movements: MovementRepository,
    private readonly rolls: RollRepository,
    private readonly transitLots: TransitLotRepository,
    private readonly items: ItemRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly locations: LocationRepository,
    private readonly documents: DocumentRepository,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  private user(input: { userId?: string }): string {
    const id = input.userId ?? this.ctx.userId;
    if (!id) throw new Error('StockEngine needs a user: pass userId when there is no request');
    return id;
  }

  private async move(a: MoveArgs): Promise<StockMovement> {
    return this.movements.create({
      documentId: a.documentId,
      documentLineId: a.lineId ?? null,
      itemId: a.itemId,
      warehouseId: a.warehouseId,
      rollId: a.rollId ?? null,
      ownerCustomerId: a.ownerCustomerId,
      qty: fmtQty(a.qty),
      movementType: a.type,
      unitCostEgp: a.unitCostEgp ? fmtCost(a.unitCostEgp) : null,
      costLayerId: a.costLayerId ?? null,
      reversesMovementId: a.reverses ?? null,
      createdById: a.userId,
    });
  }

  private async newLayer(a: {
    documentId: string;
    lineId?: string | null;
    itemId: string;
    warehouseId: string;
    owner: string | null;
    qty: Decimal;
    unitCost: Decimal | null;
    type: MovementType;
    userId: string;
    originLayerId?: string | null;
  }) {
    const layer = await this.layers.create({
      itemId: a.itemId,
      warehouseId: a.warehouseId,
      ownerCustomerId: a.owner,
      sourceDocumentId: a.documentId,
      qtyIn: fmtQty(a.qty),
      qtyRemaining: fmtQty(a.qty),
      unitCostEgp: a.unitCost ? fmtCost(a.unitCost) : null,
      originLayerId: a.originLayerId ?? null,
      createdAt: this.clock(),
    });
    const movement = await this.move({
      documentId: a.documentId,
      lineId: a.lineId,
      itemId: a.itemId,
      warehouseId: a.warehouseId,
      ownerCustomerId: a.owner,
      qty: a.qty,
      type: a.type,
      unitCostEgp: a.unitCost,
      costLayerId: layer.id,
      userId: a.userId,
    });
    // The movement needed the layer's id first, so the layer learns its source movement now.
    const linked = await this.layers.linkToMovement(layer.id, movement.id);
    return { layer: linked, movement };
  }

  /**
   * FIFO: which layers give `qty` (oldest first). It also lowers the in-memory layers, so two takes from the
   * same layers in one call never use the same quantity twice. The caller persists with `persistLayers`.
   */
  private fifo(layers: CostLayer[], qty: Decimal): { layer: CostLayer; take: Decimal }[] | null {
    const available = layers.reduce((s, l) => s.plus(D(l.qtyRemaining)), new Decimal(0));
    if (available.lt(qty)) return null;
    const takes: { layer: CostLayer; take: Decimal }[] = [];
    let left = qty;
    for (const layer of layers) {
      if (left.lte(0)) break;
      const have = D(layer.qtyRemaining);
      const take = Decimal.min(have, left);
      if (take.lte(0)) continue;
      takes.push({ layer, take });
      layer.qtyRemaining = toDbDecimal(have.minus(take).toFixed(3));
      left = left.minus(take);
    }
    return takes;
  }

  private async persistLayers(takes: { layer: CostLayer }[]) {
    for (const layer of new Set(takes.map((t) => t.layer)))
      await this.layers.saveRemaining(layer.id, fmtQty(D(layer.qtyRemaining)));
  }

  private touch(rollId: string, change: Parameters<RollRepository['saveMove']>[1]) {
    return this.rolls.saveMove(rollId, change, this.clock());
  }

  /** Per-call cache of the items, warehouses and documents the call mentions. */
  private lookups() {
    return new Lookups({
      items: this.items,
      warehouses: this.warehouses,
      documents: this.documents,
    });
  }

  private async record(
    action: string,
    documentId: string,
    factoryId: string | null,
    after: unknown,
  ) {
    await this.audit.record({
      action,
      entityType: 'Document',
      entityId: documentId,
      factoryId,
      before: null,
      after,
    });
  }

  // ───────────────────────────── receive ─────────────────────────────

  async receiveRolls(input: ReceiveRollsInput): Promise<Roll[]> {
    const userId = this.user(input);
    const look = this.lookups();
    const [doc, wh, item] = await Promise.all([
      look.document(input.documentId),
      look.warehouse(input.warehouseId),
      look.item(input.itemId),
    ]);
    const owner = input.ownerCustomerId ?? null;
    assertLive(doc, wh, doc.type === 'OPENING_BALANCE', this.clock());
    if (item.tracking !== 'ROLL')
      throw stockError(
        'WRONG_TRACKING',
        item,
        wh,
        'هذا الصنف يُتتبع بالكمية وليس بالأتواب',
        'This item is tracked by quantity, not by roll',
      );
    assertPlacement(item, wh, owner);
    if (input.rolls.length === 0)
      throw badRequest('NO_ROLLS', 'لا توجد أتواب', undefined, 'No rolls given');
    // A weighed roll without a length comes in as a roll with no metres: `setRollLength` adds them later.
    const weights = input.rolls.map((r) =>
      r.weightKg == null ? null : positive(r.weightKg, 'الوزن', 'Weight'),
    );
    const lengths = input.rolls.map((r, i) =>
      r.actualLength == null && weights[i]
        ? null
        : positive(r.actualLength ?? 0, 'طول التوب', 'Roll length'),
    );

    const locationIds = [
      ...new Set(input.rolls.map((r) => r.locationId).filter((x): x is string => !!x)),
    ];
    if (locationIds.length) {
      const found = await this.locations.countActiveInWarehouse(wh.id, locationIds);
      if (found !== locationIds.length)
        throw stockError(
          'LOCATION_NOT_IN_WAREHOUSE',
          item,
          wh,
          'المكان لا يتبع هذا المخزن',
          'The location does not belong to this warehouse',
        );
    }
    const key: BalanceKey = { itemId: item.id, warehouseId: wh.id, ownerCustomerId: owner };
    const balances = await lockBalances(this.balances, [key]);
    const before = snapshotBalances(balances);
    const bal = balances.get(keyOf(key))!;
    const codes = await this.rolls.nextCodes(input.rolls.length);
    const inType: MovementType =
      doc.type === 'OPENING_BALANCE'
        ? 'OPENING_BALANCE'
        : doc.type === 'CUSTOMER_RETURN'
          ? 'RETURN_IN'
          : doc.type === 'RECLASSIFICATION'
            ? 'RECLASSIFY_IN'
            : 'RECEIPT';

    const rolls: Roll[] = [];
    let total = new Decimal(0);
    for (const [i, r] of input.rolls.entries()) {
      const len = lengths[i];
      const c = cost(r.unitCostEgp);
      const roll = await this.rolls.create({
        code: codes[i],
        itemId: item.id,
        warehouseId: wh.id,
        locationId: r.locationId ?? null,
        lot: r.lot ?? null,
        supplierLength:
          r.supplierLength === null || r.supplierLength === undefined
            ? null
            : fmtQty(positive(r.supplierLength, 'طول المورد', 'Supplier length')),
        originalLength: fmtQty(len ?? new Decimal(0)),
        remainingLength: fmtQty(len ?? new Decimal(0)),
        weightKg: weights[i] ? fmtQty(weights[i]) : null,
        lengthPending: !len,
        originRollId: r.originRollId ?? null,
        ownerCustomerId: owner,
        receiptDocumentId: doc.id,
        unitCostEgp: c ? fmtCost(c) : null,
        createdById: userId,
        lastMovementAt: this.clock(),
      });
      rolls.push(roll);
      if (!len) continue;
      await this.move({
        documentId: doc.id,
        lineId: input.lineId,
        itemId: item.id,
        warehouseId: wh.id,
        rollId: roll.id,
        ownerCustomerId: owner,
        qty: len,
        type: inType,
        unitCostEgp: c,
        userId,
      });
      total = total.plus(len);
    }
    bal.qty = bal.qty.plus(total);
    await flushBalances(this.balances, balances, before);
    await this.record('stock.receive_rolls', doc.id, wh.factoryId, {
      itemId: item.id,
      warehouseId: wh.id,
      ownerCustomerId: owner,
      rolls: rolls.map((r) => r.code),
      totalLength: total.toString(),
    });
    return rolls;
  }

  async receiveQty(input: ReceiveQtyInput): Promise<ReceiveQtyResult> {
    const userId = this.user(input);
    const look = this.lookups();
    const [doc, wh, item] = await Promise.all([
      look.document(input.documentId),
      look.warehouse(input.warehouseId),
      look.item(input.itemId),
    ]);
    const owner = input.ownerCustomerId ?? null;
    assertLive(doc, wh, doc.type === 'OPENING_BALANCE', this.clock());
    if (item.tracking !== 'QUANTITY')
      throw stockError(
        'WRONG_TRACKING',
        item,
        wh,
        'هذا الصنف يُتتبع بالأتواب وليس بالكمية',
        'This item is tracked by roll, not by quantity',
      );
    assertPlacement(item, wh, owner);
    const qty = positive(input.qty, 'الكمية', 'Quantity');
    const c = cost(input.unitCostEgp);
    const key: BalanceKey = { itemId: item.id, warehouseId: wh.id, ownerCustomerId: owner };
    const balances = await lockBalances(this.balances, [key]);
    const before = snapshotBalances(balances);
    const inType: MovementType =
      doc.type === 'OPENING_BALANCE'
        ? 'OPENING_BALANCE'
        : doc.type === 'CUSTOMER_RETURN'
          ? 'RETURN_IN'
          : doc.type === 'RECLASSIFICATION'
            ? 'RECLASSIFY_IN'
            : 'RECEIPT';
    const { layer, movement } = await this.newLayer({
      documentId: doc.id,
      lineId: input.lineId,
      itemId: item.id,
      warehouseId: wh.id,
      owner,
      qty,
      unitCost: c,
      type: inType,
      userId,
      originLayerId: input.originLayerId,
    });
    const bal = balances.get(keyOf(key))!;
    bal.qty = bal.qty.plus(qty);
    await flushBalances(this.balances, balances, before);
    await this.record('stock.receive_qty', doc.id, wh.factoryId, {
      itemId: item.id,
      warehouseId: wh.id,
      ownerCustomerId: owner,
      qty: qty.toString(),
      layerId: layer.id,
    });
    return { movement, layer };
  }

  // ───────────────────────────── consume ─────────────────────────────

  async consumeRoll(input: ConsumeRollInput): Promise<ConsumeRollResult> {
    const userId = this.user(input);
    const look = this.lookups();
    const peek = await this.rolls.findById(input.rollId);
    if (!peek) throw notFound('التوب غير موجود', 'Roll not found');
    const [doc, wh, item] = await Promise.all([
      look.document(input.documentId),
      look.warehouse(peek.warehouseId),
      look.item(peek.itemId),
    ]);
    assertLive(doc, wh, doc.type === 'OPENING_BALANCE', this.clock());
    assertUsable(item, wh, input.type);
    const key: BalanceKey = {
      itemId: item.id,
      warehouseId: wh.id,
      ownerCustomerId: peek.ownerCustomerId,
    };
    const balances = await lockBalances(this.balances, [key]);
    const before = snapshotBalances(balances);
    const rolls = await this.rolls.lockByIds([peek.id]);
    const roll = rolls.get(peek.id)!;
    if (roll.warehouseId !== peek.warehouseId)
      throw stockError(
        'ROLL_MOVED',
        item,
        wh,
        `التوب ${roll.code} اتنقل أثناء العملية`,
        `Roll ${roll.code} moved during the operation`,
      );
    if (
      input.expectOwnerCustomerId !== undefined &&
      (input.expectOwnerCustomerId ?? null) !== (roll.ownerCustomerId ?? null)
    )
      throw stockError(
        'OWNER_MISMATCH',
        item,
        wh,
        `التوب ${roll.code} ليس من نفس المالك (مخزون الشركة وخامات العملاء منفصلان)`,
        `Roll ${roll.code} has a different owner (company stock and customer material are separate)`,
      );
    if (roll.status !== 'AVAILABLE')
      throw stockError(
        'ROLL_NOT_AVAILABLE',
        item,
        wh,
        `التوب ${roll.code} غير متاح (${roll.status})`,
        `Roll ${roll.code} is not available (${roll.status})`,
        { rollId: roll.id, status: roll.status },
      );
    assertMeasured(roll, item, wh);
    const remaining = D(roll.remainingLength);
    const length =
      input.length === undefined ? remaining : positive(input.length, 'الطول', 'Length');
    if (length.gt(remaining)) throw insufficient(item, wh, length, remaining);
    const bal = balances.get(keyOf(key))!;
    if (length.gt(bal.qty)) throw insufficient(item, wh, length, bal.qty);

    const left = remaining.minus(length);
    const c = roll.unitCostEgp ? D(roll.unitCostEgp) : null;
    const movement = await this.move({
      documentId: doc.id,
      lineId: input.lineId,
      itemId: item.id,
      warehouseId: wh.id,
      rollId: roll.id,
      ownerCustomerId: roll.ownerCustomerId,
      qty: length.neg(),
      type: input.type,
      unitCostEgp: c,
      userId,
    });
    const updated = await this.touch(roll.id, {
      remainingLength: fmtQty(left),
      status: left.isZero() ? (FINAL_STATUS[input.type] ?? 'EMPTY') : 'AVAILABLE',
    });
    bal.qty = bal.qty.minus(length);
    await flushBalances(this.balances, balances, before);
    await this.record('stock.consume_roll', doc.id, wh.factoryId, {
      roll: roll.code,
      type: input.type,
      length: length.toString(),
      remaining: left.toString(),
    });
    return { roll: updated, movement };
  }

  async consumeQty(input: ConsumeQtyInput): Promise<ConsumeQtyResult> {
    const userId = this.user(input);
    const look = this.lookups();
    const [doc, wh, item] = await Promise.all([
      look.document(input.documentId),
      look.warehouse(input.warehouseId),
      look.item(input.itemId),
    ]);
    const owner = input.ownerCustomerId ?? null;
    assertLive(doc, wh, doc.type === 'OPENING_BALANCE', this.clock());
    if (item.tracking !== 'QUANTITY')
      throw stockError(
        'WRONG_TRACKING',
        item,
        wh,
        'هذا الصنف يُتتبع بالأتواب وليس بالكمية',
        'This item is tracked by roll, not by quantity',
      );
    assertUsable(item, wh, input.type);
    const qty = positive(input.qty, 'الكمية', 'Quantity');
    const key: BalanceKey = { itemId: item.id, warehouseId: wh.id, ownerCustomerId: owner };
    const balances = await lockBalances(this.balances, [key]);
    const before = snapshotBalances(balances);
    const bal = balances.get(keyOf(key))!;
    if (qty.gt(bal.qty)) throw insufficient(item, wh, qty, bal.qty);
    const layers = await this.layers.lockOpen(key);
    const takes = this.fifo(layers, qty);
    if (!takes)
      throw insufficient(
        item,
        wh,
        qty,
        layers.reduce((s, l) => s.plus(D(l.qtyRemaining)), new Decimal(0)),
      );
    const movements: StockMovement[] = [];
    let total: Decimal | null = new Decimal(0);
    for (const { layer, take } of takes) {
      const c = layer.unitCostEgp ? D(layer.unitCostEgp) : null;
      movements.push(
        await this.move({
          documentId: doc.id,
          lineId: input.lineId,
          itemId: item.id,
          warehouseId: wh.id,
          ownerCustomerId: owner,
          qty: take.neg(),
          type: input.type,
          unitCostEgp: c,
          costLayerId: layer.id,
          userId,
        }),
      );
      total = total && c ? total.plus(c.mul(take)) : null;
    }
    await this.persistLayers(takes);
    bal.qty = bal.qty.minus(qty);
    await flushBalances(this.balances, balances, before);
    await this.record('stock.consume_qty', doc.id, wh.factoryId, {
      itemId: item.id,
      warehouseId: wh.id,
      ownerCustomerId: owner,
      type: input.type,
      qty: qty.toString(),
      layers: takes.length,
    });
    return { movements, totalCostEgp: total ? total.toFixed(2) : null };
  }

  // ───────────────────────────── transit ─────────────────────────────

  async startTransit(input: StartTransitInput): Promise<StartTransitResult> {
    const userId = this.user(input);
    const look = this.lookups();
    const doc = await look.document(input.documentId);
    const rollIds = [...new Set(input.rollIds ?? [])];
    const peeks = await this.rolls.findByIds(rollIds);
    if (peeks.length !== rollIds.length) throw notFound('توب غير موجود', 'Roll not found');
    const items = (input.items ?? []).map((i) => ({
      ...i,
      owner: i.ownerCustomerId ?? null,
      qty: positive(i.qty, 'الكمية', 'Quantity'),
    }));
    if (peeks.length === 0 && items.length === 0)
      throw badRequest('NOTHING_TO_SEND', 'لا يوجد ما يُرسل', undefined, 'Nothing to send');

    const keys: BalanceKey[] = [
      ...peeks.map((r) => ({
        itemId: r.itemId,
        warehouseId: r.warehouseId,
        ownerCustomerId: r.ownerCustomerId,
      })),
      ...items.map((i) => ({
        itemId: i.itemId,
        warehouseId: i.warehouseId,
        ownerCustomerId: i.owner,
      })),
    ];
    for (const w of new Set(keys.map((k) => k.warehouseId)))
      assertLive(doc, await look.warehouse(w), false, this.clock());
    for (const i of items) {
      const [item, wh] = await Promise.all([look.item(i.itemId), look.warehouse(i.warehouseId)]);
      if (item.tracking !== 'QUANTITY')
        throw stockError(
          'WRONG_TRACKING',
          item,
          wh,
          'هذا الصنف يُتتبع بالأتواب',
          'This item is tracked by roll',
        );
    }
    const balances = await lockBalances(this.balances, keys);
    const before = snapshotBalances(balances);
    const movements: StockMovement[] = [];
    const lots: TransitLot[] = [];

    // Layers, in key order.
    const layerSets = new Map<string, CostLayer[]>();
    for (const k of [
      ...new Map(
        items.map((i) => [
          keyOf({ itemId: i.itemId, warehouseId: i.warehouseId, ownerCustomerId: i.owner }),
          i,
        ]),
      ).values(),
    ].sort((a, b) =>
      keyOf({ itemId: a.itemId, warehouseId: a.warehouseId, ownerCustomerId: a.owner }) <
      keyOf({ itemId: b.itemId, warehouseId: b.warehouseId, ownerCustomerId: b.owner })
        ? -1
        : 1,
    ))
      layerSets.set(
        keyOf({ itemId: k.itemId, warehouseId: k.warehouseId, ownerCustomerId: k.owner }),
        await this.layers.lockOpen({
          itemId: k.itemId,
          warehouseId: k.warehouseId,
          ownerCustomerId: k.owner,
        }),
      );
    const rolls = await this.rolls.lockByIds(rollIds);

    for (const peek of [...peeks].sort((a, b) => (a.code < b.code ? -1 : 1))) {
      const roll = rolls.get(peek.id)!;
      const [item, wh] = await Promise.all([
        look.item(roll.itemId),
        look.warehouse(roll.warehouseId),
      ]);
      if (roll.status !== 'AVAILABLE' || roll.warehouseId !== peek.warehouseId)
        throw stockError(
          'ROLL_NOT_AVAILABLE',
          item,
          wh,
          `التوب ${roll.code} غير متاح (${roll.status})`,
          `Roll ${roll.code} is not available (${roll.status})`,
          { rollId: roll.id, status: roll.status },
        );
      assertMeasured(roll, item, wh);
      const len = D(roll.remainingLength);
      const key: BalanceKey = {
        itemId: roll.itemId,
        warehouseId: roll.warehouseId,
        ownerCustomerId: roll.ownerCustomerId,
      };
      const bal = balances.get(keyOf(key))!;
      if (len.gt(bal.qty)) throw insufficient(item, wh, len, bal.qty);
      movements.push(
        await this.move({
          documentId: doc.id,
          itemId: roll.itemId,
          warehouseId: roll.warehouseId,
          rollId: roll.id,
          ownerCustomerId: roll.ownerCustomerId,
          qty: len.neg(),
          type: 'TRANSFER_OUT',
          unitCostEgp: roll.unitCostEgp ? D(roll.unitCostEgp) : null,
          userId,
        }),
      );
      await this.touch(roll.id, { status: 'IN_TRANSIT' });
      bal.qty = bal.qty.minus(len);
    }

    for (const i of items) {
      const [item, wh] = await Promise.all([look.item(i.itemId), look.warehouse(i.warehouseId)]);
      const key: BalanceKey = {
        itemId: i.itemId,
        warehouseId: i.warehouseId,
        ownerCustomerId: i.owner,
      };
      const bal = balances.get(keyOf(key))!;
      if (i.qty.gt(bal.qty)) throw insufficient(item, wh, i.qty, bal.qty);
      const layers = layerSets.get(keyOf(key))!;
      const takes = this.fifo(layers, i.qty);
      if (!takes)
        throw insufficient(
          item,
          wh,
          i.qty,
          layers.reduce((s, l) => s.plus(D(l.qtyRemaining)), new Decimal(0)),
        );
      for (const { layer, take } of takes) {
        const c = layer.unitCostEgp ? D(layer.unitCostEgp) : null;
        movements.push(
          await this.move({
            documentId: doc.id,
            itemId: i.itemId,
            warehouseId: i.warehouseId,
            ownerCustomerId: i.owner,
            qty: take.neg(),
            type: 'TRANSFER_OUT',
            unitCostEgp: c,
            costLayerId: layer.id,
            userId,
          }),
        );
        lots.push(
          await this.transitLots.create({
            documentId: doc.id,
            itemId: i.itemId,
            fromWarehouseId: i.warehouseId,
            ownerCustomerId: i.owner,
            sourceLayerId: layer.id,
            qty: fmtQty(take),
            qtyRemaining: fmtQty(take),
            unitCostEgp: c ? fmtCost(c) : null,
            createdAt: this.clock(),
          }),
        );
      }
      await this.persistLayers(takes);
      bal.qty = bal.qty.minus(i.qty);
    }
    await flushBalances(this.balances, balances, before);
    const factoryId = (await look.warehouse(keys[0].warehouseId)).factoryId;
    await this.record('stock.start_transit', doc.id, factoryId, {
      rolls: peeks.map((r) => r.code),
      items: items.map((i) => ({ itemId: i.itemId, qty: i.qty.toString() })),
    });
    return { movements, lots };
  }

  async endTransit(input: EndTransitInput): Promise<EndTransitResult> {
    const userId = this.user(input);
    const look = this.lookups();
    const [doc, dest] = await Promise.all([
      look.document(input.documentId),
      look.warehouse(input.toWarehouseId),
    ]);
    assertLive(doc, dest, false, this.clock());
    const recvRolls = input.received.rolls ?? [];
    const recvItems = (input.received.items ?? []).map((i) => ({
      ...i,
      owner: i.ownerCustomerId ?? null,
      qty: positive(i.qty, 'الكمية', 'Quantity'),
    }));
    const rollIds = recvRolls.map((r) => r.rollId);

    // Everything still in transit on this document.
    const docRollIds = await this.movements.findRollIdsSentBy(doc.id);
    for (const id of rollIds)
      if (!docRollIds.includes(id))
        throw notFound('التوب ليس ضمن هذا التحويل', 'The roll is not part of this transfer');
    const peeks = await this.rolls.findByIds(docRollIds);

    const destKeys: BalanceKey[] = [];
    for (const r of recvRolls) {
      const p = peeks.find((x) => x.id === r.rollId)!;
      destKeys.push({ itemId: p.itemId, warehouseId: dest.id, ownerCustomerId: p.ownerCustomerId });
    }
    for (const i of recvItems)
      destKeys.push({ itemId: i.itemId, warehouseId: dest.id, ownerCustomerId: i.owner });
    for (const k of destKeys) assertPlacement(await look.item(k.itemId), dest, k.ownerCustomerId);
    const balances = await lockBalances(this.balances, destKeys);
    const before = snapshotBalances(balances);

    const lots = await this.transitLots.lockOpenOfDocument(doc.id);
    const rolls = await this.rolls.lockByIds(docRollIds);
    const onRoad = await this.movements.sumOnRoadByRoll(doc.id);

    const movements: StockMovement[] = [];
    const arrivedRolls: Roll[] = [];
    const differences: TransitDifference[] = [];

    for (const r of recvRolls) {
      const roll = rolls.get(r.rollId)!;
      const item = await look.item(roll.itemId);
      const sent = D(onRoad.get(roll.id) ?? 0);
      // The rest of a roll that arrived short earlier, found later: it joins the piece already here.
      const rest = roll.status === 'AVAILABLE' && roll.warehouseId === dest.id && sent.gt(0);
      if (roll.status !== 'IN_TRANSIT' && !rest)
        throw stockError(
          'ROLL_NOT_IN_TRANSIT',
          item,
          dest,
          `التوب ${roll.code} ليس في الطريق`,
          `Roll ${roll.code} is not in transit`,
          { rollId: roll.id, status: roll.status },
        );
      const got =
        r.receivedLength === undefined
          ? sent
          : positive(r.receivedLength, 'الطول المستلم', 'Received length');
      if (got.gt(sent))
        throw stockError(
          'RECEIVED_MORE_THAN_SENT',
          item,
          dest,
          `الطول المستلم أكبر من المرسل للتوب ${roll.code}`,
          `Received length is more than what was sent for roll ${roll.code}`,
        );
      if (r.locationId) {
        const ok = await this.locations.countActiveInWarehouse(dest.id, [r.locationId]);
        if (!ok)
          throw stockError(
            'LOCATION_NOT_IN_WAREHOUSE',
            item,
            dest,
            'المكان لا يتبع المخزن',
            'The location does not belong to the warehouse',
          );
      }
      const c = roll.unitCostEgp ? D(roll.unitCostEgp) : null;
      const bal = balances.get(
        keyOf({ itemId: roll.itemId, warehouseId: dest.id, ownerCustomerId: roll.ownerCustomerId }),
      )!;
      movements.push(
        await this.move({
          documentId: doc.id,
          itemId: roll.itemId,
          warehouseId: dest.id,
          rollId: roll.id,
          ownerCustomerId: roll.ownerCustomerId,
          qty: got,
          type: 'TRANSFER_IN',
          unitCostEgp: c,
          userId,
        }),
      );
      bal.qty = bal.qty.plus(got);
      // What did not arrive stays on the road until somebody decides (writeOffTransit) or it turns up.
      if (got.lt(sent)) {
        differences.push({
          itemId: roll.itemId,
          rollId: roll.id,
          ownerCustomerId: roll.ownerCustomerId,
          sent: sent.toString(),
          received: got.toString(),
          difference: sent.minus(got).toString(),
        });
      }
      arrivedRolls.push(
        await this.touch(roll.id, {
          warehouseId: dest.id,
          status: 'AVAILABLE',
          remainingLength: fmtQty(rest ? D(roll.remainingLength).plus(got) : got),
          locationId: r.locationId ?? (rest ? roll.locationId : null),
        }),
      );
    }
    const missingRolls = peeks
      .filter((p) => rolls.get(p.id)!.status === 'IN_TRANSIT' && !rollIds.includes(p.id))
      .map((p) => ({
        rollId: p.id,
        code: p.code,
        itemId: p.itemId,
        length: D(p.remainingLength).toString(),
      }));

    // Quantities: consume the document's lots oldest first; each lot becomes a layer in the destination with its cost.
    for (const i of recvItems) {
      const item = await look.item(i.itemId);
      const mine = lots.filter(
        (l) => l.itemId === i.itemId && (l.ownerCustomerId ?? null) === i.owner,
      );
      const sentTotal = mine.reduce((s, l) => s.plus(D(l.qtyRemaining)), new Decimal(0));
      if (i.qty.gt(sentTotal))
        throw stockError(
          'RECEIVED_MORE_THAN_SENT',
          item,
          dest,
          `الكمية المستلمة أكبر من المرسلة (${sentTotal.toString()})`,
          `Received quantity is more than what was sent (${sentTotal.toString()})`,
        );
      let left = i.qty;
      const bal = balances.get(
        keyOf({ itemId: i.itemId, warehouseId: dest.id, ownerCustomerId: i.owner }),
      )!;
      for (const lot of mine) {
        if (left.lte(0)) break;
        const take = Decimal.min(D(lot.qtyRemaining), left);
        const c = lot.unitCostEgp ? D(lot.unitCostEgp) : null;
        const { movement } = await this.newLayer({
          documentId: doc.id,
          itemId: i.itemId,
          warehouseId: dest.id,
          owner: i.owner,
          qty: take,
          unitCost: c,
          type: 'TRANSFER_IN',
          userId,
        });
        movements.push(movement);
        await this.transitLots.saveRemaining(lot.id, fmtQty(D(lot.qtyRemaining).minus(take)));
        lot.qtyRemaining = toDbDecimal(D(lot.qtyRemaining).minus(take).toFixed(3));
        bal.qty = bal.qty.plus(take);
        left = left.minus(take);
      }
      const diff = sentTotal.minus(i.qty);
      if (diff.gt(0))
        differences.push({
          itemId: i.itemId,
          ownerCustomerId: i.owner,
          sent: sentTotal.toString(),
          received: i.qty.toString(),
          difference: diff.toString(),
        });
    }
    await flushBalances(this.balances, balances, before);
    await this.record('stock.end_transit', doc.id, dest.factoryId, {
      toWarehouseId: dest.id,
      arrived: arrivedRolls.map((r) => r.code),
      missing: missingRolls.map((r) => r.code),
      differences,
    });
    return { movements, arrivedRolls, missingRolls, differences };
  }

  /**
   * Gives up on what a transfer still has on the road. It is booked back into the source warehouse and
   * written off there in the same step, so the loss shows in the ledger with its cost and no balance moves.
   */
  async writeOffTransit(input: WriteOffTransitInput): Promise<WriteOffTransitResult> {
    const userId = this.user(input);
    const look = this.lookups();
    const doc = await look.document(input.documentId);
    const source = await look.warehouse(input.fromWarehouseId);
    const rollIds = [...new Set(input.rollIds ?? [])];
    const itemIds = new Set(input.itemIds ?? []);
    const lots = (await this.transitLots.lockOpenOfDocument(doc.id)).filter((l) =>
      itemIds.has(l.itemId),
    );
    const rolls = await this.rolls.lockByIds(rollIds);
    const onRoad = await this.movements.sumOnRoadByRoll(doc.id);
    const movements: StockMovement[] = [];
    const lost: WriteOffTransitResult['lost'] = [];

    for (const roll of [...rolls.values()].sort((a, b) => (a.code < b.code ? -1 : 1))) {
      const left = D(onRoad.get(roll.id) ?? 0);
      if (left.lte(0)) continue;
      const base = {
        documentId: doc.id,
        itemId: roll.itemId,
        warehouseId: source.id,
        rollId: roll.id,
        ownerCustomerId: roll.ownerCustomerId,
        unitCostEgp: roll.unitCostEgp ? D(roll.unitCostEgp) : null,
        userId,
      };
      movements.push(await this.move({ ...base, qty: left, type: 'TRANSFER_IN' }));
      movements.push(await this.move({ ...base, qty: left.neg(), type: 'COUNT_ADJUSTMENT' }));
      // A roll that arrived short is already in its new warehouse with the length that came.
      if (roll.status === 'IN_TRANSIT')
        await this.touch(roll.id, { status: 'LOST', remainingLength: '0' });
      lost.push({ itemId: roll.itemId, rollId: roll.id, qty: left.toString() });
    }
    for (const lot of lots) {
      const left = D(lot.qtyRemaining);
      const unitCost = lot.unitCostEgp ? D(lot.unitCostEgp) : null;
      const { layer, movement } = await this.newLayer({
        documentId: doc.id,
        itemId: lot.itemId,
        warehouseId: source.id,
        owner: lot.ownerCustomerId,
        qty: left,
        unitCost,
        type: 'TRANSFER_IN',
        userId,
      });
      movements.push(movement);
      movements.push(
        await this.move({
          documentId: doc.id,
          itemId: lot.itemId,
          warehouseId: source.id,
          ownerCustomerId: lot.ownerCustomerId,
          qty: left.neg(),
          type: 'COUNT_ADJUSTMENT',
          unitCostEgp: unitCost,
          costLayerId: layer.id,
          userId,
        }),
      );
      await this.layers.saveRemaining(layer.id, '0');
      await this.transitLots.saveRemaining(lot.id, '0');
      lost.push({ itemId: lot.itemId, qty: left.toString() });
    }
    await this.record('stock.write_off_transit', doc.id, source.factoryId, { lost });
    return { movements, lost };
  }

  // ───────────────────────────── adjust ─────────────────────────────

  async adjust(input: AdjustInput): Promise<AdjustResult> {
    const userId = this.user(input);
    const look = this.lookups();
    const [doc, wh] = await Promise.all([
      look.document(input.documentId),
      look.warehouse(input.warehouseId),
    ]);
    assertLive(doc, wh, doc.type === 'OPENING_BALANCE', this.clock());
    const items = input.items ?? [];
    const countedRolls = input.rolls ?? [];
    const lostIds = [...new Set(input.lostRollIds ?? [])];
    const rollIds = [...new Set([...countedRolls.map((r) => r.rollId), ...lostIds])];
    const peeks = await this.rolls.findByIds(rollIds);
    if (peeks.length !== rollIds.length) throw notFound('توب غير موجود', 'Roll not found');

    const keys: BalanceKey[] = [
      ...items.map((i) => ({
        itemId: i.itemId,
        warehouseId: wh.id,
        ownerCustomerId: i.ownerCustomerId ?? null,
      })),
      ...peeks.map((r) => ({
        itemId: r.itemId,
        warehouseId: r.warehouseId,
        ownerCustomerId: r.ownerCustomerId,
      })),
    ];
    const balances = await lockBalances(this.balances, keys);
    const before = snapshotBalances(balances);
    const movements: StockMovement[] = [];
    const differences: AdjustDifference[] = [];

    for (const i of [...items].sort((a, b) => (a.itemId < b.itemId ? -1 : 1))) {
      const item = await look.item(i.itemId);
      if (item.tracking !== 'QUANTITY')
        throw stockError(
          'WRONG_TRACKING',
          item,
          wh,
          'الجرد بالأتواب لهذا الصنف',
          'Count this item by roll',
        );
      const owner = i.ownerCustomerId ?? null;
      const key: BalanceKey = { itemId: i.itemId, warehouseId: wh.id, ownerCustomerId: owner };
      const bal = balances.get(keyOf(key))!;
      const counted = i.difference === undefined ? D(i.countedQty) : bal.qty.plus(D(i.difference));
      if (i.difference !== undefined && counted.isNegative())
        throw insufficient(item, wh, D(i.difference).abs(), bal.qty);
      if (counted.isNegative() || counted.decimalPlaces() > 3)
        throw badRequest(
          'INVALID_QTY',
          'الكمية المعدودة غير صالحة',
          undefined,
          'Invalid counted quantity',
        );
      const diff = counted.minus(bal.qty);
      if (diff.isZero()) continue;
      if (diff.isNegative()) {
        const layers = await this.layers.lockOpen(key);
        const takes = this.fifo(layers, diff.abs());
        if (!takes)
          throw insufficient(
            item,
            wh,
            diff.abs(),
            layers.reduce((s, l) => s.plus(D(l.qtyRemaining)), new Decimal(0)),
          );
        for (const { layer, take } of takes)
          movements.push(
            await this.move({
              documentId: doc.id,
              lineId: input.lineId,
              itemId: i.itemId,
              warehouseId: wh.id,
              ownerCustomerId: owner,
              qty: take.neg(),
              type: 'COUNT_ADJUSTMENT',
              unitCostEgp: layer.unitCostEgp ? D(layer.unitCostEgp) : null,
              costLayerId: layer.id,
              userId,
            }),
          );
        await this.persistLayers(takes);
      } else {
        assertPlacement(item, wh, owner);
        // Found extra: it gets the cost of the newest layer (our best estimate), or none.
        const last = await this.layers.findNewest(key);
        const { movement } = await this.newLayer({
          documentId: doc.id,
          lineId: input.lineId,
          itemId: i.itemId,
          warehouseId: wh.id,
          owner,
          qty: diff,
          unitCost: last?.unitCostEgp ? D(last.unitCostEgp) : null,
          type: 'COUNT_ADJUSTMENT',
          userId,
        });
        movements.push(movement);
      }
      differences.push({
        kind: 'ITEM',
        itemId: i.itemId,
        ownerCustomerId: owner,
        before: bal.qty.toString(),
        after: counted.toString(),
        difference: diff.toString(),
      });
      bal.qty = counted;
    }

    const rolls = await this.rolls.lockByIds(rollIds);
    for (const peek of [...peeks].sort((a, b) => (a.code < b.code ? -1 : 1))) {
      const roll = rolls.get(peek.id)!;
      const item = await look.item(roll.itemId);
      const counted = countedRolls.find((r) => r.rollId === roll.id);
      const lost = lostIds.includes(roll.id);
      if (counted && lost)
        throw badRequest(
          'ROLL_BOTH',
          'توب مكرر في المعدود والمفقود',
          undefined,
          'A roll is both counted and lost',
        );
      const rwh = await look.warehouse(roll.warehouseId);
      if (lost && roll.status === 'IN_TRANSIT') {
        await this.touch(roll.id, { status: 'LOST' });
        differences.push({
          kind: 'LOST',
          itemId: roll.itemId,
          rollId: roll.id,
          ownerCustomerId: roll.ownerCustomerId,
          before: D(roll.remainingLength).toString(),
          after: '0',
          difference: '0',
        });
        continue;
      }
      if (roll.warehouseId !== wh.id || roll.status !== 'AVAILABLE')
        throw stockError(
          'ROLL_NOT_AVAILABLE',
          item,
          rwh,
          `التوب ${roll.code} غير متاح للتسوية (${roll.status})`,
          `Roll ${roll.code} cannot be adjusted (${roll.status})`,
          { rollId: roll.id, status: roll.status },
        );
      const bal = balances.get(
        keyOf({
          itemId: roll.itemId,
          warehouseId: roll.warehouseId,
          ownerCustomerId: roll.ownerCustomerId,
        }),
      )!;
      const remaining = D(roll.remainingLength);
      const target = lost
        ? new Decimal(0)
        : counted!.difference === undefined
          ? D(counted!.countedLength)
          : remaining.plus(D(counted!.difference));
      if (target.isNegative() || target.decimalPlaces() > 3)
        throw badRequest(
          'INVALID_QTY',
          'الطول المعدود غير صالح',
          undefined,
          'Invalid counted length',
        );
      const diff = target.minus(remaining);
      if (!diff.isZero()) {
        movements.push(
          await this.move({
            documentId: doc.id,
            lineId: input.lineId,
            itemId: roll.itemId,
            warehouseId: roll.warehouseId,
            rollId: roll.id,
            ownerCustomerId: roll.ownerCustomerId,
            qty: diff,
            type: 'COUNT_ADJUSTMENT',
            unitCostEgp: roll.unitCostEgp ? D(roll.unitCostEgp) : null,
            userId,
          }),
        );
        if (bal.qty.plus(diff).isNegative()) throw insufficient(item, rwh, diff.abs(), bal.qty);
        bal.qty = bal.qty.plus(diff);
      }
      await this.touch(roll.id, {
        remainingLength: fmtQty(target),
        originalLength: fmtQty(Decimal.max(D(roll.originalLength), target)),
        status: lost ? 'LOST' : target.isZero() && !roll.lengthPending ? 'EMPTY' : 'AVAILABLE',
        // Lost, or measured by the count: either way nobody waits for its length any more.
        ...(roll.lengthPending && (lost || target.gt(0)) ? { lengthPending: false } : {}),
      });
      differences.push({
        kind: lost ? 'LOST' : 'ROLL',
        itemId: roll.itemId,
        rollId: roll.id,
        ownerCustomerId: roll.ownerCustomerId,
        before: remaining.toString(),
        after: target.toString(),
        difference: diff.toString(),
      });
    }
    await flushBalances(this.balances, balances, before);
    await this.record('stock.adjust', doc.id, wh.factoryId, { warehouseId: wh.id, differences });
    return { movements, differences };
  }

  // ───────────────────────────── reverse ─────────────────────────────

  async reverse(input: ReverseInput): Promise<ReverseResult> {
    const userId = this.user(input);
    const look = this.lookups();
    const [orig, rev] = await Promise.all([
      look.document(input.originalDocumentId),
      look.document(input.reversalDocumentId),
    ]);
    const originals = await this.movements.findOfDocumentForReversal(orig.id);
    // Rolls that came in by weight and never got a length have no movement to undo, only a roll.
    const unmeasured = await this.rolls.findPendingOfReceipt(orig.id);
    if (originals.length === 0 && unmeasured.length === 0)
      throw conflict(
        'NOTHING_TO_REVERSE',
        'المستند ليس له حركات مخزون',
        undefined,
        'The document has no stock movements',
      );
    if (originals.some((m) => m.reversedBy))
      throw conflict(
        'ALREADY_REVERSED',
        'المستند اتعكس قبل كده',
        undefined,
        'The document was already reversed',
      );
    if (originals.some((m) => m.movementType === 'REVERSAL'))
      throw conflict(
        'REVERSE_UNSUPPORTED',
        'لا يمكن عكس مستند عكس',
        undefined,
        'A reversal cannot be reversed',
      );
    if (
      originals.some((m) => m.movementType === 'TRANSFER_OUT' || m.movementType === 'TRANSFER_IN')
    )
      throw conflict(
        'REVERSE_UNSUPPORTED',
        'التحويلات لا تُعكس: صحّحها بتحويل عكسي',
        undefined,
        'Transfers are not reversed: correct them with a return transfer',
      );

    const opening = orig.type === 'OPENING_BALANCE';
    for (const w of new Set([...originals, ...unmeasured].map((m) => m.warehouseId)))
      assertLive(rev, await look.warehouse(w), opening, this.clock());

    const keys: BalanceKey[] = originals.map((m) => ({
      itemId: m.itemId,
      warehouseId: m.warehouseId,
      ownerCustomerId: m.ownerCustomerId,
    }));
    const balances = await lockBalances(this.balances, keys);
    const before = snapshotBalances(balances);
    const layerIds = [
      ...new Set(originals.map((m) => m.costLayerId).filter((x): x is string => !!x)),
    ];
    const layers = await this.layers.lockByIds(layerIds);
    const rollIds = [
      ...new Set([
        ...originals.map((m) => m.rollId).filter((x): x is string => !!x),
        ...unmeasured.map((r) => r.id),
      ]),
    ];
    const rolls = await this.rolls.lockByIds(rollIds);
    // Read before the lock: a length filled in meanwhile has a movement this reversal does not know.
    if (unmeasured.some((r) => !rolls.get(r.id)!.lengthPending))
      throw conflict(
        'ROLL_CHANGED',
        'طول توب اتسجل أثناء العملية، جرّب تاني',
        undefined,
        "A roll's length was recorded meanwhile, try again",
      );
    const unmeasuredIds = new Set(unmeasured.map((r) => r.id));

    const layerQty = new Map([...layers].map(([id, l]) => [id, D(l.qtyRemaining)]));
    const rollState = new Map(
      [...rolls].map(([id, r]) => [
        id,
        {
          remaining: D(r.remainingLength),
          status: r.status as RollStatus,
          original: D(r.originalLength),
        },
      ]),
    );

    const blocked = async (m: (typeof originals)[number], ar: string, en: string) =>
      stockError(
        'REVERSE_BLOCKED',
        await look.item(m.itemId),
        await look.warehouse(m.warehouseId),
        ar,
        en,
        { movementId: m.id.toString() },
      );

    for (const m of originals) {
      const delta = D(m.qty).neg();
      const bal = balances.get(
        keyOf({ itemId: m.itemId, warehouseId: m.warehouseId, ownerCustomerId: m.ownerCustomerId }),
      )!;
      if (m.costLayerId) {
        const l = layers.get(m.costLayerId)!;
        const next = layerQty.get(l.id)!.plus(delta);
        if (next.isNegative() || next.gt(D(l.qtyIn)))
          throw await blocked(
            m,
            'لا يمكن العكس: الكمية استُهلكت من الدفعة',
            'Cannot reverse: the quantity was already consumed from its layer',
          );
        layerQty.set(l.id, next);
      }
      if (m.rollId) {
        const s = rollState.get(m.rollId)!;
        const roll = rolls.get(m.rollId)!;
        if (roll.warehouseId !== m.warehouseId)
          throw await blocked(
            m,
            `لا يمكن العكس: التوب ${roll.code} اتنقل`,
            `Cannot reverse: roll ${roll.code} was moved`,
          );
        if (delta.isNegative()) {
          // Undoing something that added length (a receipt): the roll must be untouched.
          if (s.status !== 'AVAILABLE' || s.remaining.plus(delta).isNegative())
            throw await blocked(
              m,
              `لا يمكن العكس: التوب ${roll.code} اتباع أو اتصرف (${s.status})`,
              `Cannot reverse: roll ${roll.code} was sold or used (${s.status})`,
            );
          s.remaining = s.remaining.plus(delta);
          if (s.remaining.isZero()) s.status = 'EMPTY';
        } else {
          // Undoing something that took length off: give it back.
          if (s.status === 'IN_TRANSIT')
            throw await blocked(
              m,
              `لا يمكن العكس: التوب ${roll.code} في الطريق`,
              `Cannot reverse: roll ${roll.code} is in transit`,
            );
          s.remaining = s.remaining.plus(delta);
          if (s.remaining.gt(s.original)) s.original = s.remaining;
          s.status = 'AVAILABLE';
        }
      }
      // Checked last, so the more specific reason (a sold roll, a used layer) is the one reported.
      if (bal.qty.plus(delta).isNegative())
        throw await blocked(
          m,
          'لا يمكن العكس: الكمية لم تعد موجودة في المخزن',
          'Cannot reverse: the quantity is no longer in the warehouse',
        );
      bal.qty = bal.qty.plus(delta);
    }

    const movements: StockMovement[] = [];
    for (const m of originals) {
      movements.push(
        await this.move({
          documentId: rev.id,
          itemId: m.itemId,
          warehouseId: m.warehouseId,
          rollId: m.rollId,
          ownerCustomerId: m.ownerCustomerId,
          qty: D(m.qty).neg(),
          type: 'REVERSAL',
          unitCostEgp: m.unitCostEgp ? D(m.unitCostEgp) : null,
          costLayerId: m.costLayerId,
          reverses: m.id,
          userId,
        }),
      );
    }
    for (const [id, q] of layerQty) await this.layers.saveRemaining(id, fmtQty(q));
    for (const [id, s] of rollState)
      await this.touch(id, {
        remainingLength: fmtQty(s.remaining),
        originalLength: fmtQty(s.original),
        status: unmeasuredIds.has(id) ? 'EMPTY' : s.status,
        ...(unmeasuredIds.has(id) ? { lengthPending: false } : {}),
      });
    await flushBalances(this.balances, balances, before);
    await this.record('stock.reverse', rev.id, rev.factoryId, {
      originalDocumentId: orig.id,
      movements: movements.length,
    });
    return { movements };
  }

  // ───────────────────────────── length of a weighed roll ─────────────────────────────

  /**
   * Gives a roll that came in by weight its length. The metres enter the ledger on the document that brought
   * the roll in, as if they had been known then, so reversing that document takes them out again.
   */
  async setRollLength(input: SetRollLengthInput): Promise<Roll> {
    const userId = this.user(input);
    const look = this.lookups();
    const peek = await this.rolls.findById(input.rollId);
    if (!peek) throw notFound('التوب غير موجود', 'Roll not found');
    const [item, wh] = await Promise.all([
      look.item(peek.itemId),
      look.warehouse(peek.warehouseId),
    ]);
    const length = positive(input.length, 'طول التوب', 'Roll length');
    const key: BalanceKey = {
      itemId: peek.itemId,
      warehouseId: peek.warehouseId,
      ownerCustomerId: peek.ownerCustomerId,
    };
    const balances = await lockBalances(this.balances, [key]);
    const before = snapshotBalances(balances);
    const roll = (await this.rolls.lockByIds([peek.id])).get(peek.id)!;
    if (!roll.lengthPending || roll.status !== 'AVAILABLE' || !roll.receiptDocumentId)
      throw stockError(
        'LENGTH_NOT_PENDING',
        item,
        wh,
        `التوب ${roll.code} طوله متسجل قبل كده`,
        `The length of roll ${roll.code} is already recorded`,
      );
    const doc = await look.document(roll.receiptDocumentId);
    const line = await this.rolls.findReceiptLine(roll.id, doc.id);
    await this.move({
      documentId: doc.id,
      lineId: line?.lineId,
      itemId: roll.itemId,
      warehouseId: roll.warehouseId,
      rollId: roll.id,
      ownerCustomerId: roll.ownerCustomerId,
      qty: length,
      type: doc.type === 'OPENING_BALANCE' ? 'OPENING_BALANCE' : 'RECEIPT',
      unitCostEgp: roll.unitCostEgp ? D(roll.unitCostEgp) : null,
      userId,
    });
    // The paper that brought it in shows the length too, from now on.
    if (line) await this.rolls.setReceiptLineLength(line, fmtQty(length));
    const updated = await this.touch(roll.id, {
      remainingLength: fmtQty(length),
      originalLength: fmtQty(length),
      lengthPending: false,
    });
    const bal = balances.get(keyOf(key))!;
    bal.qty = bal.qty.plus(length);
    await flushBalances(this.balances, balances, before);
    await this.audit.record({
      action: 'stock.set_roll_length',
      entityType: 'Roll',
      entityId: roll.id,
      factoryId: wh.factoryId,
      before: { code: roll.code, weightKg: roll.weightKg?.toString() ?? null, length: null },
      after: { code: roll.code, length: length.toString(), source: input.source },
    });
    return updated;
  }

  // ───────────────────────────── cost and remnant ─────────────────────────────

  /**
   * Sets the cost on the rolls and layers that came from a receipt, wherever they are now: a quantity that
   * was transferred before its receipt was priced gets the cost too. Ledger rows keep the cost they were
   * written with.
   */
  async setCost(input: SetCostInput): Promise<SetCostResult> {
    this.user(input);
    const doc = await this.lookups().document(input.receiptDocumentId);
    let rollsUpdated = 0;
    let layersUpdated = 0;
    const items = [...input.costs].sort((a, b) => (a.itemId < b.itemId ? -1 : 1));
    for (const c of items) {
      const v = cost(c.unitCostEgp);
      const price = v ? fmtCost(v) : null;
      rollsUpdated += await this.rolls.setCostOfReceipt(doc.id, c.itemId, price);
      layersUpdated += await this.layers.setCostOfReceipt(doc.id, c.itemId, price);
      // What customers brought back follows the cost of what they were sold.
      rollsUpdated += await this.rolls.setCostOfReturned(doc.id, c.itemId, price);
      const own = await this.layers.findCreatedBy(doc.id, c.itemId);
      layersUpdated += await this.passCostOn(
        own.map((l) => l.id),
        price,
      );
    }
    await this.record('stock.set_cost', doc.id, doc.factoryId, {
      costs: input.costs.map((c) => ({
        itemId: c.itemId,
        unitCostEgp: c.unitCostEgp === null ? null : D(c.unitCostEgp).toString(),
      })),
      rollsUpdated,
      layersUpdated,
    });
    return { rollsUpdated, layersUpdated };
  }

  /**
   * Follows layers through customer returns and their transfers. `endTransit` and `writeOffTransit` use a transfer's lots up in
   * order and make one layer per lot taken, so walking lots and layers side by side tells which came from which.
   */
  private async passCostOn(layerIds: string[], price: string | null): Promise<number> {
    if (layerIds.length === 0) return 0;
    const next = (await this.layers.findReturnedTo(layerIds)).map((l) => l.id);
    const sent = await this.transitLots.findOfLayers(layerIds);
    const mine = new Set(sent.map((l) => l.id));
    await this.transitLots.setCost([...mine], price);
    const seen = new Set<string>();
    for (const { documentId, itemId } of sent) {
      if (seen.has(`${documentId}|${itemId}`)) continue;
      seen.add(`${documentId}|${itemId}`);
      const [lots, layers] = await Promise.all([
        this.transitLots.findOfDocument(documentId, itemId),
        this.layers.findCreatedBy(documentId, itemId),
      ]);
      const left = lots.map((lot) => ({ lot, qty: D(lot.qty) }));
      for (const layer of layers) {
        const from = left.find(
          (x) => x.qty.gt(0) && x.lot.ownerCustomerId === layer.ownerCustomerId,
        );
        if (!from) break;
        from.qty = from.qty.minus(D(layer.qtyIn));
        if (mine.has(from.lot.id)) next.push(layer.id);
      }
    }
    if (next.length === 0) return 0;
    return (await this.layers.setCost(next, price)) + (await this.passCostOn(next, price));
  }

  async markRemnant(input: MarkRemnantInput): Promise<Roll> {
    const userId = this.user(input);
    const rolls = await this.rolls.lockByIds([input.rollId]);
    const roll = rolls.get(input.rollId);
    if (!roll) throw notFound('التوب غير موجود', 'Roll not found');
    const wh = await this.warehouses.getById(roll.warehouseId);
    const updated = await this.rolls.setRemnant(
      roll.id,
      input.on ? { at: this.clock(), byUserId: userId } : null,
    );
    await this.audit.record({
      action: 'stock.mark_remnant',
      entityType: 'Roll',
      entityId: roll.id,
      factoryId: wh.factoryId,
      before: { code: roll.code, isRemnant: roll.isRemnant },
      after: { code: roll.code, isRemnant: updated.isRemnant },
    });
    return updated;
  }
}
