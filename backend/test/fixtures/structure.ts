import { WarehouseKind, type PrismaClient } from '@prisma/client';
import { buildSearchText } from '../../src/common/arabic-search';
import { EN } from './english';

/** Two factories, their warehouses, and five locations in each fabric and accessory warehouse. */
const FACTORIES = [
  {
    code: 'F1',
    nameAr: 'مصنع الوراق',
    nameEnOverride: 'Warraq Factory',
    printHeaderAr: 'المراكبي للملابس الجاهزة - مصنع الوراق',
    seriesPrefix: 'S',
  },
  {
    code: 'F2',
    nameAr: 'مصنع شبرا',
    nameEnOverride: 'Shubra Factory',
    printHeaderAr: 'المراكبي للملابس الجاهزة - مصنع شبرا',
    seriesPrefix: '',
  },
];

const WAREHOUSES: {
  suffix: string;
  nameAr: string;
  kind: WarehouseKind;
  onlyFactories?: string[];
  /** Per-factory name override (the WIP warehouse is named after that factory's cutting floor). */
  nameArByFactory?: Record<string, string>;
  nameEnByFactory?: Record<string, string>;
}[] = [
  { suffix: 'FAB', nameAr: 'مخزن الأقمشة', kind: 'FABRIC' },
  { suffix: 'ACC', nameAr: 'مخزن الإكسسوار والخامات', kind: 'ACCESSORY' },
  {
    suffix: 'WIP',
    nameAr: 'مخزن تحت التشغيل',
    kind: 'WIP',
    nameArByFactory: { F1: 'القص الوراق', F2: 'القص شبرا' },
    nameEnByFactory: { F1: 'Warraq Cutting', F2: 'Shubra Cutting' },
  },
  { suffix: 'FIN', nameAr: 'مخزن المنتج التام', kind: 'FINISHED' },
  { suffix: 'CUS', nameAr: 'مخزن خامات العملاء', kind: 'CUSTOMER_MATERIAL' },
  { suffix: 'SHW', nameAr: 'معرض البيع', kind: 'SHOWROOM', onlyFactories: ['F1'] },
];

/** Five shelves in each fabric warehouse, five drawers in each accessory warehouse. */
const LOCATIONS: Partial<
  Record<WarehouseKind, { code: string; nameAr: string; nameEn: string }[]>
> = {
  FABRIC: [1, 2, 3, 4, 5].map((n) => ({
    code: `A-${n}`,
    nameAr: `رف أ-${n}`,
    nameEn: `Shelf A-${n}`,
  })),
  ACCESSORY: [1, 2, 3, 4, 5].map((n) => ({
    code: `D-${n}`,
    nameAr: `درج ${n}`,
    nameEn: `Drawer ${n}`,
  })),
};

export async function seedStructure(prisma: PrismaClient): Promise<void> {
  for (const f of FACTORIES) {
    const factory = await prisma.factory.upsert({
      where: { code: f.code },
      update: { nameAr: f.nameAr, nameEn: f.nameEnOverride, seriesPrefix: f.seriesPrefix },
      create: {
        code: f.code,
        nameAr: f.nameAr,
        nameEn: f.nameEnOverride,
        seriesPrefix: f.seriesPrefix,
      },
    });
    // The print header is only filled when empty, so an owner's edit survives a re-seed.
    await prisma.factory.updateMany({
      where: { id: factory.id, printHeaderAr: null },
      data: { printHeaderAr: f.printHeaderAr },
    });
    for (const w of WAREHOUSES) {
      if (w.onlyFactories && !w.onlyFactories.includes(f.code)) continue;
      const code = `${f.code}-${w.suffix}`;
      const nameAr = w.nameArByFactory?.[f.code] ?? w.nameAr;
      const nameEn =
        w.nameEnByFactory?.[f.code] ??
        EN.warehouseSuffix[w.suffix as keyof typeof EN.warehouseSuffix];
      const warehouse = await prisma.warehouse.upsert({
        where: { code },
        update: {
          nameAr,
          nameEn,
          kind: w.kind,
          factoryId: factory.id,
          searchText: buildSearchText(nameAr, nameEn, code),
        },
        create: {
          code,
          nameAr,
          nameEn,
          kind: w.kind,
          factoryId: factory.id,
          searchText: buildSearchText(nameAr, nameEn, code),
        },
      });
      const wanted = LOCATIONS[w.kind];
      if (!wanted) continue;
      for (const s of wanted) {
        await prisma.location.upsert({
          where: { warehouseId_code: { warehouseId: warehouse.id, code: s.code } },
          update: { nameAr: s.nameAr, nameEn: s.nameEn },
          create: { warehouseId: warehouse.id, code: s.code, nameAr: s.nameAr, nameEn: s.nameEn },
        });
      }
    }
  }
}
