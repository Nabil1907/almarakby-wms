import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { PrismaClient, WageAdvanceKind, WorkstationKind } from '@prisma/client';
import example from './fixtures/example-week.json';
import { http, login, makeUser, rndBaseCode, type LoggedIn } from './helpers';
import { at } from './production-helpers';

export interface Person extends LoggedIn {
  id: string;
}
export interface Craftsman {
  id: string;
  name: string;
  /** Their machines by the step each one makes. */
  machines: Record<string, string>;
}
const date = (day: string) => new Date(`${day}T00:00:00Z`);

/** Two factories of their own, so the figures of a page hold nothing but what a test put there. */
export async function wageWorld(app: INestApplication, prisma: PrismaClient, now: string) {
  /** The moment every request is sent at; a test moves it on. */
  const clock = { now };
  const factory = async (nameAr: string) => {
    const code = `W${randomUUID().slice(0, 6).toUpperCase()}`;
    return prisma.factory.create({ data: { code, nameAr, nameEn: code, seriesPrefix: 'S' } });
  };
  const [mine, other] = [await factory('مصنع أول'), await factory('مصنع تاني')];
  const jacket = await prisma.productionStep.findMany({
    where: { part: 'JACKET', stage: { no: 4 } },
    orderBy: { sortOrder: 'asc' },
  });
  const step = (nameAr: string) => {
    const found = jacket.find((s) => s.nameAr === nameAr);
    if (!found) throw new Error(`no step ${nameAr}`);
    return found.id;
  };
  const person = async (role: string, factoryCode?: string): Promise<Person> => {
    const user = await makeUser(prisma, { role, factoryCode });
    return { id: user.id, ...(await at(clock.now, () => login(app, user.username))) };
  };
  const roleOf = async (...keys: string[]) => {
    const code = `r_${randomUUID().slice(0, 8)}`;
    await prisma.role.create({
      data: {
        code,
        nameAr: code,
        nameEn: code,
        rolePermissions: { create: keys.map((permissionKey) => ({ permissionKey })) },
      },
    });
    return code;
  };
  const owner = await person('owner');

  const category = await prisma.category.findUniqueOrThrow({ where: { code: 'FINISHED' } });
  const unit = await prisma.unit.findUniqueOrThrow({ where: { code: 'PC' } });
  const code = rndBaseCode();
  const named = { nameAr: code, nameEn: code, searchText: code.toLowerCase() };
  const base = await prisma.itemBase.create({
    data: {
      code,
      ...named,
      categoryId: category.id,
      stockUnitId: unit.id,
      purchaseUnitId: unit.id,
    },
  });
  const variant = { variantNameAr: 'كحلي', variantNameEn: 'Navy', baseId: base.id };
  const parent = await prisma.item.create({ data: { code: `${code}-00`, ...variant } });
  const item = await prisma.item.create({
    data: { code: `${code}-48`, size: '48', parentItemId: parent.id, ...variant },
  });

  const craftsman = async (
    name: string,
    stations: { kind?: WorkstationKind; code: string; step: string }[],
    factoryId = mine.id,
  ): Promise<Craftsman> => {
    const { id } = await prisma.worker.create({ data: { name, factoryId } });
    const machines: Record<string, string> = {};
    for (const s of stations) {
      const m = await prisma.workstation.create({
        data: {
          factoryId,
          code: s.code,
          kind: s.kind ?? 'MACHINE',
          stepId: step(s.step),
          assignments: { create: { workerId: id, createdById: owner.id } },
        },
      });
      machines[s.step] = m.id;
    }
    return { id, name, machines };
  };
  const seriesNo = new Map<string, string>();
  const series = async (factoryId: string, no: number) => {
    const key = `${factoryId} ${no}`;
    if (!seriesNo.has(key))
      seriesNo.set(key, (await prisma.series.create({ data: { factoryId, no } })).id);
    return seriesNo.get(key)!;
  };
  /** One row of the output ledger; fewer pieces point at the row they come off. */
  const made = async (
    who: Craftsman,
    day: string,
    stepName: string,
    qty: number,
    extra: { series?: number; reverses?: string } = {},
  ) => {
    const { factoryId } = await prisma.worker.findUniqueOrThrow({ where: { id: who.id } });
    return prisma.productionOutput.create({
      data: {
        workerId: who.id,
        workstationId: who.machines[stepName],
        stepId: step(stepName),
        seriesId: await series(factoryId, extra.series ?? 1),
        itemId: item.id,
        qty,
        workDate: date(day),
        reversesOutputId: extra.reverses,
        clientRequestId: randomUUID(),
        createdById: owner.id,
      },
    });
  };
  const took = (
    who: Craftsman,
    day: string,
    amount: number | string,
    kind: WageAdvanceKind = 'POCKET',
  ) =>
    prisma.wageAdvance.create({
      data: {
        id: randomUUID(),
        workerId: who.id,
        kind,
        amount,
        takenOn: date(day),
        createdById: owner.id,
      },
    });

  type Request = [who: Person, method: 'get' | 'post' | 'put', path: string, body?: object];
  const sendNow = async (...[who, method, path, body]: Request) =>
    http(app)[method](`/wages${path}`).set(who.auth).send(body);
  const send = (...request: Request) => at(clock.now, () => sendNow(...request));
  /** Several at the same moment: one clock for all of them. */
  const sendTogether = (requests: Request[]) =>
    at(clock.now, () => Promise.all(requests.map((r) => sendNow(...r))));
  const startFrom = async (startWeek: string) => {
    const res = await send(owner, 'put', '/setup/start-week', { startWeek });
    if (res.status !== 200) throw new Error(JSON.stringify(res.body));
  };
  const setPrices = (fromWeek: string, prices: Record<string, number | string>) =>
    send(owner, 'put', '/prices', {
      fromWeek,
      prices: Object.entries(prices).map(([name, price]) => ({ stepId: step(name), price })),
    });
  const change = (
    who: { id: string },
    amount: string,
    loaded = '0',
    kind: WageAdvanceKind = 'POCKET',
    id = randomUUID(),
  ) => ({ id, workerId: who.id, kind, amount, loaded });

  return {
    clock,
    mine,
    other,
    owner,
    step,
    person,
    roleOf,
    craftsman,
    made,
    took,
    send,
    sendTogether,
    startFrom,
    setPrices,
    change,
  };
}
export type WageWorld = Awaited<ReturnType<typeof wageWorld>>;

