import { Injectable } from '@nestjs/common';
import bwipjs from 'bwip-js';
import { cairoDate, cairoDateTime } from '../../common/cairo-time';
import { formatSeriesNo } from '../../common/document-number';
import { notFound } from '../../common/errors';
import { ENUM_LABELS } from '../../common/labels.ar';
import { ENUM_LABELS_EN } from '../../common/labels.en';
import { RequestContext } from '../../common/request-context';
import { sizeGridFor } from '../../common/size-grid';
import {
  DocumentPdfService,
  type ProductionWeeklyPrintData,
} from '../documents/document-pdf.service';
import { parseCopies } from '../documents/print-copies';
import { AccessService } from '../rbac/access.service';
import { SettingsService } from '../settings/settings.service';
import { FactoryRepository } from '../structure/factory.repository';
import { UserRepository } from '../users/user.repository';
import { ProductionBoardService } from './production-board.service';
import { PARTS } from './production-board';
import { stageLines } from './production-card';
import { thursdayOf } from './production-days';
import { ProductionMoveRepository } from './production-move.repository';
import type { WeeklyPrintQuery } from './production-output.dto';
import { ProductionOutputRepository, type WeekEntry } from './production-output.repository';
import { ProductionOutputService } from './production-output.service';
import { ProductionStageRepository } from './production-stage.repository';
import { WorkstationRepository } from './workstation.repository';

type WeeklyRow = ProductionWeeklyPrintData['tables'][number]['rows'][number];

