import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import {
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  QRCodeReader,
  RGBLuminanceSource,
} from '@zxing/library';
import { PNG } from 'pngjs';
import {
  DocumentPdfService,
  type ScanCardsPrintData,
} from '../src/modules/documents/document-pdf.service';
import { createApp, http, type LoggedIn } from './helpers';
import { productionWorld, type Person, type ProductionWorld } from './production-helpers';
import { binary } from './stock-helpers';

const APP = (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(',')[0];

/** The square codes of a printed page, read as a phone would: one in the top half, one in the other. */
function readCodes(pdf: Buffer): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'scan-'));
  writeFileSync(join(dir, 'c.pdf'), pdf);
  execFileSync('pdftoppm', [
    '-r',
    '110',
    '-f',
    '1',
    '-l',
    '1',
    '-singlefile',
    '-png',
    join(dir, 'c.pdf'),
    join(dir, 'c'),
  ]);
  const png = PNG.sync.read(readFileSync(join(dir, 'c.png')));
  const half = Math.floor(png.height / 2);
  return [0, half].map((top) => {
    const lum = new Uint8ClampedArray(png.width * half);
    for (let i = 0; i < lum.length; i++) lum[i] = png.data[(top * png.width + i) * 4 + 1];
    const source = new RGBLuminanceSource(lum, png.width, half);
    const hints = new Map<DecodeHintType, unknown>([[DecodeHintType.TRY_HARDER, true]]);
    return new QRCodeReader()
      .decode(new BinaryBitmap(new HybridBinarizer(source)), hints)
      .getText();
  });
}

