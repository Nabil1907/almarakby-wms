import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { DocumentPdfService } from '../src/modules/documents/document-pdf.service';
import { HtmlPdfRenderer } from '../src/modules/documents/html-pdf-renderer';
import { createApp } from './helpers';
import { example, loadExample, wageWorld, type Craftsman, type WageWorld } from './wages-helpers';

/** WG-16 and WG-17 on the example week. */
describe('wages: the two papers (e2e)', () => {
  const prisma = new PrismaClient();
  const WEEK = example.week.from;
  let app: INestApplication;
  let w: WageWorld;
  let people: Record<string, Craftsman>;
  let listPath: string;
  const statementPath = (name: string) => `/workers/${people[name].id}/statement/pdf?week=${WEEK}`;

  beforeAll(async () => {
    app = await createApp();
    w = await wageWorld(app, prisma, `${example.week.payday}T10:00:00+02:00`);
    people = await loadExample(w);
    listPath = `/payday/pdf?factoryId=${w.mine.id}&week=${WEEK}`;
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const spy = (method: 'renderWageList' | 'renderWageStatement') =>
    jest.spyOn(app.get(DocumentPdfService), method).mockResolvedValue(Buffer.from('%PDF'));
  const list = async () => {
    const print = spy('renderWageList') as jest.SpyInstance;
    expect((await w.send(w.owner, 'get', listPath)).status).toBe(200);
    return print.mock.calls[0][0];
  };
  const statement = async (name: string) => {
    const print = spy('renderWageStatement') as jest.SpyInstance;
    expect((await w.send(w.owner, 'get', statementPath(name))).status).toBe(200);
    return print.mock.calls[0][0];
  };

  it('WG-16: has everyone of the week, with the sums of the page', async () => {
    const paper = await list();
    expect(paper.doc).toMatchObject({ from: WEEK, payday: example.week.payday });
    expect(paper.rows).toHaveLength(example.craftsmen.length);
    const row = (name: string) => paper.rows.find((r: { name: string }) => r.name === name);
    expect(row('محمود')).toMatchObject({ pay: '2,560', taken: '1,100', net: '1,460', note: null });
    // What was owed from before is in what was taken, and named.
    expect(row('نادر').parts).toContainEqual({ label: 'قديم', amount: '150' });
    expect(row('رجب')).toMatchObject({ net: '-220', note: 'يترحّل للقبض اللي بعده' });
    expect(row('ميرفت')).toMatchObject({ pay: null, net: null });
    expect(paper.totals).toMatchObject({
      pieces: '1,414',
      pay: '17,036',
      net: '10,806',
      people: 8,
    });
  });

  it('WG-17: has the work, the money, what is from before, and the sum', async () => {
    const mahmoud = await statement('محمود');
    const [work, money, before] = mahmoud.tables;
    expect(work.work[0]).toMatchObject({
      day: '28/12',
      weekday: 'الاثنين',
      qty: 52,
      amount: '832',
    });
    expect(work.workTotal).toEqual({ pieces: 160, pay: '2,560' });
    expect([money.money.length, before]).toEqual([5, undefined]);
    expect(mahmoud.sum.at(-1)).toEqual({ label: 'يقبض', amount: '1,460' });
    expect(mahmoud.doc.paidBy).toBe('');
    jest.restoreAllMocks();

    const nader = await statement('نادر');
    expect(nader.tables[2].money).toEqual([
      expect.objectContaining({ day: '24/12', kind: 'مصروف', amount: '150', corrects: null }),
    ]);
    jest.restoreAllMocks();
    expect((await statement('رجب')).sum.at(-1)).toEqual({
      label: 'عليه للأسبوع الجاي',
      amount: '220',
    });
    jest.restoreAllMocks();
    expect((await statement('ميرفت')).sum.at(-1)).toMatchObject({ amount: 'لسه' });
  });

  it('names whoever paid, once it was paid', async () => {
    const payment = { id: randomUUID(), workerId: people['محمود'].id, net: '1460' };
    const body = { factoryId: w.mine.id, week: WEEK, people: [payment] };
    expect((await w.send(w.owner, 'post', '/settlements', body)).status).toBe(200);
    const { fullNameAr } = await prisma.user.findUniqueOrThrow({ where: { id: w.owner.id } });
    const paper = await statement('محمود');
    expect(paper.doc.paidBy).toBe(fullNameAr);
    expect(paper.sum.at(-1)).toEqual({ label: 'قبض', amount: '1,460' });
  });

  it('are real PDFs', async () => {
    for (const path of [listPath, statementPath('نادر')]) {
      const res = await w.send(w.owner, 'get', path);
      expect([res.status, res.headers['content-type']]).toEqual([200, 'application/pdf']);
      expect(Number(res.headers['content-length'] ?? res.body.length)).toBeGreaterThan(5000);
    }
  }, 60_000);

  it('are refused without wages.view, and for another factory', async () => {
    const render = jest.spyOn(HtmlPdfRenderer.prototype, 'renderPdf');
    const supervisor = await w.person('production_supervisor', w.mine.code);
    const clerk = await w.person(await w.roleOf('wages.advance'), w.mine.code);
    const elsewhere = await w.person(await w.roleOf('wages.view'), w.other.code);
    for (const who of [supervisor, clerk, elsewhere])
      for (const path of [listPath, statementPath('محمود')])
        expect((await w.send(who, 'get', path)).status).toBe(403);
    expect(render).not.toHaveBeenCalled();
  });
});
