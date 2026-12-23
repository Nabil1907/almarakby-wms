import { ConflictException } from '@nestjs/common';
import { categoryClass, WAREHOUSE_KINDS_FOR_CLASS } from '../../common/enums';
import {
  assertLive,
  assertPlacement,
  cost,
  keyOf,
  positive,
  cmpKey,
  type DocInfo,
  type ItemInfo,
  type WarehouseInfo,
} from './stock-support';

const item = (cls: ItemInfo['cls']): ItemInfo => ({
  id: 'i',
  code: 'X-01',
  nameAr: 'صنف',
  nameEn: 'Item',
  tracking: cls === 'FABRIC' ? 'ROLL' : 'QUANTITY',
  cls,
});
const wh = (kind: string, liveFrom: Date | null = null): WarehouseInfo => ({
  id: 'w',
  code: 'W',
  nameAr: 'مخزن',
  nameEn: 'Warehouse',
  kind,
  factoryId: 'f',
  liveFrom,
  isDamaged: false,
});
const doc = (type: string, postedAt: Date | null = null): DocInfo => ({
  id: 'd',
  type,
  factoryId: 'f',
  postedAt,
});
const code = (fn: () => void) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ConflictException);
    return ((e as ConflictException).getResponse() as { code: string }).code;
  }
  return null;
};

describe('categoryClass', () => {
  it.each([
    ['FABRIC', 'ROLL', 'FABRIC'],
    ['LINING', 'ROLL', 'FABRIC'],
    ['BUTTON', 'QUANTITY', 'ACCESSORY'],
    ['THREAD', 'QUANTITY', 'ACCESSORY'],
    ['ZIPPER', 'QUANTITY', 'ACCESSORY'],
    ['PADDING', 'QUANTITY', 'ACCESSORY'],
    ['PACKING', 'QUANTITY', 'ACCESSORY'],
    ['FINISHED', 'QUANTITY', 'FINISHED'],
    ['NEWROLL', 'ROLL', 'FABRIC'],
    ['NEWQTY', 'QUANTITY', 'ACCESSORY'],
  ] as const)('%s (%s) → %s', (c, mode, cls) => expect(categoryClass(c, mode)).toBe(cls));
  it('the kind map matches the spec', () => {
    expect(WAREHOUSE_KINDS_FOR_CLASS).toEqual({
      FABRIC: ['FABRIC', 'WIP', 'CUSTOMER_MATERIAL'],
      ACCESSORY: ['ACCESSORY', 'WIP', 'CUSTOMER_MATERIAL'],
      FINISHED: ['FINISHED', 'SHOWROOM', 'WIP'],
    });
  });
});

describe('assertPlacement', () => {
  it('kind rule', () => {
    expect(code(() => assertPlacement(item('FABRIC'), wh('FABRIC'), null))).toBeNull();
    expect(code(() => assertPlacement(item('FABRIC'), wh('ACCESSORY'), null))).toBe(
      'WAREHOUSE_KIND_MISMATCH',
    );
    expect(code(() => assertPlacement(item('FINISHED'), wh('SHOWROOM'), null))).toBeNull();
    expect(code(() => assertPlacement(item('FINISHED'), wh('FABRIC'), null))).toBe(
      'WAREHOUSE_KIND_MISMATCH',
    );
  });
  it('customer material rule', () => {
    expect(code(() => assertPlacement(item('FABRIC'), wh('CUSTOMER_MATERIAL'), 'c'))).toBeNull();
    expect(code(() => assertPlacement(item('FABRIC'), wh('WIP'), 'c'))).toBeNull();
    expect(code(() => assertPlacement(item('FABRIC'), wh('FABRIC'), 'c'))).toBe(
      'CUSTOMER_MATERIAL_PLACEMENT',
    );
    expect(code(() => assertPlacement(item('FABRIC'), wh('CUSTOMER_MATERIAL'), null))).toBe(
      'CUSTOMER_MATERIAL_PLACEMENT',
    );
  });
});

describe('assertLive', () => {
  const now = new Date('2026-06-01T00:00:00Z');
  const past = new Date('2026-01-01T00:00:00Z');
  const future = new Date('2026-12-01T00:00:00Z');
  it('normal documents need liveFrom in the past', () => {
    expect(code(() => assertLive(doc('RECEIPT'), wh('FABRIC', past), false, now))).toBeNull();
    expect(code(() => assertLive(doc('RECEIPT'), wh('FABRIC', future), false, now))).toBe(
      'WAREHOUSE_NOT_LIVE',
    );
    expect(code(() => assertLive(doc('RECEIPT'), wh('FABRIC', null), false, now))).toBe(
      'WAREHOUSE_NOT_LIVE',
    );
  });
  it('opening balances need liveFrom in the future or unset', () => {
    expect(
      code(() => assertLive(doc('OPENING_BALANCE'), wh('FABRIC', future), true, now)),
    ).toBeNull();
    expect(
      code(() => assertLive(doc('OPENING_BALANCE'), wh('FABRIC', null), true, now)),
    ).toBeNull();
    expect(code(() => assertLive(doc('OPENING_BALANCE'), wh('FABRIC', past), true, now))).toBe(
      'OPENING_AFTER_LIVE',
    );
  });
  it('uses the document postedAt when set', () => {
    expect(
      code(() =>
        assertLive(
          doc('RECEIPT', new Date('2026-12-02T00:00:00Z')),
          wh('FABRIC', future),
          false,
          now,
        ),
      ),
    ).toBeNull();
  });
});

describe('inputs', () => {
  it('positive: > 0 and at most 3 decimals', () => {
    expect(positive('10.125', 'x', 'x').toString()).toBe('10.125');
    expect(() => positive(0, 'x', 'x')).toThrow();
    expect(() => positive(-1, 'x', 'x')).toThrow();
    expect(() => positive('1.0001', 'x', 'x')).toThrow();
    expect(() => positive('abc', 'x', 'x')).toThrow();
  });
  it('cost: null passes, 2 decimals at most, never negative', () => {
    expect(cost(null)).toBeNull();
    expect(cost('5.25')?.toString()).toBe('5.25');
    expect(() => cost('5.255')).toThrow();
    expect(() => cost(-1)).toThrow();
  });
  it('balance keys sort deterministically (the lock order)', () => {
    const a = { itemId: 'a', warehouseId: 'w2', ownerCustomerId: null };
    const b = { itemId: 'a', warehouseId: 'w1', ownerCustomerId: 'c' };
    const c = { itemId: 'b', warehouseId: 'w1', ownerCustomerId: null };
    expect([c, a, b].sort(cmpKey).map(keyOf)).toEqual([b, a, c].map(keyOf));
  });
});
