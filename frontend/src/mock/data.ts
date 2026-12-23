/**
 * Mock data for the design-system pages. It is the prototype's SEED (docs/design/mock/seed.json),
 * typed and with small helpers. The real data replaces it in the sprint that builds each module.
 */
import seed from './seed.json';
import type { ItemKind } from '../components/item-cell';
import { S } from '../i18n';
import type { Bi } from '../i18n';
import { ENof, L, localizeProp, orig } from './en';

export interface MockItem { code: string; base: string; variant: string; hex: string; min: number; locs: Record<string, string> }
export interface MockBase { id: string; name: string; cat: string; origin: string; unit: string; buyUnit: string; factor: number; spec: string; cost: number }
export interface MockWarehouse { id: string; f: string; kind: string; name: string }
export interface MockRoll { id: string; code: string; wh: string; lot: string; sup: number; len: number; rem: number; at: number; rc?: string; cost?: number }
export interface MockReceiptLine { code: string; kind: 'roll' | 'qty'; rolls?: { id: string; lot: string; sup: number; act: number }[]; inv?: number; act?: number }
export interface MockReceipt { id: string; no: number; f: string; wh: string; supplier?: string; inv?: string; po?: string; at: number; by: string; lines: MockReceiptLine[]; status?: string }
export interface MockSale { id: string; no: number; f: string; wh: string; customer: string; ctype: string; by: string; at: number; lines: { code: string; kind: string; n?: number; qty?: number; price: number }[]; status: string; gateNo?: number; done?: { at: number; driver: string; vehicle: string; rolls: { id: string; m: number }[] } }
export interface MockTransfer { id: string; no: number; f: string; from: string; to: string; reason: string; by: string; at: number; status: string; lines: { code: string; kind: string; rolls?: { id: string; m: number }[]; qty?: number }[] }
export interface MockCount { id: string; no: number; f: string; wh: string; cat: string; by: string; at: number; status: string; lines: { code: string; kind: string; sys: number; cnt: number }[] }
export interface MockJob { id: string; no: number; f: string; ws: string; order: string; desc: string; qty: number; by: string; at: number; rets: { qty: number; at: number; by: string }[]; status: string }

const s = seed as unknown as {
  catalog: { factories: { id: string; name: string }[]; warehouses: MockWarehouse[]; bases: MockBase[]; items: MockItem[] };
  stock: { byWh: Record<string, Record<string, number>>; cost: Record<string, number> };
  rolls: { rolls: Record<string, MockRoll> };
  parties: { customers: Record<string, { id: string; name: string; type: string; phone: string }>; suppliers: Record<string, { id: string; name: string; country: string; cur: string }> };
  receipts: Record<string, MockReceipt>;
  sales: Record<string, MockSale>;
  transfers: Record<string, MockTransfer>;
  counts: Record<string, MockCount>;
  jobs: Record<string, MockJob>;
};

s.catalog.factories.forEach((x) => localizeProp(x, 'name'));
s.catalog.warehouses.forEach((x) => localizeProp(x, 'name'));
s.catalog.bases.forEach((x) => localizeProp(x, 'name'));
s.catalog.items.forEach((x) => localizeProp(x, 'variant'));
Object.values(s.parties.customers).forEach((x) => localizeProp(x, 'name'));
Object.values(s.parties.suppliers).forEach((x) => localizeProp(x, 'name'));
export const factories = s.catalog.factories;
export const warehouses = s.catalog.warehouses;
export const bases = s.catalog.bases;
export const items = s.catalog.items;
export const rolls = Object.values(s.rolls.rolls);
export const receipts = Object.values(s.receipts);
export const sales = Object.values(s.sales);
export const transfers = Object.values(s.transfers);
export const counts = Object.values(s.counts);
export const jobs = Object.values(s.jobs);
export const customers = Object.values(s.parties.customers);
export const suppliers = Object.values(s.parties.suppliers);
export const stockByWh = s.stock.byWh;
export const unitCost = s.stock.cost;

export const CATEGORIES: Record<string, { name: string; kind: ItemKind; roll: boolean }> = {
  fab: { name: 'أقمشة', kind: 'fabric', roll: true },
  lin: { name: 'بطانات', kind: 'lining', roll: true },
  btn: { name: 'زراير', kind: 'button', roll: false },
  thr: { name: 'خيوط', kind: 'thread', roll: false },
  zip: { name: 'سوست', kind: 'zipper', roll: false },
  int: { name: 'حشو وفازلين', kind: 'padding', roll: false },
  pak: { name: 'تغليف', kind: 'packing', roll: false },
  fin: { name: 'منتج تام', kind: 'finished', roll: false },
};

export const WORKSHOPS: Record<string, { name: string; job: string }> = {
  w1: { name: 'ورشة النصر للتطريز', job: 'تطريز' },
  w2: { name: 'مكوى الأمانة', job: 'كي' },
};
export const CURRENCY_NAMES: Record<string, string> = { USD: 'دولار', CNY: 'يوان', TRY: 'ليرة تركي', EGP: 'جنيه' };
for (const k of Object.keys(CATEGORIES)) localizeProp(CATEGORIES[k], 'name');
for (const k of Object.keys(WORKSHOPS)) {
  localizeProp(WORKSHOPS[k], 'name');
  localizeProp(WORKSHOPS[k], 'job');
}
for (const k of Object.keys(CURRENCY_NAMES)) localizeProp(CURRENCY_NAMES, k);
export const MOCK_TASKS_NOTE = 'mock';

