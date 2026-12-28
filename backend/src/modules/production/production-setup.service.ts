import { Injectable } from '@nestjs/common';
import { normalizeSearch } from '../../common/arabic-search';
import { badRequest, conflict, notFound } from '../../common/errors';
import { activeWhere } from '../../common/list-query';
import { RequestContext } from '../../common/request-context';
import { isUniqueViolation } from '../../prisma/errors';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../rbac/access.service';
import { PermissionService } from '../rbac/permission.service';
import { FactoryRepository } from '../structure/factory.repository';
import { UserRepository } from '../users/user.repository';
import type {
  CreateStepDto,
  CreateWorkerDto,
  CreateWorkstationDto,
  OrderStepsDto,
  ProductionListQuery,
  SetSupervisorDto,
  UpdateStageDto,
  UpdateStepDto,
  UpdateWorkerDto,
  UpdateWorkstationDto,
} from './production-setup.dto';
import { ProductionStageRepository } from './production-stage.repository';
import { StageSupervisorRepository } from './stage-supervisor.repository';
import { WorkerRepository } from './worker.repository';
import { WorkstationRepository } from './workstation.repository';

const VIEW = 'production.view' as const;
const SETUP = 'production.setup' as const;

/** The stages whose work is recorded step by step: craftsmen, finishing, ironing. */
const STAGES_WITH_STEPS: readonly number[] = [4, 5, 6];

/**
 * What production needs before a series can move: stages and steps (one list for the company), then the machines,
 * craftsmen and supervisors of each factory. Nothing is deleted, only stopped.
 */
