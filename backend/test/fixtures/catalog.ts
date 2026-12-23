import type { PrismaClient } from '@prisma/client';
import { buildSearchText } from '../../src/common/arabic-search';
import { EN } from './english';

interface BaseDef {
  code: string;
  nameAr: string;
  category: string;
  origin: string;
  spec?: string;
  stockUnit: string;
  purchaseUnit: string;
  purchaseFactor: number;
  /** Company-wide minimum level of each variant. */
  minQty: number;
  variants: { code: string; variantNameAr: string; colorHex?: string }[];
}

const BASES: BaseDef[] = [
  {
    code: 'TW',
    nameAr: 'صوف تركي',
    category: 'FABRIC',
    origin: 'تركيا',
    spec: 'صوف 100% - 280 جم',
    stockUnit: 'M',
    purchaseUnit: 'M',
    purchaseFactor: 1,
    minQty: 100,
    variants: [
      { code: 'TW-01', variantNameAr: 'كحلي', colorHex: '#1F2A44' },
      { code: 'TW-02', variantNameAr: 'رمادي فحمي', colorHex: '#36454F' },
      { code: 'TW-03', variantNameAr: 'أسود', colorHex: '#111111' },
    ],
  },
  {
    code: 'PV',
    nameAr: 'بوليستر فيسكوز صيني',
    category: 'FABRIC',
    origin: 'الصين',
    spec: 'بوليستر/فيسكوز 70/30',
    stockUnit: 'YD',
    purchaseUnit: 'YD',
    purchaseFactor: 1,
    minQty: 200,
    variants: [
      { code: 'PV-01', variantNameAr: 'كحلي', colorHex: '#1F2A44' },
      { code: 'PV-02', variantNameAr: 'رمادي', colorHex: '#808080' },
      { code: 'PV-03', variantNameAr: 'أسود', colorHex: '#111111' },
    ],
  },
  {
    code: 'LS',
    nameAr: 'بطانة ساتان صيني',
    category: 'LINING',
    origin: 'الصين',
    stockUnit: 'M',
    purchaseUnit: 'M',
    purchaseFactor: 1,
    minQty: 150,
    variants: [
      { code: 'LS-01', variantNameAr: 'أسود', colorHex: '#111111' },
      { code: 'LS-02', variantNameAr: 'كحلي', colorHex: '#1F2A44' },
      { code: 'LS-03', variantNameAr: 'رمادي', colorHex: '#808080' },
    ],
  },
  {
    code: 'BH',
    nameAr: 'زرار جاكيت قرن',
    category: 'BUTTON',
    origin: 'الصين',
    spec: 'مقاس 28 ملم',
    stockUnit: 'PC',
    purchaseUnit: 'GROSS',
    purchaseFactor: 144,
    minQty: 1000,
    variants: [
      { code: 'BH-01', variantNameAr: 'بني', colorHex: '#5C3A21' },
      { code: 'BH-02', variantNameAr: 'أسود', colorHex: '#111111' },
    ],
  },
  {
    code: 'TH',
    nameAr: 'خيط بوليستر',
    category: 'THREAD',
    origin: 'الصين',
    stockUnit: 'SPOOL',
    purchaseUnit: 'CTN',
    purchaseFactor: 24,
    minQty: 50,
    variants: [
      { code: 'TH-01', variantNameAr: 'أسود', colorHex: '#111111' },
      { code: 'TH-02', variantNameAr: 'كحلي', colorHex: '#1F2A44' },
      { code: 'TH-03', variantNameAr: 'رمادي', colorHex: '#808080' },
    ],
  },
  {
    code: 'SC',
    nameAr: 'بدلة كلاسيك',
    category: 'FINISHED',
    origin: 'مصر',
    stockUnit: 'PC',
    purchaseUnit: 'PC',
    purchaseFactor: 1,
    minQty: 20,
    variants: [
      { code: 'SC-50', variantNameAr: 'مقاس 50' },
      { code: 'SC-52', variantNameAr: 'مقاس 52' },
    ],
  },
];

export async function seedCatalog(prisma: PrismaClient): Promise<void> {
  const categoryId = Object.fromEntries(
    (await prisma.category.findMany()).map((c) => [c.code, c.id]),
  );
  const unitId = Object.fromEntries((await prisma.unit.findMany()).map((u) => [u.code, u.id]));

  for (const b of BASES) {
    const baseEn = EN.bases[b.code as keyof typeof EN.bases];
    const data = {
      nameAr: b.nameAr,
      nameEn: baseEn,
      categoryId: categoryId[b.category],
      origin: b.origin,
      spec: b.spec ?? null,
      stockUnitId: unitId[b.stockUnit],
      purchaseUnitId: unitId[b.purchaseUnit],
      purchaseFactor: b.purchaseFactor,
      searchText: buildSearchText(b.nameAr, baseEn, b.code),
    };
    const base = await prisma.itemBase.upsert({
      where: { code: b.code },
      update: data,
      create: { code: b.code, ...data },
    });
    for (const v of b.variants) {
      const variantEn = EN.items[v.code as keyof typeof EN.items];
      const searchText = buildSearchText(b.nameAr, baseEn, v.variantNameAr, variantEn, v.code);
      const item = await prisma.item.upsert({
        where: { code: v.code },
        update: {
          baseId: base.id,
          variantNameAr: v.variantNameAr,
          variantNameEn: variantEn,
          colorHex: v.colorHex ?? null,
          searchText,
        },
        create: {
          code: v.code,
          baseId: base.id,
          variantNameAr: v.variantNameAr,
          variantNameEn: variantEn,
          colorHex: v.colorHex ?? null,
          searchText,
        },
      });
      // (item, warehouse) is NULLS NOT DISTINCT, which Prisma cannot upsert: find, then create.
      // Only created, never overwritten, so a minimum an admin changed survives a re-seed.
      const level = await prisma.itemMinLevel.findFirst({
        where: { itemId: item.id, warehouseId: null },
      });
      if (!level)
        await prisma.itemMinLevel.create({
          data: { itemId: item.id, warehouseId: null, minQty: b.minQty },
        });
    }
  }
}
