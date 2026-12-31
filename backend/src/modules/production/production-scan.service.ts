import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { ProductionPart } from '@prisma/client';
import bwipjs from 'bwip-js';
import { cairoDateTime } from '../../common/cairo-time';
import { formatSeriesNo } from '../../common/document-number';
import { badRequest, notFound } from '../../common/errors';
import { ENUM_LABELS } from '../../common/labels.ar';
import { RequestContext } from '../../common/request-context';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { DocumentPdfService } from '../documents/document-pdf.service';
import { AccessService } from '../rbac/access.service';
import { PARTS } from './production-board';
import { ProductionBoardService, modelName } from './production-board.service';
import { effective, isUndoable } from './production-card';
import { ProductionHandoverRepository } from './production-handover.repository';
import { ProductionMoveRepository } from './production-move.repository';
import { newTagCode, tagCode, tagUrl } from './production-tag';
import { ProductionTagRepository, type TagKey } from './production-tag.repository';
import { StageSupervisorRepository } from './stage-supervisor.repository';

const VIEW = 'production.view' as const;
const RECEIVE = 'finished.receive' as const;

interface PrintCard extends TagKey {
  countLabel: string;
  sizes: { size: string; qty: number }[];
}

/** كارت المسح: the card that travels with the pieces, and what a phone sees when it scans one. Neither moves any. */
@Injectable()
export class ProductionScanService {
  constructor(
    private readonly tags: ProductionTagRepository,
    private readonly moves: ProductionMoveRepository,
    private readonly handovers: ProductionHandoverRepository,
    private readonly supervisors: StageSupervisorRepository,
    private readonly board: ProductionBoardService,
    private readonly pdf: DocumentPdfService,
    private readonly access: AccessService,
    private readonly ctx: RequestContext,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ───────────────────────────── the paper ─────────────────────────────

  /** SC-01 to SC-04: a sheet for each model of the series that is in production or can start. */
  async pdfOf(seriesId: string, itemId?: string): Promise<Buffer> {
    const [series] = await this.moves.findSeriesNames([seriesId]);
    if (!series) throw notFound('السري غير موجود', 'Series not found');
    await this.access.require(VIEW, { factoryId: series.factoryId });
    if (series.isClosed) throw badRequest('SERIES_CLOSED', 'السري مقفول');
    const cards = (await this.cardsOf(seriesId, series.factoryId)).filter(
      (c) => !itemId || c.itemId === itemId,
    );
    if (cards.length === 0)
      throw badRequest('NO_SCAN_CARDS', 'مفيش في السري ده شغل بيمشي في مراحل التشغيل');
    const codes = await this.codesFor(seriesId, cards);
    const models = await this.moves.findModels([...new Set(cards.map((c) => c.itemId))]);
    return this.pdf.renderScanCards({
      seriesNo: formatSeriesNo(series.factory.seriesPrefix, series.no),
      factory: series.factory.nameAr,
      customer: series.customer?.nameAr ?? 'شغل المصنع',
      printedAt: cairoDateTime(new Date()),
      models: models
        .sort((a, b) => a.code.localeCompare(b.code))
        .map((m) => ({
          model: `${m.base.nameAr} ${m.variantNameAr}`,
          cards: cards
            .filter((c) => c.itemId === m.id)
            .map((c) => {
              const code = codes.get(keyOf(c))!;
              return {
                part: ENUM_LABELS.ProductionPart[c.part],
                code,
                qr: this.qr(code),
                countLabel: c.countLabel,
                sizes: c.sizes,
                total: c.sizes.reduce((s, x) => s + x.qty, 0),
              };
            }),
        })),
    });
  }

  /** What was cut of each started part, or the plan of what can start. */
  private async cardsOf(seriesId: string, factoryId: string): Promise<PrintCard[]> {
    const scope = { factoryIds: [factoryId], warehouseIds: [], warehouseFactoryIds: [] };
    const [started, cut, plan] = await Promise.all([
      this.moves.findStartedItemIds(seriesId),
      this.moves.findCutAndWaste(seriesId),
      this.moves.findNotStarted({ scope }),
    ]);
    const models = await this.moves.findModels([...started]);
    const running = models.flatMap((m) =>
      PARTS.map((part) => ({
        itemId: m.id,
        part,
        countLabel: 'اللي اتقص',
        sizes: m.sizeSkus.map((s) => ({
          size: s.size!,
          qty: cut.find((c) => c.part === part && c.item_id === s.id)?.cut ?? 0,
        })),
      })),
    );
    const mine = plan.filter((p) => p.seriesId === seriesId);
    const waiting = [...new Set(mine.map((p) => p.itemId))].flatMap((itemId) => {
      const lines = mine.filter((p) => p.itemId === itemId);
      return PARTS.filter((p) => lines[0].parts.includes(p)).map((part) => ({
        itemId,
        part,
        countLabel: 'المخطط',
        sizes: lines.map(({ size, qty }) => ({ size, qty })),
      }));
    });
    return [...running, ...waiting]
      .map((c) => ({
        ...c,
        sizes: c.sizes
          .filter((s) => s.qty > 0)
          .sort((a, b) => a.size.localeCompare(b.size, 'en', { numeric: true })),
      }))
      .filter((c) => c.sizes.length > 0);
  }

  /** SC-02: the codes that exist, and new ones for the cards that have none. */
  private async codesFor(seriesId: string, cards: TagKey[]): Promise<Map<string, string>> {
    const createdById = this.ctx.requireUserId();
    for (;;) {
      const found = new Map(
        (await this.tags.findOfSeries(seriesId)).map((t) => [keyOf(t), t.code]),
      );
      const missing = cards.filter((c) => !found.has(keyOf(c)));
      if (missing.length === 0) return found;
      // A code that is taken, or a card someone else prints now, is left out; the next round sees it.
      await this.tags.addMissing(
        missing.map(({ itemId, part }) => ({
          seriesId,
          itemId,
          part,
          code: newTagCode(),
          createdById,
        })),
      );
    }
  }

  private qr(code: string): string {
    const options: Parameters<typeof bwipjs.toSVG>[0] & { eclevel: string } = {
      bcid: 'qrcode',
      text: tagUrl(this.env, code),
      eclevel: 'Q',
      paddingwidth: 8,
      paddingheight: 8,
      scale: 2,
    };
    return bwipjs.toSVG(options);
  }

  // ───────────────────────────── the page ─────────────────────────────

  /** SC-06, SC-18: where the pieces of this card are, or for a storekeeper what waits for their count. */
  async scan(typed: string) {
    const code = tagCode(typed);
    const tag = code && (await this.tags.findByCode(code));
    if (!tag)
      throw new NotFoundException({
        code: 'TAG_NOT_FOUND',
        message: 'الكارت ده مش متسجل',
        messageEn: 'This card is not registered',
      });
    const { seriesId, itemId, part } = tag;
    const [series] = await this.moves.findSeriesNames([seriesId]);
    const { factoryId } = series;
    if (!(await this.access.has(VIEW, { factoryId }))) {
      const stores = await this.access.visible([RECEIVE], factoryId);
      const waiting = (await this.handovers.findPendingForStores(stores)).find(
        (h) => h.seriesId === seriesId && h.itemId === itemId,
      );
      return { receive: waiting?.id ?? null };
    }
    const [board, [model], history, myStageIds, undo, mayMove] = await Promise.all([
      this.board.modelBoard(seriesId, itemId, factoryId),
      this.moves.findModels([itemId]),
      this.moves.findMoves(seriesId, itemId),
      this.supervisors.findStageIds(factoryId, this.ctx.requireUserId()),
      this.board.undoRight(factoryId),
      this.access.has('production.move', { factoryId }),
    ]);
    const cards = board.cards.filter((c) => c.parts.includes(part));
    const arrivals = effective(history).filter((m) => m.part === part && m.kind !== 'ADJUST');
    return {
      code: tag.code,
      part,
      seriesId,
      itemId,
      seriesNo: formatSeriesNo(series.factory.seriesPrefix, series.no),
      isClosed: series.isClosed,
      factory: {
        id: series.factory.id,
        nameAr: series.factory.nameAr,
        nameEn: series.factory.nameEn,
      },
      customer: series.customer,
      model: modelName(model),
      colorHex: model.colorHex ?? model.color?.hex ?? null,
      parts: partsIn(arrivals.length > 0 ? startedParts(history) : model.base.productionParts),
      mayMove,
      myStageIds,
      board: { ...board, cards },
      /** The last time pieces came into each stage that still holds some, by card. */
      arrivals: Object.fromEntries(
        cards.flatMap((c) => {
          const m = arrivals.filter((a) => a.toStageId === c.stageId).at(-1);
          if (!m || !c.started) return [];
          return [
            [
              c.id,
              {
                id: m.id,
                kind: m.kind,
                fromStageId: m.fromStageId,
                createdBy: m.createdBy,
                supervisor: m.supervisor,
                createdAt: m.createdAt,
                canUndo: !series.isClosed && isUndoable(m, history) && undo(m),
              },
            ],
          ];
        }),
      ),
    };
  }
}

const keyOf = (t: TagKey) => `${t.itemId}|${t.part}`;
const partsIn = (parts: ProductionPart[]) => PARTS.filter((p) => parts.includes(p));
const startedParts = (history: Parameters<typeof effective>[0]) =>
  effective(history)
    .filter((m) => m.kind === 'START')
    .map((m) => m.part);
