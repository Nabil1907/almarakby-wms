import { Injectable } from '@nestjs/common';
import { badRequest } from '../../common/errors';
import { ProductionHandoverRepository } from './production-handover.repository';
import { ProductionLedger } from './production-ledger.service';
import { ProductionMoveRepository } from './production-move.repository';
import { ProductionStageRepository } from './production-stage.repository';

/** What the finished goods receipts and the closing of a series need to know about production. */
@Injectable()
export class ProductionStoreLink {
  constructor(
    private readonly moves: ProductionMoveRepository,
    private readonly handovers: ProductionHandoverRepository,
    private readonly stages: ProductionStageRepository,
    private readonly ledger: ProductionLedger,
  ) {}

  /** Holds the series, so nobody starts cutting a model while it is received the direct way, or the reverse. */
  async assertNotStarted(seriesId: string, modelIds: string[]) {
    this.ledger.assertOpen(await this.ledger.hold(seriesId));
    const started = await this.moves.findStartedItemIds(seriesId);
    if (modelIds.some((id) => started.has(id)))
      throw badRequest(
        'SERIES_IN_PRODUCTION',
        'الموديل ده بيتشغل في مراحل التشغيل. استلامه بيبقى من «سلّم للمخزن» في مرحلة التلبيس، وبعدها أمين المخزن يعدّ ويستلم',
      );
  }

  /** PS-19: the receipt was reversed, so its suits are back in dressing. Nothing for a receipt made the direct way. */
  async takeBack(documentId: string, seriesId: string | null, reason: string) {
    if (!seriesId) return;
    const taken = await this.moves.findOfReceipt(documentId);
    if (taken.length === 0) return;
    const series = await this.ledger.hold(seriesId);
    for (const m of taken) await this.ledger.post(series, this.ledger.reversalOf(m, reason));
  }

  /** PS-20: every piece is in the store or was ruined before a series closes. */
  async assertNothingInside(seriesId: string) {
    this.ledger.assertOpen(await this.ledger.hold(seriesId));
    const [here, waiting, stages] = await Promise.all([
      this.moves.findPiecesInside(seriesId),
      this.handovers.countPendingSuits(seriesId),
      this.stages.findAllWithSteps(),
    ]);
    if (here.length === 0) return;
    const at = stages.flatMap((s) =>
      here.filter((h) => h.stageId === s.id).map((h) => ({ ...h, stage: s })),
    );
    const partAr = { JACKET: 'جاكت', TROUSERS: 'بنطلون' };
    const partEn = { JACKET: 'jackets', TROUSERS: 'trousers' };
    const ar = at.map((h) => `${h.qty} ${partAr[h.part]} في ${h.stage.nameAr}`).join('، ');
    const en = at.map((h) => `${h.qty} ${partEn[h.part]} in ${h.stage.nameEn}`).join(', ');
    throw badRequest(
      'PIECES_IN_PRODUCTION',
      `لسه فيه قطع في التشغيل: ${ar}${waiting ? `، منهم ${waiting} بدلة مستنيين استلام المخزن` : ''}`,
      { stages: here, waiting },
      `Pieces are still in production: ${en}${waiting ? `, of which ${waiting} suits wait for the store` : ''}`,
    );
  }
}
