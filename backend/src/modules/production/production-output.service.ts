import { Injectable } from '@nestjs/common';
import type { ProductionPart } from '@prisma/client';
import { formatSeriesNo } from '../../common/document-number';
import { badRequest, conflict, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { cairoDate } from '../../common/cairo-time';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../rbac/access.service';
import { thursdayOf, weekNow, weekOf, type Week } from './production-days';
import { ProductionMoveRepository } from './production-move.repository';
import { makersOf, reachOf, takeFrom } from './production-output';
import type {
  OutputSummaryQuery,
  SaveOutputDto,
  SetWorkerDto,
  WeeklySheetQuery,
} from './production-output.dto';
import { ProductionOutputRepository, type NewOutput } from './production-output.repository';
import { ProductionStageRepository } from './production-stage.repository';
import { WorkerRepository } from './worker.repository';
import { WorkstationRepository, type WorkstationView } from './workstation.repository';

const VIEW = 'production.view' as const;
const OUTPUT = 'production.output' as const;
const CORRECT = 'production.correct' as const;

type Stage = Awaited<ReturnType<ProductionStageRepository['findAllWithSteps']>>[number];

/**
 * What the machines made, week by week. A number belongs to the machine, and to the craftsman who was on it when it
 * was written.
 */
@Injectable()
export class ProductionOutputService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly outputs: ProductionOutputRepository,
    private readonly moves: ProductionMoveRepository,
    private readonly stages: ProductionStageRepository,
    private readonly workstations: WorkstationRepository,
    private readonly workers: WorkerRepository,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  // ───────────────────────────── reading ─────────────────────────────

  /** PS-13: the series that can be written in a tab of the sheet, and the sheet of one of them. */
  async weekly(q: WeeklySheetQuery) {
    await this.access.require(VIEW, { factoryId: q.factoryId });
    const week = this.weekFrom(q.week);
    const stage = (await this.stages.findAllWithSteps()).find((s) => s.id === q.stageId);
    if (!stage) throw notFound('المرحلة غير موجودة', 'Stage not found');
    const stepIds = stage.steps.filter((s) => s.part === q.part).map((s) => s.id);
    const isCurrent = week.from === weekNow().from;
    const mayWrite = isCurrent || (await this.access.has(CORRECT, { factoryId: q.factoryId }));

    const [flows, made] = await Promise.all([
      this.moves.findFlows({ factoryId: q.factoryId }),
      this.outputs.findModelsMade(q.factoryId, stepIds, week),
    ]);
    const key = (r: { seriesId: string; itemId: string }) => `${r.seriesId}|${r.itemId}`;
    const found = new Map(made.map((m) => [key(m), { ...m, here: false }]));
    for (const f of flows) {
      if (f.part !== q.part || f.stageNo < stage.no) continue;
      const here = f.stageNo === stage.no && f.here > 0;
      const known = found.get(key(f));
      if (known) known.here ||= here;
      // An ended week that cannot be corrected lists only what was made in it.
      else if (mayWrite) found.set(key(f), { seriesId: f.seriesId, itemId: f.itemId, here });
    }
    const list = [...found.values()];
    const [series, models] = await Promise.all([
      this.moves.findSeriesNames([...new Set(list.map((m) => m.seriesId))]),
      this.moves.findModels([...new Set(list.map((m) => m.itemId))]),
    ]);
    const seriesOf = new Map(series.map((s) => [s.id, s]));
    const modelOf = new Map(models.map((m) => [m.id, m]));
    const named = list
      .map((m) => {
        const s = seriesOf.get(m.seriesId)!;
        const i = modelOf.get(m.itemId)!;
        return {
          ...m,
          seriesNo: formatSeriesNo(s.factory.seriesPrefix, s.no),
          colorHex: i.colorHex ?? i.color?.hex ?? null,
          model: {
            code: i.code,
            base: { nameAr: i.base.nameAr, nameEn: i.base.nameEn },
            variantNameAr: i.variantNameAr,
            variantNameEn: i.variantNameEn,
          },
        };
      })
      .sort(
        (a, b) =>
          a.seriesNo.localeCompare(b.seriesNo, 'en', { numeric: true }) ||
          a.model.code.localeCompare(b.model.code),
      );
    const wanted =
      named.find((m) => m.seriesId === q.seriesId && m.itemId === q.itemId) ??
      named.find((m) => m.here) ??
      named[0];
    return {
      week: { ...week, isCurrent },
      models: named,
      sheet: wanted
        ? await this.sheet(q.factoryId, stage, q.part, wanted.seriesId, wanted.itemId, week)
        : null,
    };
  }

  /** The rows and sizes of one model: what each machine made this week and before. */
  private async sheet(
    factoryId: string,
    stage: Stage,
    part: ProductionPart,
    seriesId: string,
    itemId: string,
    week: Week,
  ) {
    const steps = stage.steps.filter((s) => s.part === part);
    const active = steps.filter((s) => s.isActive);
    const [flows, cells, makers, machines, [series]] = await Promise.all([
      this.moves.findFlows({ seriesId, itemId }),
      this.outputs.findCells(
        seriesId,
        itemId,
        steps.map((s) => s.id),
        week,
      ),
      this.outputs.findMakers(
        seriesId,
        itemId,
        steps.map((s) => s.id),
        week,
      ),
      this.workstations.findVisible(
        { factoryIds: [factoryId], warehouseIds: [], warehouseFactoryIds: [] },
        {},
      ),
      this.moves.findSeriesNames([seriesId]),
    ]);
    const row = (m: WorkstationView, stepId: string) => {
      const mine = cells.filter((c) => c.workstationId === m.id && c.stepId === stepId);
      const step = steps.find((s) => s.id === stepId)!;
      return {
        workstation: { id: m.id, code: m.code, kind: m.kind, worker: m.worker },
        step: { id: step.id, nameAr: step.nameAr, nameEn: step.nameEn },
        /** Its place among the steps that are in use. */
        stepNo: active.findIndex((s) => s.id === stepId) + 1 || null,
        /** False once the machine stopped or has another step: its count can only go down. */
        open: m.isActive && step.isActive && m.stepId === stepId,
        cells: Object.fromEntries(
          mine.map((c) => {
            const by = makersOf(makers, c);
            // More than one: a lower number has to say whose pieces go.
            return [
              c.sizeItemId,
              { qty: c.qty, before: c.before, ...(by.length > 1 ? { makers: by } : {}) },
            ];
          }),
        ),
      };
    };
    const rows = steps.flatMap((s) =>
      machines
        .filter(
          (m) =>
            (m.isActive && s.isActive && m.stepId === s.id) ||
            cells.some(
              (c) => c.workstationId === m.id && c.stepId === s.id && c.qty + c.before > 0,
            ),
        )
        .map((m) => row(m, s.id)),
    );
    const done: Record<string, Record<string, number>> = {};
    for (const c of cells) {
      const step = (done[c.stepId] ??= {});
      step[c.sizeItemId] = (step[c.sizeItemId] ?? 0) + c.total;
    }
    return {
      seriesId,
      itemId,
      isClosed: series.isClosed,
      sizes: reachOf(
        flows.filter((f) => f.part === part),
        stage.no,
      ).map(({ sizeItemId, ...r }) => ({ itemId: sizeItemId, ...r })),
      rows,
      /** What each step made of each size in all weeks and on all machines. */
      done,
    };
  }

  /** PS-16: who made how much on which machine in a week. */
  async summary(q: OutputSummaryQuery) {
    const scope = await this.access.visible([VIEW], q.factoryId);
    const week = this.weekFrom(q.week);
    return {
      week: { ...week, isCurrent: week.from === weekNow().from },
      shares: await this.outputs.findShares(scope, week),
    };
  }

  // ───────────────────────────── writing ─────────────────────────────

  /** PS-12: from now on the machine's work counts for this craftsman. What was written stays with the one before. */
  setWorker(id: string, { workerId }: SetWorkerDto) {
    const userId = this.ctx.requireUserId();
    return this.tx.run(async () => {
      await this.workstations.lock(id);
      const before = await this.workstations.findById(id);
      if (!before) throw notFound('المكنة غير موجودة', 'Machine not found');
      await this.access.require(OUTPUT, { factoryId: before.factoryId });
      if (before.worker?.id === (workerId ?? undefined)) return before;
      if (workerId) {
        if (!before.isActive) throw badRequest('WORKSTATION_STOPPED', 'المكنة دي موقوفة');
        await this.workers.lock(workerId);
        const worker = await this.workers.findById(workerId);
        if (!worker?.isActive || worker.factoryId !== before.factoryId)
          throw badRequest('WORKER_NOT_FOUND', 'الصنايعي ده مش شغال في المصنع ده');
      }
      await this.workstations.closeAssignments({ workstationId: id }, userId);
      if (workerId) await this.workstations.assign(id, workerId, userId);
      const after = (await this.workstations.findById(id))!;
      await this.audit.record({
        action: OUTPUT,
        entityType: 'Workstation',
        entityId: id,
        factoryId: before.factoryId,
        before: { code: before.code, worker: before.worker },
        after: { code: after.code, worker: after.worker },
      });
      return after;
    });
  }

  /**
   * Rules 11 to 16: the numbers are the machine's totals of the week, and only the difference is written. More goes to
   * whoever is on the machine. Less comes off the craftsman who made the pieces; when several did, `takeFrom` says whose
   * go, because it is their pay. The newest entries of each go first, so nobody ends below zero.
   */
  save(dto: SaveOutputDto) {
    const userId = this.ctx.requireUserId();
    return this.tx.run(async () => {
      const series = await this.moves.lockSeries(dto.seriesId);
      if (!series) throw notFound('السري غير موجود', 'Series not found');
      const factoryId = series.factoryId;
      const week = this.weekFrom(dto.week);
      const isCurrent = week.from === weekNow().from;
      const reason = dto.reason ?? null;
      if (isCurrent) await this.access.require(OUTPUT, { factoryId });
      else {
        if (!(await this.access.has(CORRECT, { factoryId }))) {
          await this.access.require(OUTPUT, { factoryId });
          throw badRequest('WEEK_ENDED', 'الأسبوع ده خلص. تصحيحه عند صاحب المصنع');
        }
        if (!reason) throw badRequest('REASON_REQUIRED', 'اكتب سبب تصحيح الأسبوع ده');
      }

      const stages = await this.stages.findAllWithSteps();
      const stage = stages.find((s) => s.steps.some((p) => p.id === dto.stepId));
      const step = stage?.steps.find((s) => s.id === dto.stepId);
      if (!stage || !step) throw notFound('الخطوة غير موجودة', 'Step not found');
      await this.workstations.lock(dto.workstationId);
      const machine = await this.workstations.findById(dto.workstationId);
      if (!machine) throw notFound('المكنة غير موجودة', 'Machine not found');
      if (machine.factoryId !== factoryId)
        throw badRequest('OTHER_FACTORY', 'المكنة والسري مش في نفس المصنع');
      const answer = () => this.sheet(factoryId, stage, step.part, dto.seriesId, dto.itemId, week);

      const sent = await this.outputs.findByRequestId(dto.clientRequestId);
      if (sent.length > 0) {
        const same = (r: (typeof sent)[number]) =>
          r.createdById === userId &&
          r.seriesId === dto.seriesId &&
          r.workstationId === dto.workstationId &&
          r.stepId === dto.stepId;
        if (!sent.every(same))
          throw conflict('REQUEST_REUSED', 'حصلت مشكلة في الإرسال. حدّث الصفحة وجرّب تاني');
        return answer();
      }
      if (series.isClosed) throw badRequest('SERIES_CLOSED', 'السري مقفول');

      const [model] = await this.moves.findModels([dto.itemId]);
      const sizeOf = new Map(model?.sizeSkus.map((s) => [s.id, s.size!]));
      if (dto.lines.some((l) => !sizeOf.has(l.itemId)))
        throw badRequest('SIZE_NOT_IN_MODEL', 'فيه مقاس مش تبع الموديل ده');
      const [flows, cells, makers] = await Promise.all([
        this.moves.findFlows({ seriesId: dto.seriesId, itemId: dto.itemId }),
        this.outputs.findCells(dto.seriesId, dto.itemId, [step.id], week),
        this.outputs.findMakers(dto.seriesId, dto.itemId, [step.id], week),
      ]);
      const reach = new Map(
        reachOf(
          flows.filter((f) => f.part === step.part),
          stage.no,
        ).map((r) => [r.sizeItemId, r.reached]),
      );
      const changes = dto.lines
        .map((l) => {
          const ofSize = cells.filter((c) => c.sizeItemId === l.itemId);
          const now = ofSize.find((c) => c.workstationId === machine.id)?.qty ?? 0;
          const all = ofSize.reduce((s, c) => s + c.total, 0);
          return { ...l, now, max: now + Math.max(0, (reach.get(l.itemId) ?? 0) - all) };
        })
        .filter((l) => l.qty !== l.now);
      if (changes.length === 0) return answer();

      const over = changes.find((l) => l.qty > l.now && l.qty > l.max);
      if (over) {
        const size = sizeOf.get(over.itemId)!;
        throw badRequest(
          'OUTPUT_ABOVE_REACHED',
          `مقاس ${size}: أكتر عدد ينفع هنا ${over.max}، على قد اللي وصل المرحلة`,
          { itemId: over.itemId, size, max: over.max },
          `Size ${size}: the most that fits here is ${over.max}, for the pieces that reached the stage`,
        );
      }

      const at = { workstationId: machine.id, stepId: step.id, seriesId: series.id };
      const common = { note: reason, clientRequestId: dto.clientRequestId, createdById: userId };
      const rows: NewOutput[] = [];
      const more = changes.filter((l) => l.qty > l.now);
      if (more.length > 0) {
        if (!machine.isActive || !step.isActive || machine.stepId !== step.id)
          throw conflict(
            'WORKSTATION_CHANGED',
            'المكنة دي وقفت أو بقت على خطوة تانية. تقدر تقلّل إنتاجها القديم بس',
          );
        const workerId = isCurrent
          ? machine.worker?.id
          : await this.workstations.findWorkerIn(machine.id, week);
        if (!workerId)
          throw badRequest(
            'NO_WORKER_ON_MACHINE',
            isCurrent
              ? 'مفيش صنايعي على المكنة دي. اختار مين عليها الأول'
              : 'ماكانش فيه صنايعي على المكنة دي في الأسبوع ده',
            undefined,
            isCurrent
              ? 'There is no craftsman on this machine. Choose who is on it first'
              : 'There was no craftsman on this machine in that week',
          );
        const workDate = isCurrent ? cairoDate(new Date()) : thursdayOf(week);
        for (const l of more)
          rows.push({
            ...at,
            ...common,
            workerId,
            workDate,
            itemId: l.itemId,
            qty: l.qty - l.now,
          });
      }
      const takes: { size: string | undefined; worker: string; qty: number }[] = [];
      for (const l of changes.filter((c) => c.qty < c.now)) {
        const by = makersOf(makers, { ...at, sizeItemId: l.itemId });
        const take = takeFrom(by, l.now - l.qty, l.takeFrom);
        if (!take)
          throw conflict(
            'CHOOSE_WORKER',
            `مقاس ${sizeOf.get(l.itemId)} اشتغل فيه أكتر من صنايعي. حدد العدد يتخصم من مين`,
            { itemId: l.itemId, size: sizeOf.get(l.itemId), less: l.now - l.qty, makers: by },
            `More than one craftsman worked on size ${sizeOf.get(l.itemId)}. Choose whose pieces go`,
          );
        if (by.length > 1)
          for (const [id, qty] of take)
            takes.push({
              size: sizeOf.get(l.itemId),
              worker: by.find((m) => m.id === id)!.name,
              qty,
            });
        for (const e of await this.outputs.findEntries({ ...at, itemId: l.itemId }, week)) {
          const less = take.get(e.workerId) ?? 0;
          const qty = Math.min(less, e.left);
          if (qty === 0) continue;
          rows.push({
            ...at,
            ...common,
            workerId: e.workerId,
            workDate: e.workDate,
            itemId: l.itemId,
            qty: -qty,
            reversesOutputId: e.id,
          });
          take.set(e.workerId, less - qty);
        }
      }
      const [first] = await this.outputs.append(rows);
      const counts = (pick: (l: (typeof changes)[number]) => number) =>
        changes.map((l) => ({ size: sizeOf.get(l.itemId), qty: pick(l) }));
      const what = {
        seriesNo: formatSeriesNo(series.factory.seriesPrefix, series.no),
        workstation: machine.code,
        step: step.nameAr,
        week: week.from,
      };
      await this.audit.record({
        action: isCurrent ? OUTPUT : CORRECT,
        entityType: 'ProductionOutput',
        entityId: first,
        factoryId,
        before: { ...what, counts: counts((l) => l.now) },
        after: {
          ...what,
          counts: counts((l) => l.qty),
          ...(takes.length > 0 ? { takenFrom: takes } : {}),
        },
        reason,
      });
      return answer();
    });
  }

  /** The week a date falls in, or the running one. */
  weekFrom(date: string | undefined): Week {
    const now = weekNow();
    const week = date ? weekOf(date) : now;
    if (week.from > now.from) throw badRequest('WEEK_NOT_STARTED', 'الأسبوع ده لسه مابدأش');
    return week;
  }
}