/** SC-01 to SC-18: the scan card, and what a scan answers. */
describe('scan cards (e2e)', () => {
  const prisma = new PrismaClient();
  let app: INestApplication;
  let w: ProductionWorld;
  let printed: ScanCardsPrintData[];
  let print: jest.SpyInstance;

  beforeAll(async () => {
    app = await createApp();
    w = await productionWorld(app, prisma);
    print = jest
      .spyOn(app.get(DocumentPdfService), 'renderScanCards')
      .mockImplementation(async (data) => {
        printed.push(data);
        return Buffer.from('%PDF');
      });
  });
  beforeEach(() => {
    printed = [];
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const paper = (seriesId: string, itemId?: string, who?: LoggedIn) =>
    w.get(`/tags/${seriesId}/pdf${itemId ? `?itemId=${itemId}` : ''}`, who);
  const scan = (code: string, who?: LoggedIn) => w.get(`/scan/${code}`, who);
  const planned = async (qty: Record<string, number> = { '48': 4, '50': 6 }) => {
    const m = await w.model();
    const s = await w.series([{ model: m, qty }]);
    return { m, s };
  };
  /** The code of the jacket's card, or of the trousers'. */
  const codeOf = async (
    seriesId: string,
    itemId: string,
    part: 'JACKET' | 'TROUSERS' = 'JACKET',
  ) => {
    await paper(seriesId, itemId).expect(200);
    const tag = await prisma.productionTag.findFirstOrThrow({ where: { seriesId, itemId, part } });
    return tag.code;
  };
  const started = async () => {
    const { m, s } = await planned();
    await w.start(s.id, m).expect(200);
    return { m, s, code: await codeOf(s.id, m.id) };
  };
  const person = async (nos: number[]): Promise<Person> => {
    const p = await w.person('production_supervisor', 'F1');
    await w.link(p.id, w.f.F1, nos);
    return p;
  };

  describe('the paper', () => {
    it('has the plan before the start and what was cut after it, and never a price', async () => {
      const { m, s } = await planned();
      await paper(s.id).expect(200);
      expect(printed[0]).toMatchObject({ seriesNo: s.displayNo, customer: 'شغل المصنع' });
      const [model] = printed[0].models;
      expect(model.cards.map((c) => [c.part, c.countLabel, c.total])).toEqual([
        ['جاكت', 'المخطط', 10],
        ['بنطلون', 'المخطط', 10],
      ]);
      expect(model.cards[0].sizes).toEqual([
        { size: '48', qty: 4 },
        { size: '50', qty: 6 },
      ]);
      await w.start(s.id, m).expect(200);
      await w
        .post('/cut-count', {
          seriesId: s.id,
          itemId: m.id,
          part: 'JACKET',
          clientRequestId: randomUUID(),
          lines: [{ itemId: m.sizes['48'], qty: 5 }],
        })
        .expect(200);
      await paper(s.id, m.id).expect(200);
      expect(printed[1].models[0].cards.map((c) => [c.countLabel, c.total])).toEqual([
        ['اللي اتقص', 11],
        ['اللي اتقص', 10],
      ]);
      expect(JSON.stringify(printed)).not.toMatch(/price|cost/i);
    });

    it('printing again, and twice at once, gives the same codes', async () => {
      const { s } = await planned();
      await Promise.all([1, 2, 3, 4].map(() => paper(s.id).expect(200)));
      await paper(s.id).expect(200);
      const codes = printed.map((p) => p.models[0].cards.map((c) => c.code).join());
      expect(new Set(codes).size).toBe(1);
      expect(await prisma.productionTag.count({ where: { seriesId: s.id } })).toBe(2);
    });

    it('the square code opens the page of the card', async () => {
      const { s } = await planned();
      print.mockRestore();
      try {
        const res = await paper(s.id)
          .buffer(true)
          .parse(binary as never)
          .expect(200);
        const tags = await prisma.productionTag.findMany({
          where: { seriesId: s.id },
          orderBy: { part: 'asc' },
        });
        expect(readCodes(res.body)).toEqual(tags.map((t) => `${APP}/c/${t.code}`));
      } finally {
        print = jest
          .spyOn(app.get(DocumentPdfService), 'renderScanCards')
          .mockImplementation(async (data) => {
            printed.push(data);
            return Buffer.from('%PDF');
          });
      }
    });

    it('has a card for each part of each model that goes through production', async () => {
      const coat = await w.model(['JACKET']);
      const suit = await w.model();
      const s = await w.series([
        { model: coat, qty: { '48': 2 } },
        { model: suit, qty: { '50': 3 } },
      ]);
      await paper(s.id).expect(200);
      expect(printed[0].models.map((m) => m.cards.length).sort()).toEqual([1, 2]);
      await paper(s.id, coat.id).expect(200);
      expect(printed[1].models.map((m) => m.cards.map((c) => c.part))).toEqual([['جاكت']]);
      const other = await w.model();
      expect((await paper(s.id, other.id).expect(400)).body.code).toBe('NO_SCAN_CARDS');
    });

    it('a model received the old way has no card, and a series with nothing else is refused', async () => {
      const [old, fresh] = [await w.model(), await w.model(['JACKET'])];
      const receive = async (seriesId: string) =>
        http(app)
          .post('/finished/receipts')
          .set(w.manager.auth)
          .send({
            seriesId,
            warehouseId: (await w.store()).id,
            factoryId: w.f.F1,
            lines: [{ itemId: old.sizes['48'], qty: '3' }],
          })
          .expect(201);
      const both = await w.series([
        { model: old, qty: { '48': 3 } },
        { model: fresh, qty: { '48': 4 } },
      ]);
      await receive(both.id);
      await paper(both.id).expect(200);
      const tags = await prisma.productionTag.findMany({ where: { seriesId: both.id } });
      expect(tags.map((t) => [t.itemId, t.part])).toEqual([[fresh.id, 'JACKET']]);

      const only = await w.series([{ model: old, qty: { '48': 3 } }]);
      await receive(only.id);
      expect((await paper(only.id).expect(400)).body.code).toBe('NO_SCAN_CARDS');
    });

    it('is refused for a closed series, another factory, and without the key', async () => {
      const { s } = await planned();
      await paper(s.id, undefined, w.other).expect(403);
      await paper(s.id, undefined, await w.person('storekeeper', 'F1')).expect(403);
      await prisma.series.update({ where: { id: s.id }, data: { isClosed: true } });
      expect((await paper(s.id).expect(400)).body.code).toBe('SERIES_CLOSED');
    });

    it('a code on paper cannot be changed or deleted in the database', async () => {
      const { s } = await started();
      await expect(
        prisma.productionTag.deleteMany({ where: { seriesId: s.id } }),
      ).rejects.toThrow();
      await expect(
        prisma.productionTag.updateMany({ where: { seriesId: s.id }, data: { part: 'JACKET' } }),
      ).rejects.toThrow();
    });
  });

  describe('a scan', () => {
    it('says where the pieces of its own part are, who may take them, and moves nothing', async () => {
      const { m, s, code } = await started();
      await w.move(s.id, m, 'JACKET', 1, 2, { '48': 4 }).expect(200);
      const before = await prisma.productionMove.count({ where: { seriesId: s.id } });
      const { body } = await scan(code.toLowerCase(), w.next).expect(200);
      expect(body).toMatchObject({
        code,
        part: 'JACKET',
        seriesNo: s.displayNo,
        isClosed: false,
        customer: null,
        parts: ['JACKET', 'TROUSERS'],
        myStageIds: [2, 3, 4, 5, 6, 7].map(w.stage),
      });
      expect(body.board.stages).toHaveLength(7);
      expect(
        body.board.cards
          .map((c: { stageId: string; parts: string[]; qty: number }) => [
            c.stageId,
            c.parts,
            c.qty,
          ])
          .sort(
            (a: [string], b: [string]) =>
              w.stages.findIndex((x) => x.id === a[0]) - w.stages.findIndex((x) => x.id === b[0]),
          ),
      ).toEqual([
        [w.stage(1), ['JACKET'], 6],
        [w.stage(2), ['JACKET'], 4],
      ]);
      expect(
        body.board.supervisors.every((x: { factoryId: string }) => x.factoryId === w.f.F1),
      ).toBe(true);
      const there = body.board.cards.find((c: { stageId: string }) => c.stageId === w.stage(2));
      expect(body.arrivals[there.id]).toMatchObject({
        kind: 'FORWARD',
        fromStageId: w.stage(1),
        createdBy: { id: w.boss.id },
        supervisor: { id: w.next.id },
        canUndo: false,
      });
      expect((await scan(code).expect(200)).body.arrivals[there.id].canUndo).toBe(true);
      expect(JSON.stringify(body)).not.toMatch(/price|cost/i);
      expect(await prisma.productionMove.count({ where: { seriesId: s.id } })).toBe(before);
    });

    it('before the start shows the plan, without an arrival', async () => {
      const { m, s } = await planned();
      const { body } = await scan(await codeOf(s.id, m.id, 'TROUSERS')).expect(200);
      expect(body.board.cards).toMatchObject([{ parts: ['TROUSERS'], started: false, qty: 10 }]);
      expect(body.arrivals).toEqual({});
    });

    it('an unknown code, and people without the right', async () => {
      const { code } = await started();
      expect((await scan('22222222').expect(404)).body.code).toBe('TAG_NOT_FOUND');
      expect((await scan('nonsense').expect(404)).body.code).toBe('TAG_NOT_FOUND');
      for (const who of [w.other, await w.person('storekeeper', 'F2')]) {
        const res = await scan(code, who).expect(403);
        expect(JSON.stringify(res.body)).not.toContain('S1');
      }
      await scan(code, w.manager).expect(200);
      await scan(code, w.owner).expect(200);
    });

    it('SC-18: a storekeeper gets only the hand-over that waits for them', async () => {
      const { m, s, code } = await started();
      const keeper = await w.person('storekeeper', 'F1');
      expect((await scan(code, keeper).expect(200)).body).toEqual({ receive: null });
      const note = { note: 'للتجربة' };
      await w.move(s.id, m, 'JACKET', 1, 7, { '48': 4 }, note).expect(200);
      await w.move(s.id, m, 'TROUSERS', 1, 7, { '48': 4 }, note).expect(200);
      const store = await w.store();
      const { body } = await w
        .post('/to-store', {
          seriesId: s.id,
          itemId: m.id,
          warehouseId: store.id,
          clientRequestId: randomUUID(),
          lines: [{ itemId: m.sizes['48'], qty: 4 }],
        })
        .expect(200);
      expect((await scan(code, keeper).expect(200)).body).toEqual({ receive: body.handover.id });
    });
  });

  describe('SC-17: the one who receives takes the pieces', () => {
    const told = (userId: string) =>
      prisma.notification.findMany({ where: { userId, type: 'production.taken' } });

    it('moves them, and tells the supervisor who had them, once', async () => {
      const { m, s } = await started();
      const [sami, hoda] = [await person([2]), await person([3])];
      await w.move(s.id, m, 'JACKET', 1, 2, { '48': 4 }, { supervisorId: sami.id }).expect(200);
      const press = { supervisorId: hoda.id, clientRequestId: randomUUID() };
      for (let i = 0; i < 2; i++)
        await w.move(s.id, m, 'JACKET', 2, 3, { '48': 4 }, press, hoda).expect(200);
      expect(await w.cardAt(s.id, 3)).toMatchObject({ qty: 4, supervisor: { id: hoda.id } });
      const bells = await told(sami.id);
      expect(bells).toHaveLength(1);
      const { fullNameAr } = await prisma.user.findUniqueOrThrow({ where: { id: hoda.id } });
      expect(bells[0].payload).toMatchObject({
        documentId: `${s.id}_${m.id}`,
        titleAr: `4 جاكت من السري ${s.displayNo} بقوا مع ${fullNameAr} في المكبس`,
      });
    });

    it('tells nobody when it is the same person, or their account is stopped', async () => {
      const { m, s } = await started();
      const [both, gone, hoda] = [await person([2, 3]), await person([2]), await person([3])];
      const to = (id: string) => ({ supervisorId: id });
      await w.move(s.id, m, 'JACKET', 1, 2, { '48': 4 }, to(both.id)).expect(200);
      await w.move(s.id, m, 'JACKET', 2, 3, { '48': 4 }, to(both.id), both).expect(200);
      expect(await told(both.id)).toHaveLength(0);
      await w.move(s.id, m, 'JACKET', 1, 2, { '50': 6 }, to(gone.id)).expect(200);
      await prisma.user.update({ where: { id: gone.id }, data: { isActive: false } });
      await w.move(s.id, m, 'JACKET', 2, 3, { '50': 6 }, to(hoda.id), hoda).expect(200);
      expect(await told(gone.id)).toHaveLength(0);
    });

    it('two people at once: one move, and one is told that the count changed', async () => {
      const { m, s } = await started();
      const [sami, hoda] = [await person([1]), await person([2])];
      const res = await Promise.all(
        [sami, hoda].map((who) =>
          w.move(s.id, m, 'JACKET', 1, 2, { '48': 4 }, { supervisorId: hoda.id }, who),
        ),
      );
      expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(res.find((r) => r.status === 409)!.body.code).toBe('QUANTITY_CHANGED');
      expect((await w.cardAt(s.id, 2))!.qty).toBe(4);
    });
  });
});
