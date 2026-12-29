import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import ExcelJS from 'exceljs';
import { DocumentPdfService } from '../src/modules/documents/document-pdf.service';
import { ProductionLateService } from '../src/modules/production/production-late.service';
import { createApp, http, login, makeUser, type LoggedIn } from './helpers';
import { at, productionWorld, type ProductionWorld, type TestModel } from './production-helpers';
import { binary } from './stock-helpers';

/** PS-22 the two papers, PS-23 the morning notice, PS-24 the reports, and PS-26 for their routes. */
describe('production papers, notice and reports (e2e)', () => {
  const prisma = new PrismaClient();
  let app: INestApplication;
  let w: ProductionWorld;
  let step: { id: string; nameAr: string };

  beforeAll(async () => {
    app = await createApp();
    w = await productionWorld(app, prisma);
    step = await prisma.productionStep.findFirstOrThrow({
      where: { stageId: w.stage(4), part: 'JACKET', isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const machine = () =>
    prisma.workstation.create({
      data: { factoryId: w.f.F1, kind: 'MACHINE', stepId: step.id, code: tag() },
    });
  const tag = () => randomUUID().slice(0, 8).toUpperCase();
  const worker = () => prisma.worker.create({ data: { factoryId: w.f.F1, name: `أحمد ${tag()}` } });
  const put = (machineId: string, workerId: string) =>
    http(app)
      .put(`/production/workstations/${machineId}/worker`)
      .set(w.boss.auth)
      .send({ workerId })
      .expect(200);
  const record = (machineId: string, seriesId: string, m: TestModel, qty: Record<string, number>) =>
    w
      .post('/output', {
        clientRequestId: randomUUID(),
        workstationId: machineId,
        stepId: step.id,
        seriesId,
        itemId: m.id,
        week: new Date().toISOString().slice(0, 10),
        lines: Object.entries(qty).map(([size, n]) => ({ itemId: m.sizes[size], qty: n })),
      })
      .expect(200);
  /** Its jackets are with the craftsmen, its trousers still at cutting. */
  const atCraftsmen = async (qty: Record<string, number>) => {
    const model = await w.model();
    const s = await w.series([{ model, qty }]);
    await w.start(s.id, model).expect(200);
    await w.move(s.id, model, 'JACKET', 1, 4, qty, { note: 'للتجربة' }).expect(200);
    return { model, s };
  };

  describe('PS-22 the production card', () => {
    const spy = () =>
      jest
        .spyOn(app.get(DocumentPdfService), 'renderProductionCard')
        .mockResolvedValue(Buffer.from('%PDF'));

    it('has a page for each size with only the counts of that size, and a barcode', async () => {
      const { model, s } = await atCraftsmen({ '48': 10, '50': 16 });
      await w.move(s.id, model, 'JACKET', 4, 5, { '48': 4 }).expect(200);
      const print = spy();
      await w.get(`/cards/${s.id}/${model.id}/pdf`).expect(200);
      const data = print.mock.calls[0][0];
      expect(data.doc.seriesNo).toBe(s.displayNo);
      expect(data.barcode).toMatch(/^<svg/);
      expect(data.copies).toEqual([{ labelAr: '', labelEn: '' }]);
      // The size 52 of the model is not in this series.
      expect(data.pages.map((p) => [p.size, p.planned])).toEqual([
        ['48', 10],
        ['50', 16],
      ]);
      const [p48, p50] = data.pages.map((p) => p.stages.map((x) => x.lines[0]));
      expect(p48).toHaveLength(7);
      expect(p48[0]).toMatchObject({ part: 'جاكت', count: 10, partial: false });
      expect(p48[0].delivered).toMatch(/^\d\d\/\d\d$/);
      expect(p48[3]).toMatchObject({ count: 10, partial: true });
      expect(p48[4]).toMatchObject({ count: 4, delivered: null });
      expect(p50[3]).toMatchObject({ count: 16, delivered: null, partial: false });
      expect(p50[4]).toMatchObject({ count: null, received: null });
      // The skipped stage stays empty.
      expect(p48[1]).toMatchObject({ count: null, received: null, delivered: null });
      const trousers = data.pages[0].stages.map((x) => x.lines[1]);
      expect(trousers[0]).toMatchObject({ part: 'بنطلون', count: 10, delivered: null });
      expect(trousers[3].count).toBeNull();
      expect(JSON.stringify(data)).not.toMatch(/price|cost|wage/i);
    });

    it('is an empty form before the start', async () => {
      const model = await w.model(['JACKET']);
      const s = await w.series([{ model, qty: { '52': 6 } }]);
      const print = spy();
      await w.get(`/cards/${s.id}/${model.id}/pdf`).expect(200);
      const [page] = print.mock.calls[0][0].pages;
      expect(page).toMatchObject({ size: '52', planned: 6 });
      for (const stage of page.stages)
        expect(stage.lines).toEqual([
          expect.objectContaining({ part: 'جاكت', count: null, received: null, notes: '' }),
        ]);
    });

    it('is a real PDF, for those who see the factory', async () => {
      const { model, s } = await atCraftsmen({ '48': 2 });
      const path = `/cards/${s.id}/${model.id}/pdf`;
      const res = await w
        .get(path)
        .buffer(true)
        .parse(binary as never)
        .expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      await w.get(path, w.other).expect(403);
      await w.get(path, await login(app, 'acct')).expect(403);
    }, 30_000);
  });

  describe('PS-22 the weekly sheet', () => {
    const paper = (query = '', who?: LoggedIn, factoryId = w.f.F1, no = 4) =>
      w.get(
        `/output/weekly/pdf?factoryId=${factoryId}&stageId=${w.stage(no)}${query}`,
        who ?? w.boss,
      );
    const spy = () =>
      jest
        .spyOn(app.get(DocumentPdfService), 'renderProductionWeekly')
        .mockResolvedValue(Buffer.from('%PDF'));

    it('has a row for each machine and series, with everyone who worked on it', async () => {
      const [a, b] = [await atCraftsmen({ '48': 10 }), await atCraftsmen({ '50': 6 })];
      const [m, idle] = [await machine(), await machine()];
      const [p, q, gone] = [await worker(), await worker(), await worker()];
      await put(m.id, gone.id);
      await record(m.id, a.s.id, a.model, { '48': 3 });
      await record(m.id, a.s.id, a.model, { '48': 0 });
      await put(m.id, p.id);
      await record(m.id, a.s.id, a.model, { '48': 4 });
      await put(m.id, q.id);
      await record(m.id, a.s.id, a.model, { '48': 9 });
      await record(m.id, b.s.id, b.model, { '50': 6 });
      const print = spy();
      await paper().expect(200);
      const data = print.mock.calls[0][0];
      const rows = data.tables[0].rows.filter((r) => r.machine === `مكنة ${m.code}`);
      const bySeries = (no: string) => rows.find((r) => r.series === no);
      expect(rows).toHaveLength(2);
      // Whoever's count was taken back is not on it.
      expect(bySeries(a.s.displayNo)).toMatchObject({
        no: 1,
        step: step.nameAr,
        workers: [p.name, q.name],
        bySize: { '48': 9 },
      });
      expect(bySeries(b.s.displayNo)).toMatchObject({ workers: [q.name], bySize: { '50': 6 } });
      // A machine without output still has a line to write on.
      expect(data.tables[0].rows.filter((r) => r.machine === `مكنة ${idle.code}`)).toEqual([
        expect.objectContaining({ series: null, workers: [], bySize: {} }),
      ]);
      expect(data.sizes.slice(0, 1).concat(data.sizes.slice(-1))).toEqual(['44', '64']);
      expect(data.tables[0].total).toBe(
        data.tables[0].rows.flatMap((r) => Object.values(r.bySize)).reduce((x, y) => x + y, 0),
      );
    });

    it('prints empty, with the machines and whoever is on them now', async () => {
      const { model, s } = await atCraftsmen({ '48': 5 });
      const [m, p] = [await machine(), await worker()];
      await put(m.id, p.id);
      await record(m.id, s.id, model, { '48': 5 });
      const print = spy();
      await paper('&blank=1').expect(200);
      const [table] = print.mock.calls[0][0].tables;
      expect(table.total).toBeNull();
      expect(table.rows.every((r) => r.series === null)).toBe(true);
      expect(table.rows.find((r) => r.machine === `مكنة ${m.code}`)!.workers).toEqual([p.name]);
    });

    it('finishing and ironing have both parts on one paper', async () => {
      const print = spy();
      for (const no of [5, 6]) await paper('', w.boss, w.f.F1, no).expect(200);
      for (const [data] of print.mock.calls)
        expect(data.tables.map((x) => x.titleEn)).toEqual(['Jacket steps', 'Trousers steps']);
    });

    it('is a real PDF, refused for another factory, a stage without steps and a future week', async () => {
      const res = await paper('&blank=1')
        .buffer(true)
        .parse(binary as never)
        .expect(200);
      expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      await paper('', w.other).expect(403);
      await paper('', w.boss, w.f.F2).expect(403);
      await paper('', w.boss, w.f.F1, 1).expect(404);
      await paper('&week=2099-01-03').expect(400);
      await paper('&blank=yes').expect(400);
      await paper('', await login(app, 'acct')).expect(403);
    }, 30_000);
  });

  describe('PS-23 the morning notice', () => {
    const told = async (userId: string) =>
      (await prisma.notification.findMany({ where: { userId, type: 'production.late' } })).map(
        (n) => ({ ...(n.payload as { titleAr: string; titleEn: string }), key: n.dedupeKey }),
      );

    /** 2018 is before everything the other tests made, so only these cards can be late. */
    it('goes once a day to those who answer for the factory, with the number of late cards', async () => {
      const late = app.get(ProductionLateService);
      const [here, there] = [await w.person('warehouse_manager'), await w.person('owner')];
      const onlyF2 = await w.person('warehouse_manager', 'F2');
      const admin = await prisma.user.findFirstOrThrow({ where: { isSuperAdmin: true } });
      const model = await w.model();
      const s = await w.series([{ model, qty: { '48': 5 } }]);
      // Saturday. Nothing is late on the day itself.
      await at('2018-01-06T09:00:00Z', async () => {
        await w.start(s.id, model).expect(200);
        await late.runDaily();
      });
      expect(await told(here.id)).toEqual([]);

      await at('2018-01-24T06:00:00Z', async () => {
        expect(await late.runDaily()).toBeGreaterThan(0);
        expect(await late.runDaily()).toBe(0); // The same morning again.
      });
      for (const who of [here, there]) {
        const [n, ...more] = await told(who.id);
        expect(more).toEqual([]);
        expect(n.key).toBe('production.late:2018-01-24');
        // Its jackets and its trousers.
        expect(n.titleAr).toMatch(/^كارتين متأخرين في مراحل التشغيل: /);
        expect(n.titleEn).toMatch(/^2 late cards in production: /);
      }
      for (const id of [onlyF2.id, w.boss.id, admin.id]) expect(await told(id)).toEqual([]);

      // Friday is off; Saturday tells again.
      await at('2018-01-26T06:00:00Z', async () => expect(await late.runDaily()).toBe(0));
      await at('2018-01-27T06:00:00Z', async () => {
        await late.runDaily();
      });
      expect(await told(here.id)).toHaveLength(2);
    });
  });

  describe('PS-24 the reports', () => {
    interface Report {
      columns: { key: string; type: string }[];
      rows: Record<string, string | null>[];
      totals: Record<string, string>;
    }
    const run = async (key: string, query: object = {}, who: LoggedIn = w.owner) =>
      (await http(app).get(`/reports/${key}`).query(query).set(who.auth).expect(200))
        .body as Report;

    it('craftsmen-output: who made how much, between two days, with a total', async () => {
      const { model, s } = await atCraftsmen({ '48': 10, '50': 8 });
      const m = await machine();
      const p = await prisma.worker.create({
        data: { factoryId: w.f.F1, name: `أيمن حمزة ${tag()}` },
      });
      await put(m.id, p.id);
      await record(m.id, s.id, model, { '48': 10, '50': 3 });
      await record(m.id, s.id, model, { '50': 1 });
      // Typed another way: ا for أ, ه for ة.
      const r = await run('craftsmen-output', { q: p.name.replace('أ', 'ا').replace('ة', 'ه') });
      expect(r.rows).toEqual([
        expect.objectContaining({
          workerAr: p.name,
          machineAr: `مكنة ${m.code}`,
          machineEn: `Machine ${m.code}`,
          stepAr: step.nameAr,
          partEn: 'Jacket',
          series: s.displayNo,
          count: '11',
        }),
      ]);
      expect(r.totals).toEqual({ count: '11' });
      const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo' }).format(
        new Date(),
      );
      const between = async (from: string, to: string) =>
        (await run('craftsmen-output', { q: s.displayNo, from, to })).rows.filter(
          (x) => x.series === s.displayNo,
        );
      expect(await between(today, today)).toHaveLength(1);
      expect(await between('2018-01-01', '2018-01-02')).toHaveLength(0);
    });

    it('series-in-production: where every started card is, for how long, and if it is late', async () => {
      const model = await w.model();
      const s = await w.series([{ model, qty: { '48': 5 } }]);
      const mine = async (who: LoggedIn = w.owner) => {
        const code = (await prisma.item.findUniqueOrThrow({ where: { id: model.id } })).code;
        return (await run('series-in-production', { q: code }, who)).rows;
      };
      expect(await mine()).toEqual([]); // Not started.
      await at('2019-02-02T09:00:00Z', () => w.start(s.id, model).expect(200));
      await w.move(s.id, model, 'JACKET', 1, 2, { '48': 5 }).expect(200);
      const rows = await mine();
      const of = (part: string) => rows.find((r) => r.partEn === part);
      expect(rows).toHaveLength(2);
      expect(of('Jacket')).toMatchObject({
        series: s.displayNo,
        stageAr: 'الترقيم',
        count: '5',
        days: '0',
        lateEn: 'No',
      });
      expect(of('Trousers')).toMatchObject({ stageAr: 'القص', lateAr: 'متأخر' });
      expect(Number(of('Trousers')!.days)).toBeGreaterThan(1000);
    });

    it('go to Excel, carry no money, and stay inside one’s own factories', async () => {
      const { s } = await atCraftsmen({ '48': 1 });
      const u = await makeUser(prisma, { role: 'accountant', factoryCode: 'F2' });
      const f2 = await login(app, u.username, u.password);
      for (const key of ['craftsmen-output', 'series-in-production']) {
        expect((await run(key)).columns.map((c) => c.type)).not.toContain('money');
        const f1 = (await prisma.factory.findUniqueOrThrow({ where: { id: w.f.F1 } })).nameEn;
        expect((await run(key, {}, f2)).rows.filter((r) => r.factoryEn === f1)).toEqual([]);
        await http(app)
          .get(`/reports/${key}`)
          .query({ factoryId: w.f.F1 })
          .set(f2.auth)
          .expect(403);
        await http(app).get(`/reports/${key}`).set(w.boss.auth).expect(403);
      }
      const file = await http(app)
        .get('/reports/series-in-production/xlsx')
        .query({ lang: 'en', q: s.displayNo })
        .set(w.owner.auth)
        .buffer(true)
        .parse(binary as never)
        .expect(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(file.body);
      expect((wb.worksheets[0].getRow(1).values as string[]).slice(1)).toEqual([
        'Series',
        'Factory',
        'Code',
        'Item',
        'Part',
        'Stage',
        'Count',
        'Days in the stage',
        'Late?',
      ]);
    });
  });
});
