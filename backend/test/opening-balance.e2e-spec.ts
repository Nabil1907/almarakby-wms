import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import ExcelJS from 'exceljs';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { cairoYear } from '../src/modules/documents/numbering/numbering.service';
import {
  QTY_COLUMNS,
  QTY_SHEET,
  ROLL_COLUMNS,
  ROLL_SHEET,
  headerText,
} from '../src/modules/stock/opening-balance/opening-balance.parser';
import { http, login } from './helpers';
import { binary, harness, stockWorld, type Harness } from './stock-helpers';

type Cells = (string | number)[][];
async function xlsx(rolls?: Cells, qtys?: Cells, headers?: { rolls?: string[] }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  if (rolls) {
    const ws = wb.addWorksheet(ROLL_SHEET);
    ws.addRow(headers?.rolls ?? ROLL_COLUMNS.map(headerText));
    rolls.forEach((r) => ws.addRow(r));
  }
  if (qtys) {
    const ws = wb.addWorksheet(QTY_SHEET);
    ws.addRow(QTY_COLUMNS.map(headerText));
    qtys.forEach((r) => ws.addRow(r));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('opening balance (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  const raw = new PrismaClient();
  let owner: Awaited<ReturnType<typeof login>>;
  let gamal: Awaited<ReturnType<typeof login>>;
  let keeper: Awaited<ReturnType<typeof login>>;
  let w: Awaited<ReturnType<typeof stockWorld>>;

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    owner = await login(app, 'owner');
    gamal = await login(app, 'gamal');
    keeper = await login(app, 'keeper1');
    w = await stockWorld(raw);
  });
  afterAll(async () => {
    await app.close();
    await raw.$disconnect();
  });

  /** A fresh fabric warehouse (not live) with shelves, and fabric + accessory items. */
  let seq = 0;
  async function fixture() {
    const tag = `${++seq}`;
    const wh = await w.warehouse('FABRIC', null, tag);
    const acc = await w.warehouse('ACCESSORY', null, tag);
    const mkLoc = (warehouseId: string, code: string) =>
      raw.location.create({
        data: { warehouseId, code, nameAr: `رف ${code}`, nameEn: `Shelf ${code}` },
      });
    const [a1, a2] = await Promise.all([mkLoc(wh.id, 'A-1'), mkLoc(wh.id, 'A-2')]);
    const accShelf = await mkLoc(acc.id, 'D-1');
    const [f1, f2] = [await w.item('fabric'), await w.item('fabric')];
    const btn = await w.item('accessory');
    // Warehouses made behind the API's back: drop the cached permission snapshots (the structure service does this itself).
    await app.get(PermissionService).invalidateAll();
    return { wh, acc, a1, a2, accShelf, f1, f2, btn };
  }

  const upload = (warehouseId: string, buf: Buffer, auth = owner.auth) =>
    http(app)
      .post('/opening-balance/upload')
      .query({ warehouseId })
      .set(auth)
      .attach('file', buf, 'ob.xlsx');
  const stockOf = async (warehouseId: string) => ({
    rolls: await raw.roll.count({ where: { warehouseId } }),
    balances: await raw.stockBalance.count({ where: { warehouseId } }),
    movements: await raw.stockMovement.count({ where: { warehouseId } }),
  });

  it('the template has Rolls and Quantities sheets with Arabic + English headers', async () => {
    const f = await fixture();
    const res = await http(app)
      .get('/opening-balance/template')
      .query({ warehouseId: f.wh.id })
      .set(gamal.auth)
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((s) => s.name)).toEqual(
      expect.arrayContaining([ROLL_SHEET, QTY_SHEET]),
    );
    expect(wb.getWorksheet(ROLL_SHEET)!.getRow(1).values).toEqual(
      expect.arrayContaining(ROLL_COLUMNS.map(headerText)),
    );
    expect(wb.getWorksheet(QTY_SHEET)!.getRow(1).values).toEqual(
      expect.arrayContaining(QTY_COLUMNS.map(headerText)),
    );
  });

  it('a file with errors reports them by sheet, row and column in both languages and stores nothing', async () => {
    const f = await fixture();
    const other = await fixture();
    const buf = await xlsx(
      [
        [f.f1.code, 'L1', 50, 'A-1'], // row 2 fine
        ['NOPE-01', 'L1', 50, ''], // row 3: unknown item
        [f.f1.code, 'L2', 'abc', ''], // row 4: bad length
        [f.f1.code, 'L3', 40, 'ZZ-9'], // row 5: location not in this warehouse
        [f.btn.code, 'L4', 10, ''], // row 6: quantity item in the Rolls sheet
        [f.f1.code, 'L1', 50, 'A-1'], // row 7: duplicate of row 2
        [f.f2.code, '', -3, ''], // row 8: negative length
      ],
      [[f.btn.code, 0, '', '']], // row 2 of Quantities: zero quantity (and a quantity item in a fabric warehouse)
    );
    const res = await upload(f.wh.id, buf).expect(200);
    expect(res.body.accepted).toBe(false);
    const errs = res.body.errors as {
      sheet: string;
      row: number;
      columnEn: string;
      columnAr: string;
      messageAr: string;
      messageEn: string;
    }[];
    const at = (sheet: string, row: number, col: string) =>
      errs.find((e) => e.sheet === sheet && e.row === row && e.columnEn === col);
    expect(at('Rolls', 3, 'Item code')).toBeTruthy();
    expect(at('Rolls', 4, 'Length')).toBeTruthy();
    expect(at('Rolls', 5, 'Location code')).toBeTruthy();
    expect(at('Rolls', 6, 'Item code')?.messageEn).toMatch(/quantity/i);
    expect(at('Rolls', 7, 'Item code')?.messageEn).toMatch(/Duplicate/i);
    expect(at('Rolls', 8, 'Length')).toBeTruthy();
    expect(at('Quantities', 2, 'Quantity')).toBeTruthy();
    for (const e of errs) {
      expect(e.messageAr).toMatch(/[؀-ۿ]/);
      expect(e.messageEn).toMatch(/[A-Za-z]/);
      expect(e.columnAr).toMatch(/[؀-ۿ]/);
    }
    expect(errs.every((e) => e.row !== 2 || e.sheet !== 'Rolls')).toBe(true); // the good row is not blamed
    expect(await raw.document.count({ where: { warehouseId: f.wh.id } })).toBe(0);
    expect(await stockOf(f.wh.id)).toEqual({ rolls: 0, balances: 0, movements: 0 });
    void other;
  });

  it('a location of another warehouse and an item of the wrong warehouse kind are refused', async () => {
    const f = await fixture();
    const other = await fixture();
    const res = await upload(f.wh.id, await xlsx([[f.f1.code, 'L', 30, 'D-1']], undefined)).expect(
      200,
    );
    expect(res.body.errors[0]).toMatchObject({ sheet: 'Rolls', row: 2, columnEn: 'Location code' });
    // A fabric item cannot go into an accessory warehouse.
    const wrongKind = await upload(f.acc.id, await xlsx([[f.f1.code, 'L', 30, '']])).expect(200);
    expect(wrongKind.body.errors[0].messageEn).toMatch(/warehouse kind|tracked/i);
    void other;
  });

  it('a valid file becomes a DRAFT without touching stock; later uploads append; duplicates against the draft are refused', async () => {
    const f = await fixture();
    const res = await upload(
      f.wh.id,
      await xlsx([
        [f.f1.code, 'L1', 50.5, 'A-1'],
        [f.f1.code, 'L1', 49.25, 'A-2'],
        [f.f2.code, 'L2', 60, ''],
      ]),
    ).expect(200);
    expect(res.body).toMatchObject({ accepted: true, rowsAdded: 3 });
    const draft = res.body.draft;
    expect(draft).toMatchObject({
      status: 'DRAFT',
      docNo: null,
      totals: { items: 2, rolls: 3, totalLength: '159.750' },
    });
    expect(draft.lines).toHaveLength(2);
    expect(await stockOf(f.wh.id)).toEqual({ rolls: 0, balances: 0, movements: 0 });

    const more = await upload(f.wh.id, await xlsx([[f.f2.code, 'L3', 70, 'A-1']])).expect(200);
    expect(more.body.draft.id).toBe(draft.id); // same draft
    expect(more.body.draft.totals).toMatchObject({ rolls: 4, totalLength: '229.750' });

    const dup = await upload(f.wh.id, await xlsx([[f.f2.code, 'L3', 70, 'A-1']])).expect(200);
    expect(dup.body.accepted).toBe(false);
    expect(dup.body.errors[0].messageEn).toMatch(/draft/i);
    expect(await stockOf(f.wh.id)).toEqual({ rolls: 0, balances: 0, movements: 0 });

    // The list shows the draft.
    const list = await http(app)
      .get('/opening-balance')
      .query({ warehouseId: f.wh.id })
      .set(gamal.auth)
      .expect(200);
    expect(list.body[0]).toMatchObject({ id: draft.id, status: 'DRAFT', totals: { rolls: 4 } });
  });

  it('removing a roll row or a whole line updates the draft; every change is audited', async () => {
    const f = await fixture();
    const d = (
      await upload(
        f.wh.id,
        await xlsx([
          [f.f1.code, 'L1', 10, ''],
          [f.f1.code, 'L2', 20, ''],
          [f.f2.code, 'L1', 30, ''],
        ]),
      ).expect(200)
    ).body.draft;
    const line1 = d.lines.find((l: { item: { id: string } }) => l.item.id === f.f1.id);
    const line2 = d.lines.find((l: { item: { id: string } }) => l.item.id === f.f2.id);
    const r1 = await http(app)
      .delete(`/opening-balance/${d.id}/lines/${line1.id}/rolls/${line1.rolls[0].id}`)
      .set(gamal.auth)
      .expect(200);
    expect(r1.body.totals).toMatchObject({ rolls: 2, totalLength: '50.000' });
    const r2 = await http(app)
      .delete(`/opening-balance/${d.id}/lines/${line2.id}`)
      .set(gamal.auth)
      .expect(200);
    expect(r2.body.totals).toMatchObject({ items: 1, rolls: 1, totalLength: '20.000' });
    const audits = await raw.auditLog.count({ where: { entityId: d.id, result: 'SUCCESS' } });
    expect(audits).toBe(3); // upload + 2 deletes
  });

  it('gamal prepares, only the owner posts; a storekeeper can do neither; F2 is out of gamal’s scope', async () => {
    const f = await fixture();
    const d = (
      await upload(f.wh.id, await xlsx([[f.f1.code, 'L1', 10, '']]), gamal.auth).expect(200)
    ).body.draft;
    await http(app).post(`/opening-balance/${d.id}/post`).set(gamal.auth).expect(403);
    await upload(f.wh.id, await xlsx([[f.f2.code, 'L1', 10, '']]), keeper.auth).expect(403);
    await http(app)
      .get('/opening-balance/template')
      .query({ warehouseId: f.wh.id })
      .set(keeper.auth)
      .expect(403);
    const f2Wh = await raw.warehouse.findUniqueOrThrow({ where: { code: 'F2-FAB' } });
    await upload(f2Wh.id, await xlsx([[f.f1.code, 'L1', 10, '']]), gamal.auth).expect(403);
    await http(app)
      .patch(`/warehouses/${f.wh.id}/live-from`)
      .set(gamal.auth)
      .send({ liveFrom: '2030-01-01T00:00:00Z' })
      .expect(403);
  });

  it('posting creates the rolls and balances in one transaction and gives the document its number', async () => {
    const f = await fixture();
    const d = (
      await upload(
        f.wh.id,
        await xlsx([
          [f.f1.code, 'L1', 50.5, 'A-1'],
          [f.f1.code, 'L1', 49.5, 'A-2'],
          [f.f2.code, 'L2', 60, ''],
        ]),
      ).expect(200)
    ).body.draft;
    const posted = await http(app)
      .post(`/opening-balance/${d.id}/post`)
      .set(owner.auth)
      .expect(200);
    const yy = String(cairoYear(new Date()) % 100).padStart(2, '0');
    expect(posted.body.status).toBe('POSTED');
    expect(posted.body.docNo).toMatch(new RegExp(`^F1-O-${yy}/\\d+$`));

    const rolls = await raw.roll.findMany({ where: { warehouseId: f.wh.id } });
    expect(rolls).toHaveLength(3);
    expect(rolls.every((r) => /^T-\d{6}$/.test(r.code) && r.receiptDocumentId === d.id)).toBe(true);
    const bal = await raw.stockBalance.findMany({ where: { warehouseId: f.wh.id } });
    expect(Object.fromEntries(bal.map((b) => [b.itemId, b.qty.toString()]))).toEqual({
      [f.f1.id]: '100',
      [f.f2.id]: '60',
    });
    expect(
      await raw.stockMovement.count({
        where: { documentId: d.id, movementType: 'OPENING_BALANCE' },
      }),
    ).toBe(3);
    // The draft's roll rows now point at the real rolls.
    expect(
      posted.body.lines
        .flatMap((l: { rolls: { rollCode: string }[] }) => l.rolls.map((r) => r.rollCode))
        .sort(),
    ).toEqual(rolls.map((r) => r.code).sort());
    expect((await h.integrity.check(f.wh.id)).ok).toBe(true);

    // Locked: no second post, no edits.
    await http(app).post(`/opening-balance/${d.id}/post`).set(owner.auth).expect(409);
    await http(app)
      .delete(`/opening-balance/${d.id}/lines/${posted.body.lines[0].id}`)
      .set(gamal.auth)
      .expect(409);
    // The post is audited with the document number.
    const row = await raw.auditLog.findFirstOrThrow({
      where: { entityId: d.id, action: 'stock.opening_balance.post' },
    });
    expect(row.after).toMatchObject({ status: 'POSTED' });
  });

  it('quantity items post as a layer with their cost, and the shelf is remembered as an item location', async () => {
    const f = await fixture();
    const d = (
      await upload(f.acc.id, await xlsx(undefined, [[f.btn.code, 1200, 'D-1', '2.5']])).expect(200)
    ).body.draft;
    expect(d.lines[0]).toMatchObject({ kind: 'QUANTITY', qty: '1200.000' });
    await http(app).post(`/opening-balance/${d.id}/post`).set(owner.auth).expect(200);
    const layer = await raw.costLayer.findFirstOrThrow({
      where: { warehouseId: f.acc.id, itemId: f.btn.id },
    });
    expect(layer.qtyRemaining.toString()).toBe('1200');
    expect(layer.unitCostEgp?.toString()).toBe('2.5');
    expect(
      await raw.itemLocation.count({ where: { itemId: f.btn.id, locationId: f.accShelf.id } }),
    ).toBe(1);
  });

  it('cost is masked in the draft for gamal and shown to the owner (raw response)', async () => {
    const f = await fixture();
    const d = (
      await upload(
        f.acc.id,
        await xlsx(undefined, [[f.btn.code, 10, '', '4.75']]),
        gamal.auth,
      ).expect(200)
    ).body.draft;
    const g = await http(app).get(`/opening-balance/${d.id}`).set(gamal.auth).expect(200);
    expect(JSON.stringify(g.body)).not.toContain('4.75');
    expect(g.body.lines[0]).not.toHaveProperty('unitCostEgp');
    const o = await http(app).get(`/opening-balance/${d.id}`).set(owner.auth).expect(200);
    expect(o.body.lines[0].unitCostEgp).toBe('4.75');
  });

  it('a failure part-way posts nothing and burns no document number', async () => {
    const f = await fixture();
    const d = (
      await upload(
        f.wh.id,
        await xlsx([
          [f.f1.code, 'L1', 10, ''],
          [f.f2.code, 'L1', 10, ''],
        ]),
      ).expect(200)
    ).body.draft;
    const year = cairoYear(new Date());
    const seqBefore = await raw.docSequence.findUnique({
      where: { factoryId_docType_year: { factoryId: w.f1.id, docType: 'OPENING_BALANCE', year } },
    });
    // Someone changes the warehouse kind under the draft: the engine refuses the first line.
    await raw.warehouse.update({ where: { id: f.wh.id }, data: { kind: 'FINISHED' } });
    await http(app).post(`/opening-balance/${d.id}/post`).set(owner.auth).expect(409);
    expect(await stockOf(f.wh.id)).toEqual({ rolls: 0, balances: 0, movements: 0 });
    expect((await raw.document.findUniqueOrThrow({ where: { id: d.id } })).status).toBe('DRAFT');
    const seqAfter = await raw.docSequence.findUnique({
      where: { factoryId_docType_year: { factoryId: w.f1.id, docType: 'OPENING_BALANCE', year } },
    });
    expect(seqAfter?.lastNumber).toBe(seqBefore?.lastNumber);
  });

  it('after the warehouse goes live, a draft cannot post; the owner sets the live date (audited), others cannot', async () => {
    const f = await fixture();
    const d = (await upload(f.wh.id, await xlsx([[f.f1.code, 'L1', 10, '']])).expect(200)).body
      .draft;
    await http(app)
      .patch(`/warehouses/${f.wh.id}/live-from`)
      .set(owner.auth)
      .send({ liveFrom: '2020-01-01T00:00:00Z' })
      .expect(200);
    const res = await http(app).post(`/opening-balance/${d.id}/post`).set(owner.auth).expect(409);
    expect(res.body.code).toBe('OPENING_AFTER_LIVE');
    expect(res.body.messageEn).toMatch(/live/i);
    expect(await stockOf(f.wh.id)).toEqual({ rolls: 0, balances: 0, movements: 0 });
    // Moving the date into the future allows it again.
    await http(app)
      .patch(`/warehouses/${f.wh.id}/live-from`)
      .set(owner.auth)
      .send({ liveFrom: '2099-01-01T00:00:00Z' })
      .expect(200);
    await http(app).post(`/opening-balance/${d.id}/post`).set(owner.auth).expect(200);
    const audits = await raw.auditLog.count({
      where: { entityId: f.wh.id, entityType: 'Warehouse', action: 'stock.opening_balance.post' },
    });
    expect(audits).toBe(2);
  });

  it('customer-material warehouses are refused', async () => {
    const cm = await w.warehouse('CUSTOMER_MATERIAL', null, 'x');
    const res = await upload(cm.id, await xlsx([['X', 'L', 1, '']])).expect(400);
    expect(res.body.code).toBe('OPENING_NOT_FOR_CUSTOMER_MATERIAL');
  });

  it('headers are matched by text (Arabic, English or both) and a missing column is a 400', async () => {
    const f = await fixture();
    const ok = await upload(
      f.wh.id,
      await xlsx([[f.f1.code, 'L1', 12, '']], undefined, {
        rolls: ['Item code', 'Lot', 'Length', 'Location code'],
      }),
    ).expect(200);
    expect(ok.body.accepted).toBe(true);
    // 'Length' is no longer the only required column header (a roll may give a weight instead), so only
    // 'Item code' is required at the header level now — a missing-column 400 needs the required column absent.
    const bad = await upload(f.wh.id, await xlsx([['L1']], undefined, { rolls: ['Lot'] })).expect(
      400,
    );
    expect(bad.body.code).toBe('MISSING_COLUMNS');
    expect(bad.body.messageEn).toMatch(/Missing columns/);
    await upload(f.wh.id, Buffer.from('not excel')).expect(400);
  });

  it('a roll row can give a weight instead of a length; it is converted via the item’s design meters-per-kg', async () => {
    const f = await fixture();
    const design = await raw.design.create({
      data: {
        serialNo: 900000 + Math.floor(Math.random() * 90000),
        supplierDesignNo: `WOB-${Math.random().toString(36).slice(2, 8)}`,
        metersPerKg: '2.5',
      },
    });
    await raw.item.update({ where: { id: f.f1.id }, data: { designId: design.id } });
    // weight 10kg * 2.5 m/kg = 25m, columns: item, lot, length, location, weight, owner
    const res = await upload(f.wh.id, await xlsx([[f.f1.code, 'L1', '', '', 10, '']])).expect(200);
    expect(res.body.accepted).toBe(true);
    const line = res.body.draft.lines[0];
    expect(line.rolls[0]).toMatchObject({
      actualLength: '25.000',
      weightKg: '10.000',
      fromWeight: true,
    });
  });

  it('a weight without a meters-per-kg factor comes in with its length pending, and the factor fills it later', async () => {
    const f = await fixture();
    const design = await raw.design.create({
      data: {
        serialNo: 900000 + Math.floor(Math.random() * 90000),
        supplierDesignNo: `NOF-${Math.random().toString(36).slice(2, 8)}`,
      },
    });
    await raw.item.update({ where: { id: f.f1.id }, data: { designId: design.id } });
    const res = await upload(f.wh.id, await xlsx([[f.f1.code, 'L1', '', '', 10, '']])).expect(200);
    expect(res.body.accepted).toBe(true);
    const draft = res.body.draft;
    expect(draft.lines[0].rolls[0]).toMatchObject({ actualLength: null, weightKg: '10.000' });
    expect(draft.totals).toMatchObject({
      rolls: 1,
      totalLength: '0.000',
      pendingRolls: 1,
      pendingKg: '10.000',
    });
    // The same weight, lot and place again is the same roll.
    expect(
      (await upload(f.wh.id, await xlsx([[f.f1.code, 'L1', '', '', 10, '']])).expect(200)).body
        .accepted,
    ).toBe(false);

    await http(app)
      .post(`/opening-balance/${draft.id}/post`)
      .set(owner.auth)
      .expect((r) => expect(r.status).toBeLessThan(300));
    const roll = await raw.roll.findFirstOrThrow({
      where: { itemId: f.f1.id, lengthPending: true },
    });
    expect([Number(roll.remainingLength), Number(roll.weightKg)]).toEqual([0, 10]);
    const listed = await http(app)
      .get('/rolls')
      .query({ lengthPending: 'true', itemId: f.f1.id })
      .set(owner.auth)
      .expect(200);
    expect(listed.body.items[0]).toMatchObject({
      id: roll.id,
      weightKg: '10.000',
      lengthPending: true,
    });

    const saved = await http(app)
      .patch(`/designs/${design.id}`)
      .set((await login(app, 'admin')).auth)
      .send({ metersPerKg: '2.5' })
      .expect(200);
    expect(saved.body.lengthsFilled).toBe(1);
    const after = await raw.roll.findUniqueOrThrow({ where: { id: roll.id } });
    expect([Number(after.remainingLength), after.lengthPending]).toEqual([25, false]);
    const bal = await raw.stockBalance.findFirstOrThrow({
      where: { itemId: f.f1.id, warehouseId: f.wh.id },
    });
    expect(Number(bal.qty)).toBe(25);
    const paper = await http(app).get(`/opening-balance/${draft.id}`).set(owner.auth).expect(200);
    expect(paper.body.totals).toMatchObject({ totalLength: '25.000', pendingRolls: 0 });
    expect(
      await raw.auditLog.count({ where: { action: 'stock.set_roll_length', entityId: roll.id } }),
    ).toBe(1);
  });

  it('a roll row with neither a length nor a weight is refused', async () => {
    const f = await fixture();
    const res = await upload(f.wh.id, await xlsx([[f.f1.code, 'L1', '', '']])).expect(200);
    expect(res.body.accepted).toBe(false);
    expect(res.body.errors[0].messageEn).toMatch(/length or the weight/i);
  });

  it('an owner column of "unknown" marks the roll unclassified; it posts and counts in quantity', async () => {
    const f = await fixture();
    const res = await upload(
      f.wh.id,
      await xlsx([[f.f1.code, 'L1', 30, '', '', 'unknown']]),
    ).expect(200);
    expect(res.body.accepted).toBe(true);
    expect(res.body.draft.lines[0].rolls[0]).toMatchObject({
      ownerUnknown: true,
      actualLength: '30.000',
    });
    await http(app).post(`/opening-balance/${res.body.draft.id}/post`).set(owner.auth).expect(200);
    const roll = await raw.roll.findFirst({ where: { warehouseId: f.wh.id, itemId: f.f1.id } });
    expect(roll).toBeTruthy();
    expect(await raw.stockBalance.count({ where: { warehouseId: f.wh.id, itemId: f.f1.id } })).toBe(
      1,
    );
  });

  it('a 50-roll file across 5 items and 3 lots posts as one document (acceptance shape)', async () => {
    const f = await fixture();
    const items = [
      f.f1,
      f.f2,
      await w.item('fabric'),
      await w.item('fabric'),
      await w.item('fabric'),
    ];
    const rows: (string | number)[][] = [];
    for (let i = 0; i < 50; i++)
      rows.push([items[i % 5].code, `LOT-${(i % 3) + 1}`, 40 + i * 0.5, i % 2 ? 'A-1' : 'A-2']);
    const d = (await upload(f.wh.id, await xlsx(rows), gamal.auth).expect(200)).body.draft;
    expect(d.totals).toMatchObject({ items: 5, rolls: 50 });
    const posted = await http(app)
      .post(`/opening-balance/${d.id}/post`)
      .set(owner.auth)
      .expect(200);
    expect(posted.body.docNo).toMatch(/^F1-O-\d{2}\/\d+$/);
    expect(await raw.roll.count({ where: { warehouseId: f.wh.id } })).toBe(50);
    expect(await raw.stockMovement.count({ where: { documentId: d.id } })).toBe(50);
  });
});