const VIEW = 'production.view' as const;
const PART = ENUM_LABELS.ProductionPart;
const ORDINALS = ['الأولى', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة', 'السابعة'];
/** `29/12`, as it is written on the paper. */
const dayOf = (date: string) => date.slice(5).split('-').reverse().join('/');
const dayMonth = (d: Date | null) => d && dayOf(cairoDate(d));
const bySizeNo = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

/** PS-22: the factory's two papers of production, filled with what is known and empty where it is not. */
@Injectable()
export class ProductionPrintService {
  constructor(
    private readonly pdf: DocumentPdfService,
    private readonly board: ProductionBoardService,
    private readonly outputService: ProductionOutputService,
    private readonly outputs: ProductionOutputRepository,
    private readonly moves: ProductionMoveRepository,
    private readonly stages: ProductionStageRepository,
    private readonly workstations: WorkstationRepository,
    private readonly factories: FactoryRepository,
    private readonly settings: SettingsService,
    private readonly users: UserRepository,
    private readonly access: AccessService,
    private readonly ctx: RequestContext,
  ) {}

  /** كارت التشغيل: a page for each size that was planned or cut. */
  async card(seriesId: string, itemId: string): Promise<Buffer> {
    const card = await this.board.card(seriesId, itemId); // Checks who may see it.
    const [history, balances] = await Promise.all([
      this.moves.findMoves(seriesId, itemId),
      this.moves.findBalances(seriesId, itemId),
    ]);
    const pages = card.sizes
      .filter((s) => s.planned > 0 || Object.values(s.cut).some((n) => n > 0))
      .map((s) => {
        const ofSize = history
          .map((m) => ({ ...m, lines: m.lines.filter((l) => l.itemId === s.itemId) }))
          .filter((m) => m.lines.length > 0);
        const lines = stageLines(
          card.stages,
          card.parts,
          ofSize,
          balances.filter((b) => b.itemId === s.itemId),
        );
        return {
          size: s.size,
          planned: s.planned,
          stages: card.stages.map((stage) => ({
            ordinal: ORDINALS[stage.no - 1],
            name: stage.nameAr,
            lines: lines
              .find((l) => l.stageId === stage.id)!
              .lines.map((l) => ({
                part: PART[l.part],
                count: l.receivedAt ? l.count : null,
                received: dayMonth(l.receivedAt),
                delivered: dayMonth(l.deliveredAt),
                partial: l.partial,
                returned: l.returned,
                supervisor: l.supervisor?.fullNameAr,
                notes: l.notes.join('، '),
              })),
          })),
        };
      });
    return this.pdf.renderProductionCard({
      ...(await this.frame(card.factory.id, 'print.copies.PRODUCTION_CARD')),
      barcode: bwipjs.toSVG({ bcid: 'code128', text: card.seriesNo, height: 10 }),
      doc: {
        number: card.seriesNo,
        seriesNo: card.seriesNo,
        factory: card.factory.nameAr,
        model: `${card.model.base.nameAr} ${card.model.variantNameAr}`,
        customer: card.customer?.nameAr ?? 'شغل المصنع',
      },
      pages,
    });
  }

  /** الإنتاج الأسبوعي of a whole stage: a row for each machine and series, or empty rows to write on. */
  async weekly(q: WeeklyPrintQuery): Promise<Buffer> {
    await this.access.require(VIEW, { factoryId: q.factoryId });
    const week = this.outputService.weekFrom(q.week);
    const stage = (await this.stages.findAllWithSteps()).find((s) => s.id === q.stageId);
    if (!stage || stage.steps.length === 0) throw notFound('المرحلة غير موجودة', 'Stage not found');
    const [factory, entries, machines] = await Promise.all([
      this.factories.findById(q.factoryId),
      q.blank
        ? []
        : this.outputs.findWeek(
            q.factoryId,
            stage.steps.map((s) => s.id),
            week,
          ),
      this.workstations.findVisible(
        { factoryIds: [q.factoryId], warehouseIds: [], warehouseFactoryIds: [] },
        {},
      ),
    ]);
    const series = new Map(
      (await this.moves.findSeriesNames([...new Set(entries.map((e) => e.seriesId))])).map((s) => [
        s.id,
        formatSeriesNo(s.factory.seriesPrefix, s.no),
      ]),
    );
    const isCurrent = week.from === this.outputService.weekFrom(undefined).from;
    const tables = PARTS.flatMap((part) => {
      const steps = stage.steps.filter((s) => s.part === part);
      const active = steps.filter((s) => s.isActive);
      const rows = steps.flatMap((step): WeeklyRow[] => {
        const named = {
          no: active.findIndex((s) => s.id === step.id) + 1 || null,
          step: step.nameAr,
        };
        const mine = machines.flatMap((m): WeeklyRow[] => {
          const machine = `${ENUM_LABELS.WorkstationKind[m.kind]} ${m.code}`;
          const made = entries.filter((e) => e.stepId === step.id && e.workstationId === m.id);
          const ids = [...new Set(made.map((e) => e.seriesId))].sort((a, b) =>
            bySizeNo(series.get(a)!, series.get(b)!),
          );
          if (ids.length > 0)
            return ids.map((id) => ({
              ...named,
              machine,
              series: series.get(id)!,
              ...sumUp(made.filter((e) => e.seriesId === id)),
            }));
          if (!m.isActive || !step.isActive || m.stepId !== step.id) return [];
          // Who is on it now says nothing about a week that ended.
          const workers = isCurrent && m.worker ? [m.worker.name] : [];
          return [{ ...named, machine, series: null, workers, bySize: {} }];
        });
        if (mine.length > 0 || !step.isActive) return mine;
        return [{ ...named, machine: '', series: null, workers: [], bySize: {} }];
      });
      if (rows.length === 0) return [];
      const total = entries
        .filter((e) => steps.some((s) => s.id === e.stepId))
        .reduce((sum, e) => sum + e.qty, 0);
      return [
        {
          title: `مراحل ال${PART[part]}`,
          titleEn: `${ENUM_LABELS_EN.ProductionPart[part]} steps`,
          rows,
          total: total || null,
        },
      ];
    });
    const sizes = [...new Set([...sizeGridFor('FINISHED'), ...entries.map((e) => e.size)])].sort(
      bySizeNo,
    );
    const data: ProductionWeeklyPrintData = {
      ...(await this.frame(q.factoryId, 'print.copies.PRODUCTION_WEEKLY')),
      sizes,
      tall: tables.length === 1,
      doc: {
        titleAr: `الإنتاج الأسبوعي للمرحلة ${ORDINALS[stage.no - 1]} (${stage.nameAr})`,
        number: `${dayOf(week.from)} - ${dayOf(thursdayOf(week))}`,
        from: week.from,
        to: thursdayOf(week),
        factory: factory?.nameAr ?? '',
      },
      tables,
    };
    return this.pdf.renderProductionWeekly(data);
  }

  /** What stands around every paper. */
  private async frame(
    factoryId: string,
    copies: 'print.copies.PRODUCTION_CARD' | 'print.copies.PRODUCTION_WEEKLY',
  ) {
    const [settings, factory, printedBy] = await Promise.all([
      this.settings.getAll(),
      this.factories.findById(factoryId),
      this.users.findArabicName(this.ctx.requireUserId()),
    ]);
    return {
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: factory?.addressAr ?? factory?.nameAr ?? '',
      },
      printedBy: printedBy ?? '',
      printedAt: cairoDateTime(new Date()),
      copies: parseCopies(settings[copies]),
    };
  }
}

/** What a machine made of a series, and everyone it still counts for. */
function sumUp(entries: WeekEntry[]) {
  const bySize: Record<string, number> = {};
  const byWorker = new Map<string, number>();
  for (const e of entries) {
    bySize[e.size] = (bySize[e.size] ?? 0) + e.qty;
    byWorker.set(e.worker, (byWorker.get(e.worker) ?? 0) + e.qty);
  }
  return { bySize, workers: [...byWorker].filter(([, qty]) => qty > 0).map(([name]) => name) };
}
