import type { BoardCard, BoardStage } from './production-board';
import type { ScanAnswer } from './production-scan';

/** Made-up answers of a scan, for the tests. */
const STAGES = ['القص', 'الفرز', 'الخياطة', 'الكي', 'التشطيب', 'المراجعة', 'التلبيس'];
export const scanStages = STAGES.map(
  (nameAr, i) => ({ id: `s${i + 1}`, no: i + 1, nameAr, nameEn: `Stage ${i + 1}` }) as BoardStage,
);
const model = {
  code: 'M1',
  base: { nameAr: 'كلاسيك', nameEn: 'Classic' },
  variantNameAr: 'كحلي',
  variantNameEn: 'Navy',
};

/** A started card with 24 jackets in stage `no`. */
export const scanCard = (no: number, over: Partial<BoardCard> = {}): BoardCard => ({
  id: `c${no}`,
  seriesId: 'se1',
  itemId: 'it1',
  stageId: `s${no}`,
  parts: ['JACKET'],
  started: true,
  qty: 24,
  sizes: [
    { itemId: 'i48', size: '48', JACKET: 10 },
    { itemId: 'i50', size: '50', JACKET: 14 },
  ],
  supervisor: { id: 'u8', fullNameAr: 'سامي', fullNameEn: 'Sami' },
  since: '2026-12-29T08:00:00Z',
  days: 2,
  lateDays: 0,
  missing: {},
  waiting: 0,
  handovers: [],
  step: null,
  seriesNo: 'S12',
  factoryId: 'f1',
  colorHex: null,
  model,
  ...over,
});

export const scanAnswer = ({
  cards = [scanCard(2)],
  supervisors = [],
  ...over
}: Partial<ScanAnswer> & {
  cards?: BoardCard[];
  supervisors?: ScanAnswer['board']['supervisors'];
} = {}): ScanAnswer => ({
  code: '7KQ4M2XD',
  part: 'JACKET',
  seriesId: 'se1',
  itemId: 'it1',
  seriesNo: 'S12',
  isClosed: false,
  factory: { id: 'f1', nameAr: 'مصنع ١', nameEn: 'Factory 1' },
  customer: null,
  model,
  colorHex: null,
  parts: ['JACKET', 'TROUSERS'],
  mayMove: true,
  myStageIds: [],
  board: { stages: scanStages, supervisors, stores: [], cards },
  arrivals: {},
  ...over,
});
