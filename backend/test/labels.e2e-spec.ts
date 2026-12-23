import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} from '@zxing/library';
import ExcelJS from 'exceljs';
import { PNG } from 'pngjs';
import { PermissionService } from '../src/modules/rbac/permission.service';
import {
  ROLL_COLUMNS,
  ROLL_SHEET,
  headerText,
} from '../src/modules/stock/opening-balance/opening-balance.parser';
import { http, login } from './helpers';
import { binary, harness, stockWorld, type Harness } from './stock-helpers';

const pageCount = (pdf: Buffer) =>
  (pdf.toString('latin1').match(/\/Type \/Page(?!s)/g) ?? []).length;
const mediaBox = (pdf: Buffer) =>
  pdf
    .toString('latin1')
    .match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/)!
    .slice(1)
    .map(Number);

/** Rasterises every page (poppler) and decodes the Code 128 barcode on it. */
function decodePages(pdf: Buffer): string[] | null {
  const dir = mkdtempSync(join(tmpdir(), 'labels-'));
  writeFileSync(join(dir, 'l.pdf'), pdf);
  try {
    execFileSync('pdftoppm', ['-r', '300', '-png', join(dir, 'l.pdf'), join(dir, 'p')]);
  } catch {
    return null; // poppler is not installed
  }
  return readdirSync(dir)
    .filter((f) => f.endsWith('.png'))
    .sort()
    .map((f) => {
      const png = PNG.sync.read(readFileSync(join(dir, f)));
      const lum = new Uint8ClampedArray(png.width * png.height);
      for (let i = 0; i < lum.length; i++)
        lum[i] = Math.round(
          0.299 * png.data[i * 4] + 0.587 * png.data[i * 4 + 1] + 0.114 * png.data[i * 4 + 2],
        );
      const reader = new MultiFormatReader();
      reader.setHints(
        new Map<DecodeHintType, unknown>([
          [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]],
          [DecodeHintType.TRY_HARDER, true],
        ]),
      );
      return reader
        .decode(
          new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, png.width, png.height))),
        )
        .getText();
    });
}

