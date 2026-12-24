import { sizesText } from './invoice-print';

const line = (parentItemId: string | null, size: string | null, qtyActual: number) => ({
  qtyActual,
  item: { parentItemId, size },
});

describe('sizesText', () => {
  it('lists the sizes of the model in order, and only that model', () => {
    const issued = [line('a', '50', 6), line('a', '48', 4), line('b', '52', 1), line('a', '50', 1)];
    expect(sizesText('a', issued)).toBe('مقاسات 48 (4)، 50 (7)');
  });
  it('says nothing for goods without sizes', () => {
    expect(sizesText('a', [line(null, null, 10)])).toBeNull();
  });
});
