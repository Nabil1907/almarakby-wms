import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { PrismaClient, ProductionPart } from '@prisma/client';
import { buildSearchText } from '../src/common/arabic-search';
import { factoryIds, http, login, makeUser, rndBaseCode, type LoggedIn } from './helpers';

export interface Person extends LoggedIn {
  id: string;
}
export interface TestModel {
  id: string;
  /** Size SKU ids by size. */
  sizes: Record<string, string>;
}
export interface TestCard {
  id: string;
  seriesId: string;
  itemId: string;
  stageId: string;
  parts: ProductionPart[];
  started: boolean;
  qty: number;
  sizes: { itemId: string; size: string; JACKET?: number; TROUSERS?: number }[];
  supervisor: { id: string } | null;
  since: string | null;
  days: number;
  lateDays: number;
  missing: Partial<Record<ProductionPart, number>>;
}

/** People, models and series for the tests of production, all made fresh. */
export async function productionWorld(app: INestApplication, prisma: PrismaClient) {
  const f = await factoryIds(prisma);
  const stages = await prisma.productionStage.findMany({ orderBy: { no: 'asc' } });
  const stage = (no: number) => stages[no - 1].id;
  const person = async (role: string, factoryCode?: string): Promise<Person> => {
    const user = await makeUser(prisma, { role, factoryCode });
    return { id: user.id, ...(await login(app, user.username)) };
  };
  const manager = await person('warehouse_manager');
  const owner = await person('owner');
  /** Supervisors of F1: `boss` answers for every stage, `next` for stages 2 to 7. */
  const boss = await person('production_supervisor', 'F1');
  const next = await person('production_supervisor', 'F1');
  const other = await person('production_supervisor', 'F2');
  const link = (userId: string, factoryId: string, nos: number[]) =>
    prisma.stageSupervisor.createMany({
      data: nos.map((no) => ({ stageId: stage(no), factoryId, userId })),
    });
  await link(boss.id, f.F1, [1, 2, 3, 4, 5, 6, 7]);
  await link(next.id, f.F1, [2, 3, 4, 5, 6, 7]);
  await link(other.id, f.F2, [1, 2, 3, 4, 5, 6, 7]);

  const model = async (
    parts: ProductionPart[] = ['JACKET', 'TROUSERS'],
    sizes = ['48', '50', '52'],
  ): Promise<TestModel> => {
    const category = await prisma.category.findUniqueOrThrow({ where: { code: 'FINISHED' } });
    const unit = await prisma.unit.findUniqueOrThrow({ where: { code: 'PC' } });
    const code = rndBaseCode();
    const base = await prisma.itemBase.create({
      data: {
        code,
        nameAr: `بدلة ${code}`,
        nameEn: `Suit ${code}`,
        categoryId: category.id,
        stockUnitId: unit.id,
        purchaseUnitId: unit.id,
        productionParts: parts,
        searchText: buildSearchText(code),
      },
    });
    const named = { variantNameAr: 'كحلي', variantNameEn: 'Navy' };
    const parent = await prisma.item.create({
      data: { code: `${code}-00`, baseId: base.id, ...named, colorHex: '#1f2a44' },
    });
    const skus: Record<string, string> = {};
    for (const size of sizes)
      skus[size] = (
        await prisma.item.create({
          data: {
            code: `${code}-${size}`,
            baseId: base.id,
            parentItemId: parent.id,
            size,
            ...named,
          },
        })
      ).id;
    return { id: parent.id, sizes: skus };
  };

  /** An open series with these planned counts. */
  const series = async (
    plan: { model: TestModel; qty: Record<string, number> }[],
    factoryId = f.F1,
  ) => {
    const res = await http(app)
      .post('/series')
      .set(manager.auth)
      .send({
        factoryId,
        plan: plan.flatMap((p) =>
          Object.entries(p.qty).map(([size, plannedQty]) => ({
            itemId: p.model.sizes[size],
            plannedQty,
          })),
        ),
      })
      .expect(201);
    return res.body as { id: string; displayNo: string };
  };

  /** A finished goods store that is already working. */
  const store = async (factoryId = f.F1) => {
    const tag = randomUUID().slice(0, 6).toUpperCase();
    return prisma.warehouse.create({
      data: {
        factoryId,
        code: `PF${tag}`,
        nameAr: `مخزن تام ${tag}`,
        nameEn: `Finished ${tag}`,
        kind: 'FINISHED',
        liveFrom: new Date('2015-01-01'),
      },
    });
  };

  const post = (path: string, body: object, who: LoggedIn = boss) =>
    http(app).post(`/production${path}`).set(who.auth).send(body);
  const get = (path: string, who: LoggedIn = boss) =>
    http(app).get(`/production${path}`).set(who.auth);

  const start = (seriesId: string, m: TestModel, who: LoggedIn = boss) =>
    post('/start', { seriesId, itemId: m.id, clientRequestId: randomUUID() }, who);
  const move = (
    seriesId: string,
    m: TestModel,
    part: ProductionPart,
    from: number,
    to: number,
    qty: Record<string, number>,
    extra: object = {},
    who: LoggedIn = boss,
  ) =>
    post(
      '/hand-over',
      {
        seriesId,
        itemId: m.id,
        part,
        fromStageId: stage(from),
        toStageId: stage(to),
        supervisorId: next.id,
        clientRequestId: randomUUID(),
        lines: Object.entries(qty).map(([size, n]) => ({ itemId: m.sizes[size], qty: n })),
        ...extra,
      },
      who,
    );
  const cardsOf = async (seriesId: string, who: LoggedIn = boss): Promise<TestCard[]> =>
    ((await get('/board', who).expect(200)).body.cards as TestCard[]).filter(
      (c) => c.seriesId === seriesId,
    );
  const cardAt = async (seriesId: string, no: number, part?: ProductionPart) =>
    (await cardsOf(seriesId)).find(
      (c) => c.stageId === stage(no) && (!part || c.parts.includes(part)),
    );

  return {
    f,
    stage,
    stages,
    person,
    link,
    manager,
    owner,
    boss,
    next,
    other,
    model,
    series,
    store,
    post,
    get,
    start,
    move,
    cardsOf,
    cardAt,
  };
}
export type ProductionWorld = Awaited<ReturnType<typeof productionWorld>>;

/** Runs `work` as if it were that moment. Only the clock of this process changes. */
export async function at<T>(moment: string, work: () => Promise<T>): Promise<T> {
  jest.useFakeTimers({
    now: new Date(moment),
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });
  try {
    return await work();
  } finally {
    jest.useRealTimers();
  }
}
