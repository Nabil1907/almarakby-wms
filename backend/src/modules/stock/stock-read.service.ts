import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import { notFound } from '../../common/errors';
import { pageArgs, pageResult } from '../../common/list-query';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AccessService } from '../rbac/access.service';
import { PermissionService } from '../rbac/permission.service';
import { StockEngine } from './stock.engine';
import {
  FactoryValueDto,
  MovementDto,
  RollDto,
  StockRowDto,
  WarehouseBalanceDto,
  make,
  type MovesQuery,
  type RollQuery,
  type StockQuery,
} from './stock-read.dto';
import {
  D,
  docNoOf,
  itemRef,
  loadScope,
  money,
  qty3,
  sum,
  userRef,
  warehouseRef,
  type ItemWithBase,
  type ScopeContext,
  type ScopedWarehouse,
} from './stock-view';
import { ItemRepository } from '../catalog/item.repository';
import { WarehouseRepository } from '../structure/warehouse.repository';
import { BalanceRepository } from './balance.repository';
import { CostLayerRepository } from './cost-layer.repository';
import { MovementRepository } from './movement.repository';
import { RollRepository, type RollWithPlace } from './roll.repository';

const STOCK_KEYS = ['stock.view'] as const;
const MOVE_KEYS = ['stock.view', 'reports.view'] as const;

interface StockListRow {
  kind: 'item' | 'base';
  dto: StockRowDto;
  sort: Record<'code' | 'name' | 'balance' | 'rolls' | 'value', number | string>;
  below: boolean;
}

interface RowAcc {
  balance: Decimal;
  rolls: number;
  value: Decimal;
  complete: boolean;
}