@Injectable()
export class ProductionSetupService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly stages: ProductionStageRepository,
    private readonly workstations: WorkstationRepository,
    private readonly workers: WorkerRepository,
    private readonly supervisors: StageSupervisorRepository,
    private readonly factories: FactoryRepository,
    private readonly users: UserRepository,
    private readonly access: AccessService,
    private readonly perms: PermissionService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  // ───────────────────────────── stages and steps ─────────────────────────────

  listStages() {
    return this.stages.findAllWithSteps();
  }

  async updateStage(id: string, dto: UpdateStageDto) {
    await this.access.requireAllScope(SETUP);
    return this.tx.run(async () => {
      const before = await this.stageOrThrow(id);
      const after = await this.stages.update(id, dto);
      await this.record('ProductionStage', id, null, before, after);
      return after;
    });
  }

  async createStep(dto: CreateStepDto) {
    await this.access.requireAllScope(SETUP);
    return this.tx.run(async () => {
      await this.stages.lock(dto.stageId);
      const stage = await this.stageOrThrow(dto.stageId);
      if (!STAGES_WITH_STEPS.includes(stage.no))
        throw badRequest('STAGE_WITHOUT_STEPS', 'المرحلة دي مالهاش خطوات');
      const steps = await this.stages.findSteps(dto.stageId, dto.part);
      const after = await this.stages.createStep({
        ...dto,
        sortOrder: Math.max(0, ...steps.map((s) => s.sortOrder)) + 1,
        createdById: this.ctx.userId,
      });
      await this.record('ProductionStep', after.id, null, null, after);
      return after;
    });
  }

  async updateStep(id: string, dto: UpdateStepDto) {
    await this.access.requireAllScope(SETUP);
    return this.tx.run(async () => {
      const before = await this.stepOrThrow(id);
      const after = await this.stages.updateStep(id, dto);
      await this.record('ProductionStep', id, null, before, after);
      return after;
    });
  }

  async setStepActive(id: string, isActive: boolean) {
    await this.access.requireAllScope(SETUP);
    return this.tx.run(async () => {
      const before = await this.stepOrThrow(id);
      if (!isActive) {
        const machines = await this.workstations.countActiveOnStep(id);
        if (machines > 0)
          throw conflict(
            'STEP_HAS_WORKSTATIONS',
            `فيه ${machines} مكنة شغالة على الخطوة دي. انقلها لخطوة تانية أو وقّفها الأول`,
            { machines },
            `${machines} active machine(s) are on this step. Move them to another step or stop them first`,
          );
      }
      const after = await this.stages.updateStep(id, { isActive });
      await this.record('ProductionStep', id, null, before, after);
      return after;
    });
  }

  async orderSteps(dto: OrderStepsDto) {
    await this.access.requireAllScope(SETUP);
    return this.tx.run(async () => {
      await this.stages.lock(dto.stageId);
      const stage = await this.stageOrThrow(dto.stageId);
      const steps = await this.stages.findSteps(dto.stageId, dto.part);
      const known = new Set(steps.map((s) => s.id));
      if (dto.stepIds.length !== steps.length || dto.stepIds.some((id) => !known.has(id)))
        throw conflict('STEPS_CHANGED', 'الخطوات اتغيّرت من شوية. حدّث الصفحة ورتّبها تاني');
      for (const [i, id] of dto.stepIds.entries())
        await this.stages.updateStep(id, { sortOrder: i + 1 });
      const after = await this.stages.findSteps(dto.stageId, dto.part);
      const names = (list: typeof steps) => list.map((s) => s.nameAr);
      await this.record(
        'ProductionStage',
        stage.id,
        null,
        { part: dto.part, steps: names(steps) },
        { part: dto.part, steps: names(after) },
      );
      return after;
    });
  }

  // ───────────────────────────── machines ─────────────────────────────

  async listWorkstations(q: ProductionListQuery) {
    const scope = await this.access.visible([VIEW], q.factoryId);
    return this.workstations.findVisible(scope, activeWhere(q.active));
  }

  createWorkstation(dto: CreateWorkstationDto) {
    return this.tx.run(async () => {
      await this.requireFactory(dto.factoryId);
      await this.activeStepOrThrow(dto.stepId);
      if (await this.workstations.findByCode(dto.factoryId, dto.code)) throw workstationCodeTaken();
      const after = await this.workstations
        .create({ ...dto, createdById: this.ctx.userId })
        .catch((e) => {
          throw isUniqueViolation(e) ? workstationCodeTaken() : e;
        });
      await this.record('Workstation', after.id, dto.factoryId, null, after);
      return after;
    });
  }

  /** A new step counts from now on: what the machine made before stays on the old one. */
  updateWorkstation(id: string, dto: UpdateWorkstationDto) {
    return this.tx.run(async () => {
      const before = await this.workstationOrThrow(id);
      if (dto.stepId && dto.stepId !== before.stepId) await this.activeStepOrThrow(dto.stepId);
      const after = await this.workstations.update(id, { kind: dto.kind, stepId: dto.stepId });
      await this.record('Workstation', id, after.factoryId, before, after);
      return after;
    });
  }

  /** A stopped machine has nobody on it. */
  setWorkstationActive(id: string, isActive: boolean) {
    return this.tx.run(async () => {
      const before = await this.workstationOrThrow(id);
      if (isActive) await this.activeStepOrThrow(before.stepId);
      else await this.workstations.closeAssignments({ workstationId: id }, this.ctx.userId);
      const after = await this.workstations.update(id, { isActive });
      await this.record('Workstation', id, after.factoryId, before, after);
      return after;
    });
  }

  // ───────────────────────────── craftsmen ─────────────────────────────

  async listWorkers(q: ProductionListQuery) {
    const scope = await this.access.visible([VIEW], q.factoryId);
    return this.workers.findVisible(scope, activeWhere(q.active));
  }

  createWorker(dto: CreateWorkerDto) {
    return this.tx.run(async () => {
      await this.requireFactory(dto.factoryId);
      await this.assertWorkerName(dto.factoryId, dto.name);
      const after = await this.workers
        .create({ ...dto, createdById: this.ctx.userId })
        .catch(workerNameRace);
      await this.record('Worker', after.id, dto.factoryId, null, after);
      return after;
    });
  }

  updateWorker(id: string, dto: UpdateWorkerDto) {
    return this.tx.run(async () => {
      const before = await this.workerOrThrow(id);
      if (before.isActive) await this.assertWorkerName(before.factoryId, dto.name, id);
      const after = await this.workers.update(id, { name: dto.name }).catch(workerNameRace);
      await this.record('Worker', id, before.factoryId, before, after);
      return after;
    });
  }

  /** A stopped craftsman leaves the pickers and any machine; what they made stays theirs. */
  setWorkerActive(id: string, isActive: boolean) {
    return this.tx.run(async () => {
      const before = await this.workerOrThrow(id);
      if (isActive) await this.assertWorkerName(before.factoryId, before.name, id);
      else await this.workstations.closeAssignments({ workerId: id }, this.ctx.userId);
      const after = await this.workers.update(id, { isActive }).catch(workerNameRace);
      await this.record('Worker', id, before.factoryId, before, after);
      return after;
    });
  }

  // ───────────────────────────── supervisors ─────────────────────────────

  async listSupervisors(q: ProductionListQuery) {
    return this.supervisors.findVisible(await this.access.visible([VIEW], q.factoryId));
  }

  /** Who can answer for a stage: the users allowed to move work in that factory. */
  async supervisorCandidates(factoryId: string) {
    await this.access.require(SETUP, { factoryId });
    const holders = await this.users.findIdsHoldingPermission('production.move', new Date());
    const allowed: string[] = [];
    for (const id of holders)
      if (await this.perms.can(id, 'production.move', { factoryId })) allowed.push(id);
    return this.supervisors.findUsers(allowed);
  }

  setSupervisor(dto: SetSupervisorDto) {
    return this.tx.run(async () => {
      await this.requireFactory(dto.factoryId);
      const stages = await this.stages.findByIds(dto.stageIds);
      if (stages.length !== dto.stageIds.length) throw notFound('المرحلة غير موجودة');
      if (stages.length > 0) {
        const candidates = await this.supervisorCandidates(dto.factoryId);
        if (!candidates.some((u) => u.id === dto.userId))
          throw badRequest(
            'NOT_A_SUPERVISOR',
            'المستخدم ده مش مسموح له يسلّم شغل في المصنع ده. اديله دور «مشرف تشغيل» الأول',
          );
      }
      const before = await this.supervisors.findStageIds(dto.factoryId, dto.userId);
      const beforeStages = await this.stages.findByIds(before);
      await this.supervisors.setStages(dto.factoryId, dto.userId, dto.stageIds, this.ctx.userId);
      const names = (list: typeof stages) => list.map((s) => s.nameAr);
      await this.record(
        'StageSupervisor',
        dto.userId,
        dto.factoryId,
        { stages: names(beforeStages) },
        { stages: names(stages) },
      );
      return { factoryId: dto.factoryId, userId: dto.userId, stageIds: stages.map((s) => s.id) };
    });
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private record(
    entityType: string,
    entityId: string,
    factoryId: string | null,
    before: unknown,
    after: unknown,
  ) {
    return this.audit.record({ action: SETUP, entityType, entityId, factoryId, before, after });
  }

  private async requireFactory(factoryId: string) {
    await this.access.require(SETUP, { factoryId });
    const factory = await this.factories.findById(factoryId);
    if (!factory?.isActive) throw badRequest('FACTORY_NOT_FOUND', 'المصنع غير موجود أو موقوف');
  }

  private async stageOrThrow(id: string) {
    const stage = await this.stages.findById(id);
    if (!stage) throw notFound('المرحلة غير موجودة', 'Stage not found');
    return stage;
  }

  private async stepOrThrow(id: string) {
    const step = await this.stages.lockStep(id);
    if (!step) throw notFound('الخطوة غير موجودة', 'Step not found');
    return step;
  }

  private async activeStepOrThrow(id: string) {
    const step = await this.stages.lockStep(id);
    if (!step?.isActive) throw badRequest('STEP_NOT_FOUND', 'الخطوة غير موجودة أو موقوفة');
  }

  /** Loads it, then checks the caller's scope: another factory's machine answers 403. */
  private async workstationOrThrow(id: string) {
    await this.workstations.lock(id);
    const w = await this.workstations.findById(id);
    if (!w) throw notFound('المكنة غير موجودة', 'Machine not found');
    await this.access.require(SETUP, { factoryId: w.factoryId });
    return w;
  }

  private async workerOrThrow(id: string) {
    await this.workers.lock(id);
    const w = await this.workers.findById(id);
    if (!w) throw notFound('الصنايعي غير موجود', 'Craftsman not found');
    await this.access.require(SETUP, { factoryId: w.factoryId });
    return w;
  }

  /** The pickers show only the name, so two active craftsmen of a factory cannot look the same. */
  private async assertWorkerName(factoryId: string, name: string, exceptId?: string) {
    const key = normalizeSearch(name);
    const others = await this.workers.findActiveNames(factoryId);
    if (others.some((w) => w.id !== exceptId && normalizeSearch(w.name) === key))
      throw workerNameTaken();
  }
}

const workstationCodeTaken = () =>
  conflict('CODE_EXISTS', 'الكود ده مستخدم على مكنة تانية في المصنع');
const workerNameTaken = () =>
  conflict('WORKER_NAME_EXISTS', 'فيه صنايعي شغال بنفس الاسم. زوّد اسم الأب أو اللقب');
const workerNameRace = (e: unknown): never => {
  throw isUniqueViolation(e) ? workerNameTaken() : e;
};