/** The invented week of the design: its people, machines, output, money and prices. */
export async function loadExample(w: WageWorld): Promise<Record<string, Craftsman>> {
  const { from } = example.week;
  // Something of the week before is in it, so pay starts from that one.
  await w.startFrom('2026-12-19');
  const priced = example.prices.filter((p) => p.price !== null);
  await w.setPrices(from, Object.fromEntries(priced.map((p) => [p.step, p.price!])));
  const people: Record<string, Craftsman> = {};
  for (const c of example.craftsmen) {
    const steps = [...new Set(c.output.map((o) => o.step))];
    const codes = c.stations.replace('مكنة', '').replace('ترابيزة', '').split(' و');
    const who = await w.craftsman(
      c.name,
      codes.map((x, i) => ({
        code: x.trim(),
        kind: c.stations.startsWith('ترابيزة') ? 'TABLE' : 'MACHINE',
        step: steps[i],
      })),
    );
    people[c.name] = who;
    for (const o of c.output)
      await w.made(who, o.date, o.step, o.qty, { series: Number(o.series.slice(1)) });
    const before = 'beforeThisWeek' in c ? c.beforeThisWeek!.pocketMoney : [];
    for (const m of [...before, ...c.pocketMoney]) await w.took(who, m.date, m.amount);
    for (const m of c.advances) await w.took(who, m.date, m.amount, 'ADVANCE');
  }
  return people;
}
export { example };
