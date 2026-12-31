import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { grantNewKeys } from '../prisma/bootstrap/roles';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { auditCount, createApp, http, login, makeUser, type LoggedIn } from './helpers';
import { at } from './production-helpers';

/** 2019-01-05 is a Saturday. Today is the Thursday after it, so 2018-12-29 is the week being paid. */
const NOW = '2019-01-10T12:00:00+02:00';
const [PAYING, RUNNING, NEXT] = ['2018-12-29', '2019-01-05', '2019-01-12'];

/** WG-01 to WG-04, and who may do it. */
describe('wages: prices and the start week (e2e)', () => {
  const prisma = new PrismaClient();
  let app: INestApplication;
  let steps: { id: string; nameAr: string }[];
  const as = {} as Record<
    'owner' | 'accountant' | 'manager' | 'keeper' | 'boss' | 'owner1',
    LoggedIn
  >;

  beforeAll(async () => {
    app = await createApp();
    const who = async (role: string, factoryCode?: string) =>
      login(app, (await makeUser(prisma, { role, factoryCode })).username);
    as.owner = await who('owner');
    as.owner1 = await who('owner', 'F1');
    as.accountant = await who('accountant');
    as.manager = await who('warehouse_manager');
    as.keeper = await who('storekeeper');
    as.boss = await who('production_supervisor');
    steps = await prisma.productionStep.findMany({
      where: { part: 'JACKET', stage: { no: 4 } },
      orderBy: { sortOrder: 'asc' },
    });
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  type Who = keyof typeof as;
  const send = (who: Who, method: 'get' | 'put' | 'post', path: string, body?: object) =>
    at(NOW, async () => http(app)[method](`/wages${path}`).set(as[who].auth).send(body));
  const start = (startWeek: string, who: Who = 'owner') =>
    send(who, 'put', '/setup/start-week', { startWeek });
  const save = (fromWeek: string, prices: Record<string, string | number>, who: Who = 'owner') =>
    send(who, 'put', '/prices', {
      fromWeek,
      prices: Object.entries(prices).map(([stepId, price]) => ({ stepId, price })),
    });
  const priceIn = async (week: string, stepId: string) =>
    (await send('owner', 'get', `/prices?fromWeek=${week}`)).body.steps.find(
      (s: { id: string }) => s.id === stepId,
    );

  it('WG-04: nothing opens before a start week, which is a Saturday up to the next one', async () => {
    const before = await send('owner', 'get', '/setup');
    expect(before.body).toEqual({
      startWeek: null,
      canChange: true,
      today: '2019-01-10',
      weeks: { paying: PAYING, running: RUNNING },
    });
    expect((await send('owner', 'get', '/prices')).body.code).toBe('WAGES_NOT_STARTED');
    expect((await save(PAYING, { [steps[0].id]: 14 })).body.code).toBe('WAGES_NOT_STARTED');
    expect((await start('2019-01-06')).body.code).toBe('NOT_A_SATURDAY');
    expect((await start('2019-01-19')).body.code).toBe('WEEK_TOO_FAR');
    expect((await start(PAYING, 'accountant')).status).toBe(403);
    expect((await start(PAYING, 'owner1')).status).toBe(403); // It is for the whole company.
    expect((await start(RUNNING)).status).toBe(200);
    expect((await start(PAYING)).status).toBe(200); // Nobody was paid yet.
    expect((await send('accountant', 'get', '/setup')).body.startWeek).toBe(PAYING);
    expect(await auditCount(prisma, { action: 'wages.prices', entityType: 'Setting' })).toBe(2);
  });

  it('WG-01: a price holds from its week on, and the first one also before it', async () => {
    const [a, b] = steps.map((s) => s.id);
    expect((await save(RUNNING, { [a]: '7.25', [b]: 12 })).status).toBe(200);
    expect(await priceIn(PAYING, a)).toMatchObject({ price: '7.25', made: 0, later: null });
    expect((await save(NEXT, { [a]: '8' })).status).toBe(200);
    expect(await priceIn(RUNNING, a)).toMatchObject({
      price: '7.25',
      later: { fromWeek: NEXT, price: '8.00' },
    });
    expect((await priceIn(NEXT, a)).price).toBe('8.00');
    expect((await priceIn(NEXT, b)).price).toBe('12.00');
    expect((await priceIn(NEXT, steps[2].id)).price).toBeNull();

    // The same week again: one row, and the old value in the activity log.
    expect((await save(NEXT, { [a]: '8.50' })).status).toBe(200);
    expect(await prisma.wagePrice.count({ where: { stepId: a } })).toBe(2);
    const [log] = await prisma.auditLog.findMany({
      where: { entityType: 'WagePrice', entityId: a },
      orderBy: { id: 'desc' },
      take: 1,
    });
    expect([log.before, log.after]).toEqual([{ price: '8.00' }, { price: '8.50' }]);
  });

  it('refuses an earlier week, a zero, a third decimal and an unknown step, and saves nothing', async () => {
    const [, , c, d] = steps.map((s) => s.id);
    const rows = await prisma.wagePrice.count();
    expect((await save('2018-12-22', { [c]: 5 })).body.code).toBe('PRICE_WEEK');
    expect((await save('2019-01-19', { [c]: 5 })).body.code).toBe('PRICE_WEEK');
    expect((await save(PAYING, { [c]: 5, [d]: 0 })).body.code).toBe('BAD_PRICE');
    expect((await save(PAYING, { [c]: '5.125' })).status).toBe(400);
    const nobody = '00000000-0000-4000-8000-000000000000';
    expect((await save(PAYING, { [c]: 5, [nobody]: 5 })).body.code).toBe('STEP_NOT_FOUND');
    expect(await prisma.wagePrice.count()).toBe(rows);
  });

  it('only the owner writes prices, the accounts read them, and nobody else sees the module', async () => {
    expect((await send('accountant', 'get', '/prices')).status).toBe(200);
    expect((await save(PAYING, { [steps[2].id]: 5 }, 'accountant')).status).toBe(403);
    expect((await save(PAYING, { [steps[2].id]: 5 }, 'owner1')).status).toBe(403);
    for (const who of ['manager', 'keeper', 'boss'] as const) {
      expect((await send(who, 'get', '/setup')).status).toBe(403);
      expect((await send(who, 'get', '/prices')).status).toBe(403);
      expect((await save(PAYING, { [steps[2].id]: 5 }, who)).status).toBe(403);
      expect((await start(PAYING, who)).status).toBe(403);
    }
  });

  it('an upgrade gives the keys to the owner and the accounts, once', async () => {
    const keys = ['wages.view', 'wages.advance', 'wages.pay', 'wages.prices'];
    await prisma.rolePermission.deleteMany({ where: { permissionKey: { in: keys } } });
    const marker = await prisma.setting.findUniqueOrThrow({
      where: { key: 'seed.roleKeysApplied' },
    });
    await prisma.setting.update({
      where: { key: marker.key },
      data: { value: (marker.value as string[]).filter((k) => !k.includes(':wages.')) },
    });
    const added = await grantNewKeys(prisma);
    expect(added.filter((k) => !k.startsWith('super_admin')).sort()).toEqual([
      'accountant:wages.advance',
      'accountant:wages.pay',
      'accountant:wages.view',
      'owner:wages.advance',
      'owner:wages.pay',
      'owner:wages.prices',
      'owner:wages.view',
    ]);
    expect(await grantNewKeys(prisma)).toEqual([]);
    await app.get(PermissionService).invalidateAll();
    expect((await send('accountant', 'get', '/prices')).status).toBe(200);
  });
});
