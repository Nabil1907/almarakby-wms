import type { PrismaClient, ProductionPart } from '@prisma/client';

type StepNames = readonly [ar: string, en: string];

interface StageDef {
  code: string;
  nameAr: string;
  nameEn: string;
  lateAfterDays: number;
  steps?: Partial<Record<ProductionPart, readonly StepNames[]>>;
}

const IRON: readonly StepNames[] = [['مكواة', 'Iron']];

/** The factory's own sheet, in its order and spelling. A factory word with no English one is written in Latin letters. */
export const PRODUCTION_STAGES: readonly StageDef[] = [
  { code: 'CUTTING', nameAr: 'القص', nameEn: 'Cutting', lateAfterDays: 3 },
  { code: 'NUMBERING', nameAr: 'الترقيم', nameEn: 'Numbering', lateAfterDays: 2 },
  { code: 'FUSING', nameAr: 'المكبس', nameEn: 'Fusing press', lateAfterDays: 2 },
  {
    code: 'CRAFTSMEN',
    nameAr: 'الصنايعية',
    nameEn: 'Craftsmen',
    lateAfterDays: 6,
    // The steps of the trousers are not known yet: they are added from the setup screen.
    steps: {
      JACKET: [
        ['جيب بره', 'Outer pocket'],
        ['جيب جوه', 'Inner pocket'],
        ['جيب صدر', 'Chest pocket'],
        ['سحب مسره', 'Sahb masra'],
        ['طبق', 'Tabaq'],
        ['تركيب لياقه', 'Collar fitting'],
        ['قلب', 'Turning'],
        ['تحضير كم', 'Sleeve preparation'],
        ['تركيب كم', 'Sleeve fitting'],
        ['جواري', 'Gawary'],
        ['البنات', 'Girls'],
      ],
    },
  },
  {
    code: 'FINISHING',
    nameAr: 'التشطيب',
    nameEn: 'Finishing',
    lateAfterDays: 3,
    steps: {
      JACKET: [
        ['عراوي', 'Buttonholes'],
        ['زراير', 'Buttons'],
        ['1/2 بنطه', '1/2 Banta'],
        ['تشطيب', 'Finishing'],
        ['مكواه', 'Pressing'],
      ],
      TROUSERS: [
        ['فرمتوره', 'Zipper'],
        ['عراوي', 'Buttonholes'],
        ['زراير', 'Buttons'],
        ['تشطيب', 'Finishing'],
        ['مكواه', 'Pressing'],
      ],
    },
  },
  {
    code: 'IRONING',
    nameAr: 'المكواة',
    nameEn: 'Ironing',
    lateAfterDays: 2,
    steps: { JACKET: IRON, TROUSERS: IRON },
  },
  { code: 'DRESSING', nameAr: 'التلبيس', nameEn: 'Dressing', lateAfterDays: 2 },
];

/**
 * The seven stages and their steps. Only a stage that is missing is created, with its steps, so names, limits and
 * steps edited later are never overwritten and a renamed step does not come back. Returns how many were created.
 */
export async function seedProduction(prisma: PrismaClient): Promise<number> {
  const have = new Set(
    (await prisma.productionStage.findMany({ select: { code: true } })).map((s) => s.code),
  );
  let created = 0;
  for (const [i, { steps = {}, ...stage }] of PRODUCTION_STAGES.entries()) {
    if (have.has(stage.code)) continue;
    await prisma.productionStage.create({
      data: {
        ...stage,
        no: i + 1,
        steps: {
          create: Object.entries(steps).flatMap(([part, names]) =>
            names.map(([nameAr, nameEn], n) => ({
              part: part as ProductionPart,
              sortOrder: n + 1,
              nameAr,
              nameEn,
            })),
          ),
        },
      },
    });
    created++;
  }
  return created;
}
