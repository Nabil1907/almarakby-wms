import { Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import { categoryClass, WAREHOUSE_KINDS_FOR_CLASS, type ItemClass } from '../../common/enums';
import { badRequest, conflict, notFound } from '../../common/errors';
import type { BalanceKey, Dec } from './stock.types';

export type Tx = Prisma.TransactionClient;

export const D = (v: Dec | { toString(): string }): Decimal => new Decimal(v.toString());
export const keyOf = (k: BalanceKey) => `${k.itemId}|${k.warehouseId}|${k.ownerCustomerId ?? ''}`;
export const cmpKey = (a: BalanceKey, b: BalanceKey) => {
  const x = keyOf(a);
  const y = keyOf(b);
  return x < y ? -1 : x > y ? 1 : 0;
};
export const fmtQty = (d: Decimal) => d.toFixed(3);
export const fmtCost = (d: Decimal) => d.toFixed(2);

export interface ItemInfo {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  tracking: 'ROLL' | 'QUANTITY';
  cls: ItemClass;
}
export interface WarehouseInfo {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  kind: string;
  factoryId: string;
  liveFrom: Date | null;
}
export interface DocInfo {
  id: string;
  type: string;
  factoryId: string;
  postedAt: Date | null;
}

/** Per-call cache so an engine call reads each item / warehouse / document once. */
export class Lookups {
  private items = new Map<string, ItemInfo>();
  private whs = new Map<string, WarehouseInfo>();
  constructor(private readonly tx: Tx) {}

  async item(id: string): Promise<ItemInfo> {
    const hit = this.items.get(id);
    if (hit) return hit;
    const i = await this.tx.item.findUnique({ where: { id }, include: { base: { include: { category: true } } } });
    if (!i) throw notFound('الصنف غير موجود', 'Item not found');
    const info: ItemInfo = {
      id: i.id,
      code: i.code,
      nameAr: `${i.base.nameAr} ${i.variantNameAr}`,
      nameEn: `${i.base.nameEn} ${i.variantNameEn}`,
      tracking: i.base.category.trackingMode,
      cls: categoryClass(i.base.category.code, i.base.category.trackingMode),
    };
    this.items.set(id, info);
    return info;
  }

  async warehouse(id: string): Promise<WarehouseInfo> {
    const hit = this.whs.get(id);
    if (hit) return hit;
    const w = await this.tx.warehouse.findUnique({ where: { id } });
    if (!w) throw notFound('المخزن غير موجود', 'Warehouse not found');
    const info: WarehouseInfo = { id: w.id, code: w.code, nameAr: w.nameAr, nameEn: w.nameEn, kind: w.kind, factoryId: w.factoryId, liveFrom: w.liveFrom };
    this.whs.set(id, info);
    return info;
  }

  async document(id: string): Promise<DocInfo> {
    const d = await this.tx.document.findUnique({ where: { id }, select: { id: true, type: true, factoryId: true, postedAt: true } });
    if (!d) throw notFound('المستند غير موجود', 'Document not found');
    return d;
  }
}

const where = (i: ItemInfo, w: WarehouseInfo) => ({
  details: { itemId: i.id, itemCode: i.code, warehouseId: w.id, warehouseCode: w.code },
  ar: `الصنف ${i.nameAr} في ${w.nameAr}`,
  en: `item ${i.nameEn} in ${w.nameEn}`,
});

/** 409 with Arabic and English text naming the item and the warehouse. */
export function stockError(code: string, i: ItemInfo, w: WarehouseInfo, ar: string, en: string, extra: object = {}) {
  const at = where(i, w);
  return conflict(code, `${ar}: ${at.ar}`, { ...at.details, ...extra }, `${en}: ${at.en}`);
}

export function insufficient(i: ItemInfo, w: WarehouseInfo, requested: Decimal, available: Decimal) {
  return stockError(
    'INSUFFICIENT_STOCK',
    i,
    w,
    `الرصيد غير كافٍ (المطلوب ${requested.toString()}، المتاح ${available.toString()})`,
    `Insufficient stock (requested ${requested.toString()}, available ${available.toString()})`,
    { requested: requested.toString(), available: available.toString() },
  );
}

/** The customer-material and warehouse-kind rules. */
export function assertPlacement(i: ItemInfo, w: WarehouseInfo, owner: string | null) {
  if (!(WAREHOUSE_KINDS_FOR_CLASS[i.cls] as readonly string[]).includes(w.kind))
    throw stockError('WAREHOUSE_KIND_MISMATCH', i, w, 'نوع المخزن لا يقبل هذا الصنف', 'The warehouse kind does not accept this item', { kind: w.kind });
  if (owner && w.kind !== 'CUSTOMER_MATERIAL' && w.kind !== 'WIP')
    throw stockError('CUSTOMER_MATERIAL_PLACEMENT', i, w, 'خامة العميل لا تدخل إلا مخزن خامات العملاء أو التشغيل', 'Customer material can only go into a customer-material or WIP warehouse');
  if (!owner && w.kind === 'CUSTOMER_MATERIAL')
    throw stockError('CUSTOMER_MATERIAL_PLACEMENT', i, w, 'مخزن خامات العملاء لا يقبل مخزون الشركة', 'A customer-material warehouse cannot hold company stock');
}

/**
 * The live-date rule. Opening balances post before the warehouse's `liveFrom` and never after it;
 * every other document posts only after it. `liveFrom = null` means "not live yet": only opening balances.
 * The posting instant is the document's `postedAt` when set, else `now`.
 */
export function assertLive(doc: DocInfo, w: WarehouseInfo, opening: boolean, now: Date) {
  const at = doc.postedAt ?? now;
  if (opening) {
    if (w.liveFrom && at >= w.liveFrom)
      throw conflict(
        'OPENING_AFTER_LIVE',
        `المخزن ${w.nameAr} بدأ التشغيل، ولا يمكن ترحيل رصيد افتتاحي بعد ذلك`,
        { warehouseId: w.id, liveFrom: w.liveFrom },
        `Warehouse ${w.nameEn} is live; an opening balance cannot post any more`,
      );
  } else if (!w.liveFrom || at < w.liveFrom) {
    throw conflict(
      'WAREHOUSE_NOT_LIVE',
      `المخزن ${w.nameAr} لم يبدأ التشغيل بعد، والمستندات العادية لا تُرحّل قبل ذلك`,
      { warehouseId: w.id, liveFrom: w.liveFrom },
      `Warehouse ${w.nameEn} is not live yet; normal documents cannot post`,
    );
  }
}

export function positive(v: Dec, what: string, whatEn: string, dp = 3): Decimal {
  const d = D(v);
  if (!d.isFinite() || d.lte(0)) throw badRequest('INVALID_QTY', `${what} يجب أن تكون أكبر من صفر`, undefined, `${whatEn} must be greater than zero`);
  if (d.decimalPlaces() > dp) throw badRequest('INVALID_QTY', `${what}: ${dp} خانات عشرية كحد أقصى`, undefined, `${whatEn}: at most ${dp} decimal places`);
  return d;
}

export function cost(v: Dec | null | undefined): Decimal | null {
  if (v === null || v === undefined) return null;
  const d = D(v);
  if (!d.isFinite() || d.lt(0) || d.decimalPlaces() > 2) throw badRequest('INVALID_COST', 'التكلفة غير صالحة (رقم غير سالب بخانتين عشريتين)', undefined, 'Invalid cost (a non-negative number with at most 2 decimals)');
  return d;
}

export interface LockedBalance {
  id: string;
  qty: Decimal;
}

/**
 * Locks (creating when missing) the balance rows, in key order. Always the FIRST lock of an engine call;
 * then layers (per key, oldest first), then rolls (by code): one global order, so no deadlock.
 */
export async function lockBalances(tx: Tx, keys: BalanceKey[]): Promise<Map<string, LockedBalance>> {
  const uniq = new Map(keys.map((k) => [keyOf(k), k]));
  const out = new Map<string, LockedBalance>();
  for (const k of [...uniq.values()].sort(cmpKey)) {
    await tx.$executeRaw`
      INSERT INTO stock_balances (id, item_id, warehouse_id, owner_customer_id, qty, updated_at)
      VALUES (gen_random_uuid(), ${k.itemId}::uuid, ${k.warehouseId}::uuid, ${k.ownerCustomerId}::uuid, 0, now())
      ON CONFLICT ON CONSTRAINT stock_balances_item_wh_owner_key DO NOTHING`;
    const rows = await tx.$queryRaw<{ id: string; qty: Prisma.Decimal }[]>`
      SELECT id, qty FROM stock_balances
      WHERE item_id = ${k.itemId}::uuid AND warehouse_id = ${k.warehouseId}::uuid
        AND owner_customer_id IS NOT DISTINCT FROM ${k.ownerCustomerId}::uuid
      FOR UPDATE`;
    out.set(keyOf(k), { id: rows[0].id, qty: D(rows[0].qty) });
  }
  return out;
}

export async function flushBalances(tx: Tx, balances: Map<string, LockedBalance>, before: Map<string, string>) {
  for (const [k, b] of balances) {
    if (before.get(k) === b.qty.toString()) continue;
    await tx.stockBalance.update({ where: { id: b.id }, data: { qty: fmtQty(b.qty) } });
  }
}

export const snapshotBalances = (b: Map<string, LockedBalance>) => new Map([...b].map(([k, v]) => [k, v.qty.toString()]));

/** Open layers of a key, oldest first, locked. */
export async function lockLayers(tx: Tx, k: BalanceKey) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM cost_layers
    WHERE item_id = ${k.itemId}::uuid AND warehouse_id = ${k.warehouseId}::uuid
      AND owner_customer_id IS NOT DISTINCT FROM ${k.ownerCustomerId}::uuid AND qty_remaining > 0
    ORDER BY created_at, source_movement_id, id
    FOR UPDATE`;
  if (rows.length === 0) return [];
  return tx.costLayer.findMany({
    where: { id: { in: rows.map((r) => r.id) } },
    orderBy: [{ createdAt: 'asc' }, { sourceMovementId: 'asc' }, { id: 'asc' }],
  });
}

/** Locks rolls in code order and returns them. */
export async function lockRolls(tx: Tx, ids: string[]) {
  if (ids.length === 0) return new Map<string, Awaited<ReturnType<Tx['roll']['findMany']>>[number]>();
  await tx.$queryRaw`SELECT id FROM rolls WHERE id = ANY(${ids}::uuid[]) ORDER BY code FOR UPDATE`;
  const rolls = await tx.roll.findMany({ where: { id: { in: ids } } });
  return new Map(rolls.map((r) => [r.id, r]));
}

export async function nextRollCodes(tx: Tx, n: number): Promise<string[]> {
  const rows = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('roll_code_seq') AS n FROM generate_series(1, ${n}::int) ORDER BY 1`;
  return rows.map((r) => `T-${String(r.n).padStart(6, '0')}`);
}
