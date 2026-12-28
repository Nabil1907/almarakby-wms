import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient, type ProductionPart } from '@prisma/client';
import { seedProduction } from '../prisma/bootstrap/production';
import { createMissingRoles, grantNewKeys } from '../prisma/bootstrap/roles';
import {
  auditCount,
  createApp,
  factoryIds,
  http,
  login,
  makeUser,
  rndBaseCode,
  rndEn,
  rndName,
  type LoggedIn,
} from './helpers';

/** PS-01, PS-02, PS-03 and PS-26 for everything that has to be there before a series can move. */
describe('production setup (e2e)', () => {
  const prisma = new PrismaClient();
  let app: INestApplication;
  let f: Record<'F1' | 'F2', string>;
  /** Holds production.setup for all factories. */
  let manager: LoggedIn;
  /** Holds production.setup in F1 only. */
  let f1Manager: LoggedIn;
  /** View, move and output in F1: no setup. */
  let supervisor: LoggedIn;
  let supervisorId: string;
  /** No production key at all. */
  let storekeeper: LoggedIn;

  const missing = '00000000-0000-4000-8000-000000000000';

  beforeAll(async () => {
    app = await createApp();
    f = await factoryIds(prisma);
    const as = async (role: string, factoryCode?: string) => {
      const user = await makeUser(prisma, { role, factoryCode });
      return { id: user.id, session: await login(app, user.username) };
    };
    manager = (await as('warehouse_manager')).session;
    f1Manager = (await as('warehouse_manager', 'F1')).session;
    const s = await as('production_supervisor', 'F1');
    supervisor = s.session;
    supervisorId = s.id;
    storekeeper = (await as('storekeeper', 'F1')).session;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const get = (path: string, who = manager) => http(app).get(`/production${path}`).set(who.auth);
  const send = (
    method: 'post' | 'patch' | 'put',
    path: string,
    body: object = {},
    who: LoggedIn = manager,
  ) => http(app)[method](`/production${path}`).set(who.auth).send(body);

  const stageNo = (no: number) =>
    prisma.productionStage.findUniqueOrThrow({
      where: { no },
      include: { steps: { orderBy: { sortOrder: 'asc' } } },
    });
  const stepOf = async (no: number, part: ProductionPart, i = 0) =>
    (await stageNo(no)).steps.filter((s) => s.part === part && s.isActive)[i];
  let seq = 0;
  const code = () => `M${++seq}`;
  const machine = async (factoryId = f.F1, stepId?: string) =>
    (
      await send('post', '/workstations', {
        factoryId,
        code: code(),
        kind: 'MACHINE',
        stepId: stepId ?? (await stepOf(4, 'JACKET')).id,
      }).expect(201)
    ).body as { id: string; code: string; stepId: string };
  const worker = async (factoryId = f.F1) =>
    (await send('post', '/workers', { factoryId, name: rndName('صنايعي') }).expect(201)).body as {
      id: string;
      name: string;
    };
  const putOn = (workstationId: string, workerId: string) =>
    prisma.workstationAssignment.create({
      data: { workstationId, workerId, createdById: supervisorId },
    });

  describe('PS-01 stages and steps', () => {
    it('has the seven stages in order, with steps in stages 4 to 6 and none for trousers craftsmen', async () => {
      const { body } = await get('/stages', supervisor).expect(200);
      expect(body.map((s: { nameAr: string }) => s.nameAr)).toEqual([
        'القص',
        'الترقيم',
        'المكبس',
        'الصنايعية',
        'التشطيب',
        'المكواة',
        'التلبيس',
      ]);
      expect(body.map((s: { lateAfterDays: number }) => s.lateAfterDays)).toEqual([
        3, 2, 2, 6, 3, 2, 2,
      ]);
      const steps = (no: number, part: string) =>
        body[no - 1].steps.filter((s: { part: string }) => s.part === part).length;
      expect([1, 2, 3, 7].map((no) => body[no - 1].steps.length)).toEqual([0, 0, 0, 0]);
      expect(steps(4, 'JACKET')).toBe(11);
      expect(steps(4, 'TROUSERS')).toBe(0);
      for (const no of [5, 6])
        for (const part of ['JACKET', 'TROUSERS']) expect(steps(no, part)).toBeGreaterThan(0);
    });

    it('an upgrade keeps an edited name, limit and role, and adds only what is missing', async () => {
      const stage = await stageNo(2);
      await send('patch', `/stages/${stage.id}`, { nameAr: 'النمر', lateAfterDays: 9 }).expect(200);
      const role = await prisma.role.findUniqueOrThrow({
        where: { code: 'production_supervisor' },
      });
      await prisma.role.update({ where: { id: role.id }, data: { nameAr: 'مشرف الصالة' } });
      await prisma.rolePermission.deleteMany({
        where: { roleId: role.id, permissionKey: 'production.output' },
      });

      expect(await createMissingRoles(prisma)).toEqual([]);
      expect(await seedProduction(prisma)).toBe(0);
      await grantNewKeys(prisma);

      expect(await stageNo(2)).toMatchObject({ nameAr: 'النمر', lateAfterDays: 9 });
      const after = await prisma.role.findUniqueOrThrow({
        where: { id: role.id },
        include: { rolePermissions: true },
      });
      expect(after.nameAr).toBe('مشرف الصالة');
      expect(after.rolePermissions.map((p) => p.permissionKey).sort()).toEqual([
        'production.move',
        'production.view',
      ]);

      await send('patch', `/stages/${stage.id}`, { nameAr: stage.nameAr, lateAfterDays: 2 });
      await prisma.rolePermission.create({
        data: { roleId: role.id, permissionKey: 'production.output' },
      });
    });

    it('adds, renames, orders, stops and starts steps, and writes each to the audit log', async () => {
      const stage = await stageNo(4);
      const add = async () =>
        (
          await send('post', '/steps', {
            stageId: stage.id,
            part: 'TROUSERS',
            nameAr: rndName('خطوة'),
            nameEn: rndEn('Step'),
          }).expect(201)
        ).body as { id: string; sortOrder: number };
      const [a, b] = [await add(), await add()];
      expect([a.sortOrder, b.sortOrder]).toEqual([1, 2]);

      await send('patch', `/steps/${a.id}`, { nameAr: 'الحزام' }).expect(200);
      const order = { stageId: stage.id, part: 'TROUSERS', stepIds: [b.id, a.id] };
      const ordered = await send('put', '/steps/order', order).expect(200);
      expect(ordered.body.map((s: { id: string }) => s.id)).toEqual([b.id, a.id]);
      expect(ordered.body[1].nameAr).toBe('الحزام');

      for (const stepIds of [[b.id], [b.id, a.id, missing]]) {
        const res = await send('put', '/steps/order', { ...order, stepIds }).expect(409);
        expect(res.body.code).toBe('STEPS_CHANGED');
      }
      await send('post', `/steps/${b.id}/deactivate`).expect(200);
      expect(
        (await prisma.productionStep.findUniqueOrThrow({ where: { id: b.id } })).isActive,
      ).toBe(false);
      await send('post', `/steps/${b.id}/activate`).expect(200);
      expect(await auditCount(prisma, { entityType: 'ProductionStep', entityId: b.id })).toBe(3);
      expect(await auditCount(prisma, { entityType: 'ProductionStage', entityId: stage.id })).toBe(
        1,
      );
    });

    it('refuses a step in a stage without steps, and a limit out of range', async () => {
      const body = { stageId: (await stageNo(1)).id, part: 'JACKET', nameAr: 'خطوة', nameEn: 'St' };
      expect((await send('post', '/steps', body).expect(400)).body.code).toBe(
        'STAGE_WITHOUT_STEPS',
      );
      const stage = await stageNo(1);
      for (const lateAfterDays of [0, 1.5, 61])
        await send('patch', `/stages/${stage.id}`, { lateAfterDays }).expect(400);
    });

    it('does not stop a step while a machine works on it', async () => {
      const step = await stepOf(5, 'JACKET');
      const m = await machine(f.F1, step.id);
      const res = await send('post', `/steps/${step.id}/deactivate`).expect(409);
      expect(res.body).toMatchObject({ code: 'STEP_HAS_WORKSTATIONS', details: { machines: 1 } });
      await send('post', `/workstations/${m.id}/deactivate`).expect(200);
      await send('post', `/steps/${step.id}/deactivate`).expect(200);
      // Its machine cannot come back on a stopped step.
      const back = await send('post', `/workstations/${m.id}/activate`).expect(400);
      expect(back.body.code).toBe('STEP_NOT_FOUND');
      await send('post', `/steps/${step.id}/activate`).expect(200);
    });
  });

  describe('PS-02 machines', () => {
    it('takes a number once per factory, in any case, and several machines on one step', async () => {
      const step = await stepOf(4, 'JACKET');
      const body = { factoryId: f.F1, code: 'aa-7', kind: 'TABLE', stepId: step.id };
      const { body: made } = await send('post', '/workstations', body).expect(201);
      expect(made).toMatchObject({ code: 'AA-7', kind: 'TABLE', worker: null, isActive: true });
      expect((await send('post', '/workstations', body).expect(409)).body.code).toBe('CODE_EXISTS');
      await send('post', '/workstations', { ...body, factoryId: f.F2 }).expect(201);
      await send('post', '/workstations', { ...body, code: 'AA-8' }).expect(201);
      expect(await auditCount(prisma, { entityType: 'Workstation', entityId: made.id })).toBe(1);
    });

    it('gives one success and one CODE_EXISTS when two people add the same number at once', async () => {
      const body = {
        factoryId: f.F1,
        code: 'RACE-1',
        kind: 'MACHINE',
        stepId: (await stepOf(4, 'JACKET')).id,
      };
      const all = await Promise.all([1, 2, 3].map(() => send('post', '/workstations', body)));
      expect(all.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    });

    it('moves to another step, and ignores nothing it cannot change', async () => {
      const m = await machine();
      const step = await stepOf(4, 'JACKET', 3);
      const { body } = await send('patch', `/workstations/${m.id}`, { stepId: step.id }).expect(
        200,
      );
      expect(body.step.id).toBe(step.id);
      await send('patch', `/workstations/${m.id}`, { code: 'NEW' }).expect(400);
      await send('patch', `/workstations/${m.id}`, { stepId: missing }).expect(400);
    });

    it('takes the craftsman off a machine that is stopped, and keeps the history', async () => {
      const [m, w] = [await machine(), await worker()];
      await putOn(m.id, w.id);
      const listed = await get('/workstations');
      expect(listed.body.find((x: { id: string }) => x.id === m.id).worker).toEqual({
        id: w.id,
        name: w.name,
      });
      const { body } = await send('post', `/workstations/${m.id}/deactivate`).expect(200);
      expect(body).toMatchObject({ isActive: false, worker: null });
      const [row] = await prisma.workstationAssignment.findMany({ where: { workstationId: m.id } });
      expect(row.toAt).not.toBeNull();
      const active = await get('/workstations');
      expect(active.body.map((x: { id: string }) => x.id)).not.toContain(m.id);
      const all = await get('/workstations?active=all');
      expect(all.body.map((x: { id: string }) => x.id)).toContain(m.id);
    });

    it('the database allows one open craftsman per machine', async () => {
      const m = await machine();
      const [a, b] = [await worker(), await worker()];
      await putOn(m.id, a.id);
      await expect(putOn(m.id, b.id)).rejects.toMatchObject({ code: 'P2002' });
    });
  });

  describe('PS-03 craftsmen and supervisors', () => {
    it('refuses a second active craftsman with the same name in the factory', async () => {
      const w = await worker();
      const same = { factoryId: f.F1, name: `  ${w.name.replace('صنايعي', 'صنايعى')} ` };
      const res = await send('post', '/workers', same).expect(409);
      expect(res.body.code).toBe('WORKER_NAME_EXISTS');
      await send('post', '/workers', { ...same, factoryId: f.F2 }).expect(201);

      await send('post', `/workers/${w.id}/deactivate`).expect(200);
      await send('post', '/workers', { factoryId: f.F1, name: w.name }).expect(201);
      // The first one cannot come back under a name that is taken now, only after a rename.
      await send('post', `/workers/${w.id}/activate`).expect(409);
      await send('patch', `/workers/${w.id}`, { name: `${w.name} الكبير` }).expect(200);
      await send('post', `/workers/${w.id}/activate`).expect(200);
      expect(await auditCount(prisma, { entityType: 'Worker', entityId: w.id })).toBe(4);
    });

    it('a stopped craftsman leaves the list and every machine they are on', async () => {
      const w = await worker();
      const machines = [await machine(), await machine()];
      for (const m of machines) await putOn(m.id, w.id);
      await send('post', `/workers/${w.id}/deactivate`).expect(200);
      const rows = await prisma.workstationAssignment.findMany({ where: { workerId: w.id } });
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.toAt !== null)).toBe(true);
      const { body } = await get('/workers');
      expect(body.map((x: { id: string }) => x.id)).not.toContain(w.id);
    });

    it('links a user to stages, replaces the set, and takes them off without deleting', async () => {
      const [cutting, dressing] = [await stageNo(1), await stageNo(7)];
      const link = (stageIds: string[], userId = supervisorId) =>
        send('put', '/supervisors', { factoryId: f.F1, userId, stageIds });
      const mine = async () =>
        (await get('/supervisors')).body
          .filter((s: { userId: string }) => s.userId === supervisorId)
          .map((s: { stageId: string }) => s.stageId);

      await link([cutting.id, dressing.id]).expect(200);
      expect(await mine()).toEqual([cutting.id, dressing.id]);
      await link([dressing.id]).expect(200);
      expect(await mine()).toEqual([dressing.id]);
      await link([]).expect(200);
      expect(await mine()).toEqual([]);
      expect(await prisma.stageSupervisor.count({ where: { userId: supervisorId } })).toBe(2);
      expect(
        await auditCount(prisma, { entityType: 'StageSupervisor', entityId: supervisorId }),
      ).toBe(3);
      await link([missing]).expect(404);
    });

    it('offers and accepts only users who may move work in that factory', async () => {
      const { body } = await get(`/supervisors/candidates?factoryId=${f.F1}`).expect(200);
      const ids = body.map((u: { id: string }) => u.id);
      expect(ids).toContain(supervisorId);
      const admin = await prisma.user.findUniqueOrThrow({ where: { username: 'admin' } });
      expect(ids).not.toContain(admin.id);
      const f2 = await get(`/supervisors/candidates?factoryId=${f.F2}`).expect(200);
      expect(f2.body.map((u: { id: string }) => u.id)).not.toContain(supervisorId);

      const stageIds = [(await stageNo(1)).id];
      const outsider = await makeUser(prisma, { role: 'storekeeper', factoryCode: 'F1' });
      for (const [factoryId, userId] of [
        [f.F2, supervisorId],
        [f.F1, outsider.id],
        [f.F1, admin.id],
      ]) {
        const res = await send('put', '/supervisors', { factoryId, userId, stageIds }).expect(400);
        expect(res.body.code).toBe('NOT_A_SUPERVISOR');
      }
    });
  });

  describe('PS-26 each person sees and changes their own factory', () => {
    it('lists only the factories of the user, and refuses asking for another', async () => {
      const [m1, m2] = [await machine(f.F1), await machine(f.F2)];
      const [w1, w2] = [await worker(f.F1), await worker(f.F2)];
      const chief = await makeUser(prisma, { role: 'production_supervisor', factoryCode: 'F2' });
      await send('put', '/supervisors', {
        factoryId: f.F2,
        userId: chief.id,
        stageIds: [(await stageNo(3)).id],
      }).expect(200);
      for (const [path, seen, hidden] of [
        ['/workstations', m1.id, m2.id],
        ['/workers', w1.id, w2.id],
        ['/supervisors', null, null],
      ] as const) {
        const { body } = await get(path, supervisor).expect(200);
        expect(body.every((x: { factoryId: string }) => x.factoryId === f.F1)).toBe(true);
        const ids = body.map((x: { id: string }) => x.id);
        if (seen) expect(ids).toContain(seen);
        if (hidden) expect(ids).not.toContain(hidden);
        await get(`${path}?factoryId=${f.F2}`, supervisor).expect(403);
      }
      await get(`/supervisors/candidates?factoryId=${f.F2}`, f1Manager).expect(403);
    });

    it('refuses every write on another factory, and changes nothing', async () => {
      const [m, w] = [await machine(f.F2), await worker(f.F2)];
      const stepId = (await stepOf(4, 'JACKET')).id;
      const before = await prisma.auditLog.count({
        where: { action: 'production.setup', result: 'SUCCESS' },
      });
      const writes: ['post' | 'patch' | 'put', string, object][] = [
        ['post', '/workstations', { factoryId: f.F2, code: 'ZZ-1', kind: 'IRON', stepId }],
        ['patch', `/workstations/${m.id}`, { kind: 'IRON' }],
        ['post', `/workstations/${m.id}/deactivate`, {}],
        ['post', `/workstations/${m.id}/activate`, {}],
        ['post', '/workers', { factoryId: f.F2, name: 'صنايعي غريب' }],
        ['patch', `/workers/${w.id}`, { name: 'اسم تاني' }],
        ['post', `/workers/${w.id}/deactivate`, {}],
        ['post', `/workers/${w.id}/activate`, {}],
        ['put', '/supervisors', { factoryId: f.F2, userId: supervisorId, stageIds: [] }],
      ];
      for (const [method, path, body] of writes)
        expect([path, (await send(method, path, body, f1Manager)).status]).toEqual([path, 403]);
      expect(
        await prisma.auditLog.count({ where: { action: 'production.setup', result: 'SUCCESS' } }),
      ).toBe(before);
    });

    it('stages and steps are one list for the company: a manager of one factory cannot change them', async () => {
      const stage = await stageNo(5);
      const step = stage.steps[0];
      const writes: ['post' | 'patch' | 'put', string, object][] = [
        ['patch', `/stages/${stage.id}`, { lateAfterDays: 4 }],
        ['post', '/steps', { stageId: stage.id, part: 'JACKET', nameAr: 'خطوة', nameEn: 'Step' }],
        ['put', '/steps/order', { stageId: stage.id, part: 'JACKET', stepIds: [step.id] }],
        ['patch', `/steps/${step.id}`, { nameAr: 'خطوة' }],
        ['post', `/steps/${step.id}/deactivate`, {}],
        ['post', `/steps/${step.id}/activate`, {}],
      ];
      for (const [method, path, body] of writes)
        for (const who of [f1Manager, supervisor, storekeeper])
          expect([path, (await send(method, path, body, who)).status]).toEqual([path, 403]);
    });

    it('needs production.view to read and production.setup to write', async () => {
      for (const path of ['/stages', '/workstations', '/workers', '/supervisors']) {
        await get(path, supervisor).expect(200);
        await get(path, storekeeper).expect(403);
        await http(app).get(`/production${path}`).expect(401);
      }
      await get(`/supervisors/candidates?factoryId=${f.F1}`, supervisor).expect(403);
      await send('post', '/workers', { factoryId: f.F1, name: 'صنايعي جديد' }, supervisor).expect(
        403,
      );
    });
  });

  it('an item says which pieces are followed: at least one, both by default', async () => {
    const admin = await login(app, 'admin');
    const category = await prisma.category.findUniqueOrThrow({ where: { code: 'FINISHED' } });
    const unit = await prisma.unit.findUniqueOrThrow({ where: { code: 'PC' } });
    const tag = randomUUID().slice(0, 6);
    const { body } = await http(app)
      .post('/item-bases')
      .set(admin.auth)
      .send({
        code: rndBaseCode(),
        nameAr: `موديل ${tag}`,
        nameEn: `Model ${tag}`,
        categoryId: category.id,
        stockUnitId: unit.id,
        purchaseUnitId: unit.id,
        purchaseFactor: 1,
      })
      .expect(201);
    expect(body.productionParts).toEqual(['JACKET', 'TROUSERS']);
    const patch = (productionParts: unknown) =>
      http(app).patch(`/item-bases/${body.id}`).set(admin.auth).send({ productionParts });
    expect((await patch(['JACKET']).expect(200)).body.productionParts).toEqual(['JACKET']);
    for (const bad of [[], ['VEST'], ['JACKET', 'JACKET'], 'JACKET']) await patch(bad).expect(400);
  });
});