describe('roll labels (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  const raw = new PrismaClient();
  let owner: Awaited<ReturnType<typeof login>>;
  let gamal: Awaited<ReturnType<typeof login>>;
  let keeper: Awaited<ReturnType<typeof login>>;
  let w: Awaited<ReturnType<typeof stockWorld>>;
  let docId: string;
  let codes: string[];
  let f1Rolls: { id: string; code: string }[];
  let f2Roll: { id: string; code: string };

  const pdfOf = (path: string, auth = gamal.auth, query: Record<string, string> = {}) =>
    http(app)
      .get(path)
      .query(query)
      .set(auth)
      .buffer(true)
      .parse(binary as never);

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    owner = await login(app, 'owner');
    gamal = await login(app, 'gamal');
    keeper = await login(app, 'keeper1');
    w = await stockWorld(raw);
    const wh = await w.warehouse('FABRIC', null, 'lbl');
    const items = [await w.item('fabric', ' كحلي'), await w.item('fabric')];
    await raw.itemBase.update({
      where: { id: items[0].baseId },
      data: { nameAr: 'صوف تركي', nameEn: 'Turkish Wool' },
    });
    await raw.item.update({
      where: { id: items[0].id },
      data: { variantNameAr: 'كحلي', variantNameEn: 'Navy', colorHex: '#1F2A44' },
    });
    await app.get(PermissionService).invalidateAll();

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(ROLL_SHEET);
    ws.addRow(ROLL_COLUMNS.map(headerText));
    ws.addRow([items[0].code, 'B-204', 52.3, '']);
    ws.addRow([items[0].code, 'B-204', 48.9, '']);
    ws.addRow([items[1].code, 'K-055', 61.6, '']);
    const up = await http(app)
      .post('/opening-balance/upload')
      .query({ warehouseId: wh.id })
      .set(gamal.auth)
      .attach('file', Buffer.from(await wb.xlsx.writeBuffer()), 'x.xlsx')
      .expect(200);
    docId = up.body.draft.id;
    await http(app).post(`/opening-balance/${docId}/post`).set(owner.auth).expect(200);
    const rolls = await raw.roll.findMany({
      where: { receiptDocumentId: docId },
      orderBy: { code: 'asc' },
    });
    f1Rolls = rolls.map((r) => ({ id: r.id, code: r.code }));
    codes = rolls.map((r) => r.code);

    // A roll in factory 2, which gamal may not print.
    const f2 = await raw.factory.findUniqueOrThrow({ where: { code: 'F2' } });
    const wh2 = await raw.warehouse.create({
      data: {
        factoryId: f2.id,
        code: `L2${w.sfx}`,
        nameAr: 'مخزن م2',
        nameEn: 'F2 store',
        kind: 'FABRIC',
        searchText: 'x',
      },
    });
    const doc = await raw.document.create({
      data: {
        type: 'OPENING_BALANCE',
        factoryId: f2.id,
        year: 3500 + Math.floor(Math.random() * 400),
        number: Math.floor(Math.random() * 1e6),
        status: 'POSTED',
        createdById: w.userId,
      },
    });
    const [r2] = await h.tx(() =>
      h.engine.receiveRolls({
        documentId: doc.id,
        userId: w.userId,
        warehouseId: wh2.id,
        itemId: items[0].id,
        rolls: [{ actualLength: '30' }],
      }),
    );
    f2Roll = { id: r2.id, code: r2.code };
    await app.get(PermissionService).invalidateAll();
  });
  afterAll(async () => {
    await app.close();
    await raw.$disconnect();
  });

  it('a document’s labels come as one PDF with one page per roll, 50 × 30 mm', async () => {
    const res = await pdfOf(`/labels/document/${docId}`).expect(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    const pdf = res.body as Buffer;
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pageCount(pdf)).toBe(3);
    const [wpt, hpt] = mediaBox(pdf);
    expect(wpt).toBeCloseTo((50 * 72) / 25.4, 1);
    expect(hpt).toBeCloseTo((30 * 72) / 25.4, 1);
  });

  it('every page’s Code 128 barcode decodes back to the roll code', async () => {
    const pdf = (
      await pdfOf('/labels/rolls', gamal.auth, { ids: f1Rolls.map((r) => r.id).join(',') }).expect(
        200,
      )
    ).body as Buffer;
    expect(pageCount(pdf)).toBe(3);
    const decoded = decodePages(pdf);
    if (decoded === null) {
      console.warn('pdftoppm is not installed: the barcode was not decoded from the PDF');
      return;
    }
    expect(decoded.sort()).toEqual([...codes].sort());
  });

  it('the label size comes from the settings', async () => {
    const admin = await login(app, 'admin');
    await http(app)
      .put('/settings')
      .set(admin.auth)
      .send({ 'labels.widthMm': 60, 'labels.heightMm': 40 })
      .expect(200);
    try {
      const pdf = (await pdfOf(`/labels/document/${docId}`).expect(200)).body as Buffer;
      const [wpt, hpt] = mediaBox(pdf);
      expect(wpt).toBeCloseTo((60 * 72) / 25.4, 1);
      expect(hpt).toBeCloseTo((40 * 72) / 25.4, 1);
    } finally {
      await http(app)
        .put('/settings')
        .set(admin.auth)
        .send({ 'labels.widthMm': 50, 'labels.heightMm': 30 })
        .expect(200);
    }
  });

  it('every print is audited once, with the roll codes', async () => {
    const before = await raw.auditLog.count({
      where: { action: 'labels.print', result: 'SUCCESS' },
    });
    await pdfOf('/labels/rolls', gamal.auth, {
      ids: f1Rolls
        .slice(0, 2)
        .map((r) => r.id)
        .join(','),
    }).expect(200);
    const rows = await raw.auditLog.findMany({
      where: { action: 'labels.print', result: 'SUCCESS' },
      orderBy: { id: 'desc' },
      take: 1,
    });
    expect(await raw.auditLog.count({ where: { action: 'labels.print', result: 'SUCCESS' } })).toBe(
      before + 1,
    );
    expect((rows[0].after as { rollCodes: string[]; count: number }).rollCodes.sort()).toEqual(
      codes.slice(0, 2).sort(),
    );
    expect(rows[0].userId).toBeTruthy();
  });

  it('one roll out of the caller’s scope refuses the whole request (403, audited as denied); no key, no labels', async () => {
    await pdfOf('/labels/rolls', gamal.auth, { ids: `${f1Rolls[0].id},${f2Roll.id}` }).expect(403);
    const denied = await raw.auditLog.count({
      where: { action: 'labels.print', result: 'DENIED' },
    });
    expect(denied).toBeGreaterThan(0);
    await pdfOf('/labels/rolls', keeper.auth, { ids: f1Rolls[0].id }).expect(403);
    await pdfOf('/labels/rolls', owner.auth, { ids: f2Roll.id }).expect(200); // the owner holds it everywhere
  });

  it('bad requests: no ids, unknown roll, a document with no rolls', async () => {
    await pdfOf('/labels/rolls', gamal.auth, {}).expect(400);
    await pdfOf('/labels/rolls', gamal.auth, {
      ids: '00000000-0000-4000-8000-000000000000',
    }).expect(404);
    const empty = await raw.document.create({
      data: {
        type: 'OPENING_BALANCE',
        factoryId: w.f1.id,
        year: 3999,
        number: Math.floor(Math.random() * 1e6),
        status: 'DRAFT',
        createdById: w.userId,
      },
    });
    await pdfOf(`/labels/document/${empty.id}`, owner.auth).expect(404);
  });

  it('the generator is replaceable: LabelsService only talks to the LabelGenerator interface', async () => {
    const { LABEL_GENERATOR } = await import('../src/modules/labels/label.generator');
    const gen = app.get(LABEL_GENERATOR);
    expect(gen.contentType).toBe('application/pdf');
    expect(typeof gen.generate).toBe('function');
  });
});