const itemMap = new Map(items.map((i) => [i.code, i]));
const baseMap = new Map(bases.map((b) => [b.id, b]));
export const itemOf = (code: string) => itemMap.get(code);
export const baseOf = (code: string) => baseMap.get(itemOf(code)?.base ?? '');
export const itemName = (code: string) => `${baseOf(code)?.name ?? ''} ${itemOf(code)?.variant ?? code}`.trim();
/** Names for printed paper: Arabic and English, whatever the UI language is. */
export const itemNameBi = (code: string): Bi => {
  const b = baseOf(code);
  const i = itemOf(code);
  const base = b ? orig(b, 'name') : '';
  const variant = i ? orig(i, 'variant') : code;
  return { ar: `${base} ${variant}`.trim(), en: `${ENof(base)} ${ENof(variant)}`.trim() };
};
export const factoryBi = (id: string): Bi => {
  const f = factories.find((x) => x.id === id);
  const ar = f ? orig(f, 'name') : id;
  return { ar, en: ENof(ar) };
};
export const whBi = (id: string): Bi => {
  const w = whOf(id);
  const ar = w ? orig(w, 'name') : id;
  return { ar, en: ENof(ar) };
};
export const strBi = (ar: string): Bi => ({ ar, en: ENof(ar) });
export const itemKind = (code: string): ItemKind => CATEGORIES[baseOf(code)?.cat ?? 'pak'].kind;
export const itemHex = (code: string) => itemOf(code)?.hex ?? '#999999';
export const whOf = (id: string) => warehouses.find((w) => w.id === id);
export const factoryName = (id: string) => factories.find((f) => f.id === id)?.name ?? id;
export const whFull = (id: string) => `${whOf(id)?.name ?? id}${S.lang.listSep} ${factoryName(whOf(id)?.f ?? '')}`;

export const KIND_NAME: Record<string, string> = { fab: 'أقمشة', acc: 'إكسسوار', wip: 'تحت التشغيل', fin: 'منتج تام', cust: 'خامات عملاء' };
for (const k of Object.keys(KIND_NAME)) localizeProp(KIND_NAME, k);
export const KIND_TONE: Record<string, 'navy' | 'tape' | 'ok' | 'muted'> = { fab: 'navy', acc: 'tape', wip: 'muted', fin: 'ok', cust: 'muted' };

/** Total balance of an item across warehouses (optionally one factory). */
export function balanceOf(code: string, factory?: string): number {
  let t = 0;
  for (const [wh, m] of Object.entries(stockByWh)) {
    if (factory && whOf(wh)?.f !== factory) continue;
    t += m[code] ?? 0;
  }
  return t;
}

export interface MockTask { id: string; icon: 'diff' | 'count' | 'transfer' | 'sale' | 'price' | 'deliver' | 'confirm'; title: string; place: string; at: number; value?: number; doc: string }

/** What is waiting for someone, derived from the mock documents. A function: titles follow the UI language. */
export const buildTasks = (): MockTask[] => {
  const m = S.ds.m;
  return [
    ...receipts.filter((r) => r.status === 'diff').map((r) => ({ id: r.id, icon: 'diff' as const, title: m.taskShortage(L(r.supplier ?? '')), place: whFull(r.wh), at: r.at, doc: `/approvals` })),
    ...counts.filter((c) => c.status === 'review').map((c) => ({ id: c.id, icon: 'count' as const, title: m.taskCount(whOf(c.wh)?.name ?? ''), place: factoryName(c.f), at: c.at, doc: '/approvals' })),
    ...transfers.filter((t) => t.status === 'pending').map((t) => ({ id: t.id, icon: 'transfer' as const, title: m.taskTransfer(whOf(t.from)?.name ?? '', whOf(t.to)?.name ?? ''), place: `${factoryName(whOf(t.from)?.f ?? '')} ${m.to2} ${factoryName(whOf(t.to)?.f ?? '')}`, at: t.at, doc: '/approvals' })),
    ...sales.filter((x) => x.status === 'pending').map((x) => ({ id: x.id, icon: 'sale' as const, title: m.taskSale(L(x.customer)), place: whFull(x.wh), at: x.at, value: x.lines.reduce((a, l) => a + (l.n ?? l.qty ?? 0) * l.price, 0), doc: '/approvals' })),
  ].sort((a, b) => a.at - b.at);
};
const taskCount = buildTasks().length;

export const mockBadges: Record<string, number> = { dash: taskCount, approvals: taskCount, pricing: 3, deliveries: 1, transfers: 1 };


/** Balance of one item in one warehouse. */
export const stockByWhOf = (wh: string, code: string) => stockByWh[wh]?.[code] ?? 0;
