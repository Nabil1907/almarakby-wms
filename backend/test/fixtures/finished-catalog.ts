import type { PrismaClient } from '@prisma/client';
import { buildSearchText } from '../../src/common/arabic-search';

/** One style-color with real size SKUs (parent item and a child per size). */
const STYLE_COLOR = {
  baseCode: 'SCK',
  nameAr: 'بدلة كلاسيك فاخرة',
  nameEn: 'Classic Suit Premium',
  variantNameAr: 'كحلي',
  variantNameEn: 'Navy',
  sizes: ['48', '50', '52'],
};

export async function seedFinishedCatalogItems(prisma: PrismaClient): Promise<void> {
  const category = await prisma.category.findUniqueOrThrow({ where: { code: 'FINISHED' } });
  const unit = await prisma.unit.findUniqueOrThrow({ where: { code: 'PC' } });

  let base = await prisma.itemBase.findUnique({ where: { code: STYLE_COLOR.baseCode } });
  if (!base) {
    base = await prisma.itemBase.create({
      data: {
        code: STYLE_COLOR.baseCode,
        nameAr: STYLE_COLOR.nameAr,
        nameEn: STYLE_COLOR.nameEn,
        categoryId: category.id,
        stockUnitId: unit.id,
        purchaseUnitId: unit.id,
        searchText: buildSearchText(STYLE_COLOR.nameAr, STYLE_COLOR.nameEn, STYLE_COLOR.baseCode),
      },
    });
  }

  const parentCode = `${STYLE_COLOR.baseCode}-00`;
  let parent = await prisma.item.findUnique({ where: { code: parentCode } });
  if (!parent) {
    parent = await prisma.item.create({
      data: {
        code: parentCode,
        baseId: base.id,
        variantNameAr: STYLE_COLOR.variantNameAr,
        variantNameEn: STYLE_COLOR.variantNameEn,
        searchText: buildSearchText(
          `${STYLE_COLOR.nameAr} ${STYLE_COLOR.variantNameAr}`,
          `${STYLE_COLOR.nameEn} ${STYLE_COLOR.variantNameEn}`,
          parentCode,
        ),
      },
    });
  }

  for (const size of STYLE_COLOR.sizes) {
    const code = `${STYLE_COLOR.baseCode}-${size}`;
    const existing = await prisma.item.findUnique({ where: { code } });
    if (existing) continue;
    await prisma.item.create({
      data: {
        code,
        baseId: base.id,
        parentItemId: parent.id,
        size,
        variantNameAr: `${STYLE_COLOR.variantNameAr} ${size}`,
        variantNameEn: `${STYLE_COLOR.variantNameEn} ${size}`,
        searchText: buildSearchText(
          `${STYLE_COLOR.nameAr} ${STYLE_COLOR.variantNameAr} ${size}`,
          `${STYLE_COLOR.nameEn} ${STYLE_COLOR.variantNameEn} ${size}`,
          code,
        ),
      },
    });
  }
}