@Injectable()
export class StockReadService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly items: ItemRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly balances: BalanceRepository,
    private readonly layers: CostLayerRepository,
    private readonly movements: MovementRepository,
    private readonly rolls: RollRepository,
    private readonly perms: PermissionService,
    private readonly access: AccessService,
    private readonly ctx: RequestContext,
    private readonly engine: StockEngine,
  ) {}

  private scope(keys: readonly string[]): Promise<ScopeContext> {
    return loadScope(this.warehouses, this.perms, this.ctx.userId!, keys);
  }

  // ───────────────────────────── company value per factory ─────────────────────────────

  /**
   * Value of the company's own stock (customer material never counts), per factory, over the
   * warehouses the caller can see AND may see prices for. Rolls: remaining × cost; quantities: layer
   * remaining × cost; unpriced stock adds nothing, and `unpricedItems` counts the items it is in.
   */
  private async factoryValues(sc: ScopeContext) {
    const ids = sc.visible.filter((w) => w.kind !== 'CUSTOMER_MATERIAL').map((w) => w.id);
    const [rolls, layers] = await Promise.all([
      this.rolls.findCompanyValues(ids),
      this.layers.findOpenCompanyValues(ids),
    ]);
    const perFactory = new Map<string, { value: Decimal; unpriced: Set<string> }>();
    const add = (
      warehouseId: string,
      itemId: string,
      qty: Prisma.Decimal,
      cost: Prisma.Decimal | null,
    ) => {
      const w = sc.byId.get(warehouseId)!;
      const e = perFactory.get(w.factoryId) ?? { value: new Decimal(0), unpriced: new Set() };
      if (cost === null) e.unpriced.add(itemId);
      else e.value = e.value.plus(D(qty).mul(D(cost)));
      perFactory.set(w.factoryId, e);
    };
    for (const r of rolls)
      if (sc.priced.has(r.warehouseId))
        add(r.warehouseId, r.itemId, r.remainingLength, r.unitCostEgp);
    for (const l of layers)
      if (sc.priced.has(l.warehouseId)) add(l.warehouseId, l.itemId, l.qtyRemaining, l.unitCostEgp);
    const factories = new Map(sc.visible.map((w) => [w.factoryId, w.factory]));
    return [...factories.values()]
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((f) => {
        const e = perFactory.get(f.id);
        const anyPriced = sc.visible.some((w) => w.factoryId === f.id && sc.priced.has(w.id));
        return make(FactoryValueDto, {
          factoryId: f.id,
          code: f.code,
          nameAr: f.nameAr,
          nameEn: f.nameEn,
          ...(anyPriced
            ? {
                value: money(e?.value ?? new Decimal(0)),
                valueComplete: !e?.unpriced.size,
                unpricedItems: e?.unpriced.size ?? 0,
              }
            : {}),
        });
      });
  }

  // ───────────────────────────── GET /stock ─────────────────────────────

  /** Warehouses a stock query looks at: an explicit one (403 if out of scope), a factory's, or all visible minus customer material. */
  private async chosenWarehouses(
    sc: ScopeContext,
    q: { warehouseId?: string; factoryId?: string },
    key: 'stock.view' | 'rolls.view' = 'stock.view',
  ): Promise<ScopedWarehouse[]> {
    if (q.warehouseId) {
      const w = sc.byId.get(q.warehouseId);
      if (!w) {
        const real = await this.warehouses.findById(q.warehouseId);
        await this.access.require(key, { warehouseId: q.warehouseId, factoryId: real?.factoryId });
        throw notFound('المخزن غير موجود', 'Warehouse not found');
      }
      return [w];
    }
    return sc.visible.filter(
      (w) => w.kind !== 'CUSTOMER_MATERIAL' && (!q.factoryId || w.factoryId === q.factoryId),
    );
  }

  private async stockRows(sc: ScopeContext, q: StockQuery): Promise<StockListRow[]> {
    const whs = await this.chosenWarehouses(sc, q);
    const wIds = whs.map((w) => w.id);
    const customerView = !!q.warehouseId && whs[0]?.kind === 'CUSTOMER_MATERIAL';
    const items = await this.items.findActiveForStock({ categoryId: q.categoryId, search: q.q });
    const ids = items.map((i) => i.id);
    const [balances, rolls, layers, mins] = await Promise.all([
      this.balances.findByItems(ids, wIds, !customerView),
      this.rolls.findAvailableByItems(ids, wIds, !customerView),
      this.layers.findOpenByItems(ids, wIds, !customerView),
      this.items.findMinLevelsInWarehouses(ids, wIds),
    ]);

    const acc = new Map<string, RowAcc>();
    const get = (id: string) =>
      acc.get(id) ??
      acc
        .set(id, { balance: new Decimal(0), rolls: 0, value: new Decimal(0), complete: true })
        .get(id)!;
    for (const b of balances) get(b.itemId).balance = get(b.itemId).balance.plus(D(b.qty));
    const priceIt = (
      itemId: string,
      warehouseId: string,
      ownerId: string | null,
      qty: Prisma.Decimal,
      cost: Prisma.Decimal | null,
      unknown = false,
    ) => {
      if (ownerId || unknown || !sc.priced.has(warehouseId)) return; // customer material and unclassified fabric are not company value; no price scope, no value
      const a = get(itemId);
      if (cost === null) a.complete = false;
      else a.value = a.value.plus(D(qty).mul(D(cost)));
    };
    for (const r of rolls) {
      get(r.itemId).rolls += 1;
      priceIt(
        r.itemId,
        r.warehouseId,
        r.ownerCustomerId,
        r.remainingLength,
        r.unitCostEgp,
        r.ownerUnknown,
      );
    }
    for (const l of layers)
      priceIt(l.itemId, l.warehouseId, l.ownerCustomerId, l.qtyRemaining, l.unitCostEgp);
    const anyPriced = whs.some((w) => sc.priced.has(w.id)) && !customerView;

    const minOf = (itemId: string): Decimal | null => {
      const own = mins.filter((m) => m.itemId === itemId);
      const m =
        (q.warehouseId ? own.find((x) => x.warehouseId === q.warehouseId) : undefined) ??
        own.find((x) => x.warehouseId === null);
      return m ? D(m.minQty) : null;
    };

    // In one warehouse only what it holds, or is expected to hold, is listed.
    const here = q.warehouseId ? items.filter((i) => acc.has(i.id) || minOf(i.id)) : items;
    const rows = here.map((i) => {
      const a = acc.get(i.id) ?? {
        balance: new Decimal(0),
        rolls: 0,
        value: new Decimal(0),
        complete: true,
      };
      const min = minOf(i.id);
      return { item: i, a, min, below: !!min && min.gt(0) && a.balance.lt(min) };
    });

    if (q.groupBy === 'base') {
      const byBase = new Map<string, typeof rows>();
      for (const r of rows) byBase.set(r.item.baseId, [...(byBase.get(r.item.baseId) ?? []), r]);
      return [...byBase.values()].map((list) => {
        const first = list[0].item;
        const mins = list.map((r) => r.min).filter((m): m is Decimal => !!m);
        return {
          kind: 'base' as const,
          dto: make(StockRowDto, {
            kind: 'base',
            baseId: first.baseId,
            code: first.base.code,
            nameAr: first.base.nameAr,
            nameEn: first.base.nameEn,
            origin: first.base.origin,
            category: {
              id: first.base.category.id,
              code: first.base.category.code,
              nameAr: first.base.category.nameAr,
              nameEn: first.base.category.nameEn,
              trackingMode: first.base.category.trackingMode,
            },
            unit: {
              id: first.base.stockUnit.id,
              code: first.base.stockUnit.code,
              nameAr: first.base.stockUnit.nameAr,
              nameEn: first.base.stockUnit.nameEn,
            },
            variants: list.length,
            balance: qty3(sum(list.map((r) => r.a.balance))),
            rollCount: list.reduce((n, r) => n + r.a.rolls, 0),
            minQty: mins.length ? qty3(sum(mins)) : null,
            belowMin: list.some((r) => r.below),
            ...(anyPriced
              ? {
                  value: money(sum(list.map((r) => r.a.value))),
                  valueComplete: list.every((r) => r.a.complete),
                }
              : {}),
          }),
          sort: {
            code: first.base.code,
            name: first.base.nameAr,
            balance: sum(list.map((r) => r.a.balance)).toNumber(),
            rolls: list.reduce((n, r) => n + r.a.rolls, 0),
            value: sum(list.map((r) => r.a.value)).toNumber(),
          },
          below: list.some((r) => r.below),
        };
      });
    }
    return rows.map((r) => ({
      kind: 'item' as const,
      dto: make(StockRowDto, {
        kind: 'item',
        itemId: r.item.id,
        ...itemRef(r.item),
        balance: qty3(r.a.balance),
        rollCount: r.a.rolls,
        minQty: r.min ? qty3(r.min) : null,
        belowMin: r.below,
        ...(anyPriced ? { value: money(r.a.value), valueComplete: r.a.complete } : {}),
      }),
      sort: {
        code: r.item.code,
        name: `${r.item.base.nameAr} ${r.item.variantNameAr}`,
        balance: r.a.balance.toNumber(),
        rolls: r.a.rolls,
        value: r.a.value.toNumber(),
      },
      below: r.below,
    }));
  }

  async stockList(q: StockQuery) {
    const sc = await this.scope(STOCK_KEYS);
    let rows = await this.stockRows(sc, q);
    if (q.belowMin === 'true') rows = rows.filter((r) => r.below);
    const key =
      (['code', 'name', 'balance', 'rolls', 'value'] as const).find((k) => k === q.sort) ?? 'code';
    const dir = q.dir === 'desc' ? -1 : 1;
    rows.sort((a, b) => {
      const x = a.sort[key];
      const y = b.sort[key];
      return (
        (typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y), 'ar', { numeric: true })) * dir
      );
    });
    const { skip, take, page } = pageArgs(q);
    return {
      ...pageResult(
        rows.slice(skip, skip + take).map((r) => r.dto),
        rows.length,
        page,
        take,
      ),
      factoryValues: await this.factoryValues(sc),
    };
  }

  /** What the dashboards need. */
  async summary() {
    const sc = await this.scope(STOCK_KEYS);
    const rows = await this.stockRows(sc, {} as StockQuery);
    const whIds = sc.visible.filter((w) => w.kind !== 'CUSTOMER_MATERIAL').map((w) => w.id);
    const open = await this.rolls.countCompanyStock(whIds);
    return {
      factoryValues: await this.factoryValues(sc),
      belowMinCount: rows.filter((r) => r.below).length,
      openRolls: open.rolls,
      openRollsLength: qty3(D(open.length)),
      warehouses: sc.visible.map(warehouseRef),
    };
  }

  // ───────────────────────────── GET /stock/items/:id ─────────────────────────────

  async stockItem(id: string) {
    const sc = await this.scope(STOCK_KEYS);
    const item = await this.items.findForStock(id);
    if (!item) throw notFound('الصنف غير موجود', 'Item not found');
    const wIds = sc.visible.map((w) => w.id);
    const [balances, rolls, layers, locations, minLevels, moves] = await Promise.all([
      this.balances.findOfItemWithOwner(id, wIds),
      this.rolls.findOpenOfItem(id, wIds),
      this.layers.findOpenByItems([id], wIds, false),
      this.items.findLocationsInWarehouses(id, wIds),
      this.items.findMinLevelsInWarehouses([id], wIds),
      this.movementRows({ itemId: id }, sc, 20, 0),
    ]);
    const perWh = new Map<
      string,
      { qty: Decimal; value: Decimal; complete: boolean; rolls: number; owner: unknown }
    >();
    const keyOf = (w: string, o: string | null) => `${w}|${o ?? ''}`;
    for (const b of balances)
      perWh.set(keyOf(b.warehouseId, b.ownerCustomerId), {
        qty: D(b.qty),
        value: new Decimal(0),
        complete: true,
        rolls: 0,
        owner: b.ownerCustomer,
      });
    const bump = (
      w: string,
      o: string | null,
      f: (e: NonNullable<ReturnType<typeof perWh.get>>) => void,
    ) => {
      const e = perWh.get(keyOf(w, o)) ?? {
        qty: new Decimal(0),
        value: new Decimal(0),
        complete: true,
        rolls: 0,
        owner: null,
      };
      f(e);
      perWh.set(keyOf(w, o), e);
    };
    for (const r of rolls)
      if (r.status === 'AVAILABLE')
        bump(r.warehouseId, r.ownerCustomerId, (e) => {
          e.rolls += 1;
          if (!r.ownerCustomerId) {
            if (r.unitCostEgp === null) e.complete = false;
            else e.value = e.value.plus(D(r.remainingLength).mul(D(r.unitCostEgp)));
          }
        });
    for (const l of layers)
      if (!l.ownerCustomerId)
        bump(l.warehouseId, null, (e) => {
          if (l.unitCostEgp === null) e.complete = false;
          else e.value = e.value.plus(D(l.qtyRemaining).mul(D(l.unitCostEgp)));
        });
    return {
      item: itemRef(item),
      balances: [...perWh.entries()].map(([k, e]) => {
        const w = sc.byId.get(k.split('|')[0])!;
        const priced = sc.priced.has(w.id) && !e.owner;
        return make(WarehouseBalanceDto, {
          warehouseId: w.id,
          factoryId: w.factoryId,
          warehouse: warehouseRef(w),
          ownerCustomer: e.owner,
          qty: qty3(e.qty),
          rollCount: e.rolls,
          ...(priced ? { value: money(e.value), valueComplete: e.complete } : {}),
        });
      }),
      locations: locations.map((l) => ({
        id: l.location.id,
        code: l.location.code,
        nameAr: l.location.nameAr,
        nameEn: l.location.nameEn,
        warehouse: warehouseRef(sc.byId.get(l.location.warehouseId)!),
      })),
      minLevels: minLevels.map((m) => ({ warehouseId: m.warehouseId, minQty: qty3(m.minQty) })),
      openRolls: rolls.map((r) => this.rollDto(r, sc, item)),
      movements: moves.items,
    };
  }

  // ───────────────────────────── rolls ─────────────────────────────

  private rollDto(
    r: RollWithPlace,
    sc: ScopeContext,
    item: ItemWithBase,
    extra: Record<string, unknown> = {},
  ) {
    const w = sc.byId.get(r.warehouseId)!;
    return make(RollDto, {
      id: r.id,
      code: r.code,
      item: itemRef(item),
      itemId: r.itemId,
      warehouse: warehouseRef(w),
      warehouseId: r.warehouseId,
      factoryId: w.factoryId,
      location: r.location
        ? {
            id: r.location.id,
            code: r.location.code,
            nameAr: r.location.nameAr,
            nameEn: r.location.nameEn,
          }
        : null,
      lot: r.lot,
      supplierLength: r.supplierLength ? qty3(r.supplierLength) : null,
      originalLength: qty3(r.originalLength),
      remainingLength: qty3(r.remainingLength),
      isPartial: r.status === 'AVAILABLE' && D(r.remainingLength).lt(D(r.originalLength)),
      status: r.status,
      weightKg: r.weightKg ? qty3(r.weightKg) : null,
      lengthPending: r.lengthPending,
      isRemnant: r.isRemnant,
      remnantAt: r.remnantAt,
      ownerCustomer: r.ownerCustomer,
      ownerUnknown: r.ownerUnknown,
      createdAt: r.createdAt,
      lastMovementAt: r.lastMovementAt,
      ...(r.ownerCustomerId ? {} : { unitCostEgp: r.unitCostEgp ? money(D(r.unitCostEgp)) : null }),
      ...extra,
    });
  }

  /** Unclassified fabric KPI: rolls received without a known owner yet, pending reclassification. */
  async unclassifiedSummary() {
    const sc = await this.scope(STOCK_KEYS);
    const whIds = sc.visible.filter((w) => w.kind !== 'CUSTOMER_MATERIAL').map((w) => w.id);
    const r = await this.rolls.countUnknownOwner(whIds);
    return { rolls: r.rolls, totalLength: qty3(r.length ?? new Decimal(0)) };
  }

  async rollList(q: RollQuery) {
    const sc = await this.scope(['rolls.view']);
    const whs = q.warehouseId || q.factoryId ? await this.chosenRollWarehouses(sc, q) : sc.visible;
    const { skip, take, page } = pageArgs(q);
    const { rows, total } = await this.rolls.findPage(
      {
        warehouseIds: whs.map((w) => w.id),
        itemId: q.itemId,
        status: q.status,
        remnant: q.remnant === undefined ? undefined : q.remnant === 'true',
        lengthPending: q.lengthPending === undefined ? undefined : q.lengthPending === 'true',
        owner: q.owner,
        search: q.q,
        sort: q.sort,
        dir: q.dir,
      },
      { skip, take },
    );
    return pageResult(
      rows.map((r) => this.rollDto(r, sc, r.item)),
      total,
      page,
      take,
    );
  }

  private async chosenRollWarehouses(
    sc: ScopeContext,
    q: { warehouseId?: string; factoryId?: string },
  ) {
    if (q.warehouseId) return this.chosenWarehouses(sc, q, 'rolls.view');
    return sc.visible.filter((w) => w.factoryId === q.factoryId);
  }

  private async rollForRead(sc: ScopeContext, by: { id: string } | { code: string }) {
    const roll = await this.rolls.findDetail(by);
    if (!roll) throw notFound('التوب غير موجود', 'Roll not found');
    if (!sc.byId.has(roll.warehouseId)) {
      const w = await this.warehouses.findById(roll.warehouseId);
      await this.access.require('rolls.view', {
        warehouseId: roll.warehouseId,
        factoryId: w?.factoryId,
      });
    }
    return roll;
  }

  async rollDetail(id: string) {
    const sc = await this.scope(['rolls.view']);
    const roll = await this.rollForRead(sc, { id });
    const movements = await this.movements.findHistoryOfRoll(id);
    const history = movements.map((m) =>
      make(MovementDto, {
        id: m.id.toString(),
        occurredAt: m.occurredAt,
        type: m.movementType,
        qty: qty3(m.qty),
        warehouse: {
          id: m.warehouse.id,
          code: m.warehouse.code,
          nameAr: m.warehouse.nameAr,
          nameEn: m.warehouse.nameEn,
        },
        warehouseId: m.warehouseId,
        factoryId: m.warehouse.factoryId,
        document: {
          id: m.document.id,
          type: m.document.type,
          status: m.document.status,
          docNo: docNoOf(m.document),
        },
        user: userRef(m.createdBy),
        reversesMovementId: m.reversesMovementId?.toString() ?? null,
        ...(m.ownerCustomerId
          ? {}
          : { unitCostEgp: m.unitCostEgp ? money(D(m.unitCostEgp)) : null }),
      }),
    );
    return this.rollDto(roll, sc, roll.item, {
      receiptDocument: roll.receiptDocument
        ? {
            id: roll.receiptDocument.id,
            type: roll.receiptDocument.type,
            docNo: docNoOf(roll.receiptDocument),
          }
        : null,
      history,
    });
  }

  /** The scan box: a code (typed or scanned) to a roll id. */
  async rollByCode(code: string) {
    const sc = await this.scope(['rolls.view']);
    const roll = await this.rollForRead(sc, { code: code.trim().toUpperCase() });
    return { id: roll.id, code: roll.code };
  }

  /** The tape's answer for a roll that came in by weight. Once recorded, only a count changes it. */
  async setLength(id: string, length: string) {
    const roll = await this.rolls.findWithWarehouse(id);
    if (!roll) throw notFound('التوب غير موجود', 'Roll not found');
    await this.access.require('rolls.set_length', {
      warehouseId: roll.warehouseId,
      factoryId: roll.warehouse.factoryId,
    });
    await this.tx.run(() => this.engine.setRollLength({ rollId: id, length, source: 'MEASURED' }));
    return this.rollDetail(id);
  }

  async setRemnant(id: string, on: boolean) {
    const roll = await this.rolls.findWithWarehouse(id);
    if (!roll) throw notFound('التوب غير موجود', 'Roll not found');
    await this.access.require('rolls.mark_remnant', {
      warehouseId: roll.warehouseId,
      factoryId: roll.warehouse.factoryId,
    });
    await this.tx.run(() => this.engine.markRemnant({ rollId: id, on }));
    return this.rollDetail(id);
  }

  // ───────────────────────────── moves ─────────────────────────────

  private async movementRows(q: Partial<MovesQuery>, sc: ScopeContext, take: number, skip: number) {
    const whs =
      q.warehouseId || q.factoryId
        ? await this.chosenWarehouses(sc, { warehouseId: q.warehouseId, factoryId: q.factoryId })
        : sc.visible;
    // The ledger shows customer material only when asked for (a CUSTOMER_MATERIAL warehouse picked).
    const wIds = (
      q.warehouseId
        ? whs
        : whs.filter(
            (w) => w.kind !== 'CUSTOMER_MATERIAL' || !!q.itemId || !!q.rollId || !!q.documentId,
          )
    ).map((w) => w.id);
    const { rows, total } = await this.movements.findPage(
      {
        warehouseIds: wIds,
        itemId: q.itemId,
        documentId: q.documentId,
        rollId: q.rollId,
        type: (q.type as never) || undefined,
        from: q.from ? new Date(q.from) : undefined,
        to: q.to ? new Date(`${q.to.length === 10 ? `${q.to}T23:59:59.999Z` : q.to}`) : undefined,
        search: q.q,
      },
      skip,
      take,
    );
    const items = rows.map((m) => {
      const d = m.document;
      const party = d.customer
        ? { kind: 'customer', ...pick(d.customer) }
        : d.supplier
          ? { kind: 'supplier', ...pick(d.supplier) }
          : d.workshop
            ? { kind: 'workshop', ...pick(d.workshop) }
            : null;
      return make(MovementDto, {
        id: m.id.toString(),
        occurredAt: m.occurredAt,
        type: m.movementType,
        document: { id: d.id, type: d.type, status: d.status, docNo: docNoOf(d) },
        item: itemRef(m.item),
        warehouse: {
          id: m.warehouse.id,
          code: m.warehouse.code,
          nameAr: m.warehouse.nameAr,
          nameEn: m.warehouse.nameEn,
          kind: m.warehouse.kind,
        },
        warehouseId: m.warehouseId,
        factoryId: m.warehouse.factoryId,
        qty: qty3(m.qty),
        unit: {
          code: m.item.base.stockUnit.code,
          nameAr: m.item.base.stockUnit.nameAr,
          nameEn: m.item.base.stockUnit.nameEn,
        },
        party,
        ownerCustomer: m.ownerCustomer,
        rollCode: m.roll?.code ?? null,
        user: userRef(m.createdBy),
        ...(m.ownerCustomerId
          ? {}
          : { unitCostEgp: m.unitCostEgp ? money(D(m.unitCostEgp)) : null }),
      });
    });
    return { items, total };
  }

  async moves(q: MovesQuery) {
    const sc = await this.scope(MOVE_KEYS);
    if (q.export === 'xlsx') return this.exportMoves(q, sc);
    const { skip, take, page } = pageArgs(q);
    const r = await this.movementRows(q, sc, take, skip);
    return pageResult(r.items, r.total, page, take);
  }

  private async exportMoves(q: MovesQuery, sc: ScopeContext) {
    await this.access.require('export.excel');
    const { items } = await this.movementRows(q, sc, 20_000, 0);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Moves', {
      views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
    });
    ws.columns = [
      { header: 'التاريخ / Date', key: 'date', width: 20 },
      { header: 'النوع / Type', key: 'type', width: 18 },
      { header: 'المستند / Document', key: 'doc', width: 16 },
      { header: 'الصنف / Item', key: 'item', width: 36 },
      { header: 'المخزن / Warehouse', key: 'wh', width: 30 },
      { header: 'الكمية / Quantity', key: 'qty', width: 14 },
      { header: 'الوحدة / Unit', key: 'unit', width: 10 },
      { header: 'الطرف / Party', key: 'party', width: 28 },
      { header: 'التوب / Roll', key: 'roll', width: 12 },
      { header: 'المستخدم / User', key: 'user', width: 24 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const m of items as unknown as ExportMove[]) {
      ws.addRow({
        date: m.occurredAt,
        type: m.type,
        doc: m.document.docNo,
        item: `${m.item.nameAr} ${m.item.variantNameAr} / ${m.item.nameEn} ${m.item.variantNameEn} (${m.item.code})`,
        wh: `${m.warehouse.nameAr} / ${m.warehouse.nameEn}`,
        qty: Number(m.qty),
        unit: m.unit.code,
        party: m.party ? `${m.party.nameAr}${m.party.nameEn ? ` / ${m.party.nameEn}` : ''}` : '',
        roll: m.rollCode ?? '',
        user: m.user ? `${m.user.fullNameAr} / ${m.user.fullNameEn}` : '',
      });
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}

interface ExportMove {
  occurredAt: Date;
  type: string;
  document: { docNo: string | null };
  item: {
    nameAr: string;
    variantNameAr: string;
    nameEn: string;
    variantNameEn: string;
    code: string;
  };
  warehouse: { nameAr: string; nameEn: string };
  qty: string;
  unit: { code: string };
  party: { nameAr: string; nameEn: string | null } | null;
  rollCode: string | null;
  user: { fullNameAr: string; fullNameEn: string } | null;
}

const pick = (p: { id: string; nameAr: string; nameEn: string | null }) => ({
  id: p.id,
  nameAr: p.nameAr,
  nameEn: p.nameEn,
});
