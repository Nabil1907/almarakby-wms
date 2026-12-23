import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login } from './helpers';
import { binary, harness, type Harness } from './stock-helpers';

/**
 * The Sprint 5 close-out's 8-step business walk, driven entirely through the real API (not hand-
 * traced): a Warraq series opens with the factory's own next automatic number, a short delivery
 * from cutting is justified with a variance and the series closes, `mgamal` records an order for
 * the seeded customer 04, the custodian (`gamal`) issues two batches through the set
 * builder (middle-heavy weights, leftover shown, no prices in the custodian's response), `mgamal`
 * invoices each batch (the second batch's price is suggested from the first), the delivery note
 * prints and is marked signed with a photo, the order closes exactly over the two batches, and one
 * issue is reversed cleanly — cancelling its invoice first, since `FinishedIssueService.reverse`
 * refuses to reverse an issue with a live invoice. The stock integrity check stays clean throughout.
 *
 * This dev database is shared with other seeded demo data (including an earlier Sprint 5 close-out
 * pass's own customer 04 / "S9" narrative), so unlike that narrative this test does not assert a
 * literal "S9" — Warraq's series counter has moved on since. What's actually being verified is the
 * mechanism (a new series takes the factory's current counter value, which then advances), which
 * holds regardless of what number that counter happens to be at when this test runs.
 */
describe('finished goods — full business walk (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  const raw = new PrismaClient();
  let owner: Awaited<ReturnType<typeof login>>;
  let gamal: Awaited<ReturnType<typeof login>>;
  let mgamal: Awaited<ReturnType<typeof login>>;
  let f1: { id: string };
  let finishedCategory: { id: string };
  let pcUnit: { id: string };

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    owner = await login(app, 'owner');
    gamal = await login(app, 'gamal');
    mgamal = await login(app, 'mgamal');
    f1 = await raw.factory.findUniqueOrThrow({ where: { code: 'F1' } });
    finishedCategory = await raw.category.findUniqueOrThrow({ where: { code: 'FINISHED' } });
    pcUnit = await raw.unit.findUniqueOrThrow({ where: { code: 'PC' } });
  });

  afterAll(async () => {
    await app.close();
    await raw.$disconnect();
  });

  let seq = 0;
  async function styleColor(sizes: string[]) {
    const tag = `WALK${++seq}-${randomUUID().slice(0, 6)}`;
    const base = await raw.itemBase.create({
      data: {
        code: `W${tag}`,
        nameAr: `موديل مشي ${tag}`,
        nameEn: `Walk style ${tag}`,
        categoryId: finishedCategory.id,
        stockUnitId: pcUnit.id,
        purchaseUnitId: pcUnit.id,
        searchText: `w${tag}`.toLowerCase(),
      },
    });
    const parent = await raw.item.create({
      data: {
        code: `${base.code}-00`,
        baseId: base.id,
        variantNameAr: 'بيج',
        variantNameEn: 'Beige',
        searchText: `${base.code} beige`.toLowerCase(),
      },
    });
    const children: Record<string, { id: string }> = {};
    for (const size of sizes) {
      children[size] = await raw.item.create({
        data: {
          code: `${base.code}-${size}`,
          baseId: base.id,
          parentItemId: parent.id,
          size,
          variantNameAr: `بيج ${size}`,
          variantNameEn: `Beige ${size}`,
          searchText: `${base.code} ${size}`.toLowerCase(),
        },
      });
    }
    return { parent, children };
  }

  async function finishedWarehouse() {
    const tag = randomUUID().slice(0, 6);
    return raw.warehouse.create({
      data: {
        factoryId: f1.id,
        code: `TWALK${tag}`,
        nameAr: `مخزن تام مشي ${tag}`,
        nameEn: `Walk finished ${tag}`,
        kind: 'FINISHED',
        searchText: `twalk${tag}`,
        liveFrom: new Date('2020-01-01'),
      },
    });
  }

  it('walks the whole flow end to end', async () => {
    const sc = await styleColor(['48', '50', '52']);
    const wh = await finishedWarehouse();

    // ── Step 1: a Warraq series gets its number automatically ──
    const factoryBefore = await raw.factory.findUniqueOrThrow({ where: { id: f1.id } });
    const nextNo = factoryBefore.seriesNextNo;
    const plan = [
      { itemId: sc.children['48'].id, plannedQty: 10 },
      { itemId: sc.children['50'].id, plannedQty: 16 },
      { itemId: sc.children['52'].id, plannedQty: 10 },
    ];
    const seriesRes = await http(app)
      .post('/series')
      .set(owner.auth)
      .send({ factoryId: f1.id, plan })
      .expect(201);
    expect(seriesRes.body.no).toBe(nextNo);
    expect(seriesRes.body.displayNo).toBe(`S${nextNo}`);
    const seriesId = seriesRes.body.id as string;
    await http(app)
      .get(`/series/${seriesId}/pdf`)
      .set(owner.auth)
      .buffer(true)
      .parse(binary as never)
      .expect(200);

    const factoryAfter = await raw.factory.findUniqueOrThrow({ where: { id: f1.id } });
    expect(factoryAfter.seriesNextNo).toBe(nextNo + 1);

    // ── Step 2: a short delivery from cutting, justified, then the series closes ──
    const receiptRes = await http(app)
      .post('/finished/receipts')
      .set(gamal.auth)
      .send({
        factoryId: f1.id,
        warehouseId: wh.id,
        seriesId,
        lines: [
          { itemId: sc.children['48'].id, qty: '7' },
          { itemId: sc.children['50'].id, qty: '13' },
          { itemId: sc.children['52'].id, qty: '7' },
        ],
      })
      .expect(201);
    await http(app)
      .get(`/finished/receipts/${receiptRes.body.id}/pdf`)
      .set(gamal.auth)
      .buffer(true)
      .parse(binary as never)
      .expect(200);

    const blocked = await http(app).post(`/series/${seriesId}/close`).set(owner.auth).expect(400);
    expect(blocked.body.code).toBe('UNEXPLAINED_DIFFERENCE');
    for (const size of ['48', '50', '52']) {
      await http(app)
        .post(`/series/${seriesId}/variances`)
        .set(owner.auth)
        .send({ itemId: sc.children[size].id, reason: 'CUTTING_WASTE', qty: 3 })
        .expect(200);
    }
    await http(app).post(`/series/${seriesId}/close`).set(owner.auth).expect(200);

    // ── Step 3: mgamal records an order for the seeded customer 04 ──
    const customer = await raw.customer.findFirstOrThrow({ where: { code: '04' } });
    const order = await http(app)
      .post('/orders')
      .set(mgamal.auth)
      .send({
        customerId: customer.id,
        lines: [{ itemId: sc.parent.id, unit: 'SETS', qtySets: 6 }],
      })
      .expect(201);
    const orderId = order.body.id as string;
    const orderLineId = order.body.lines[0].id as string;

    // ── Step 4: the custodian issues the first batch in sets via the set builder ──
    // Stock is {48:7, 50:13, 52:7}; targetSets=3 gives weights floor(stock/3) clamped to maxPerSize
    // 3: 48→2, 50→3 (clamped from 4), 52→2 — middle-heavy, as the spec expects — setsBuilt=3,
    // leftover {48:1, 50:4, 52:1}.
    const propose1 = await http(app)
      .post('/finished/issues/propose')
      .set(gamal.auth)
      .send({ warehouseId: wh.id, itemId: sc.parent.id, targetSets: 3 })
      .expect(201);
    expect(propose1.body.weights['50']).toBeGreaterThan(propose1.body.weights['48']);
    expect(propose1.body.weights['50']).toBeGreaterThan(propose1.body.weights['52']);
    expect(propose1.body.setsBuilt).toBe(3);
    expect(propose1.body.leftover).toEqual({ '48': 1, '50': 4, '52': 1 });
    expect(propose1.body.unitPrice).toBeUndefined();

    const issue1 = await http(app)
      .post('/finished/issues')
      .set(gamal.auth)
      .send({
        factoryId: f1.id,
        warehouseId: wh.id,
        salesOrderId: orderId,
        lines: [
          {
            salesOrderLineId: orderLineId,
            itemId: sc.parent.id,
            sets: 3,
            sizes: { '48': 6, '50': 9, '52': 6 },
          },
        ],
      })
      .expect(201);
    // `unitPrice` is a generic, unused DocumentLine column here (finished issues aren't priced at
    // all) — the real guarantee is that no line ever carries an actual price value.
    for (const line of issue1.body.lines as { unitPrice?: unknown }[])
      expect(line.unitPrice ?? null).toBeNull();

    // ── Step 5: mgamal invoices the first batch; no prior price, so one must be given ──
    const priceBefore = await http(app)
      .get(`/invoices/price-suggestion/${sc.parent.id}/${customer.id}`)
      .set(mgamal.auth)
      .expect(200);
    expect(priceBefore.body.unitPrice).toBeNull();
    const invoice1 = await http(app)
      .post('/invoices')
      .set(mgamal.auth)
      .send({
        issueDocumentId: issue1.body.id,
        lines: [{ itemId: sc.parent.id, unitPrice: '100.00' }],
      })
      .expect(201);
    expect(invoice1.body.totalEgp).toBe('2100.00'); // 21 pieces * 100.00

    // ── Step 6: the delivery note prints and is marked signed with a photo ──
    const dnPdf = await http(app)
      .get(`/invoices/${invoice1.body.id}/delivery-note/pdf`)
      .set(mgamal.auth)
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    expect((dnPdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    await http(app)
      .post(`/invoices/${invoice1.body.id}/delivery-note/sign`)
      .set(mgamal.auth)
      .expect(201);
    await http(app)
      .post(`/invoices/${invoice1.body.id}/delivery-note/photo`)
      .set(mgamal.auth)
      .attach('file', Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43]), 'signed.jpg')
      .expect(201);
    const signedNote = await raw.salesInvoice.findUniqueOrThrow({
      where: { id: invoice1.body.id },
    });
    expect(signedNote.deliveryNoteSignedAt).not.toBeNull();
    expect(signedNote.deliveryNotePhotoAttachmentId).not.toBeNull();

    // ── Step 7: the order shows what's remaining; a second batch + invoice close it ──
    const afterBatch1 = await http(app).get(`/orders/${orderId}`).set(mgamal.auth).expect(200);
    expect(afterBatch1.body.lines[0].setsIssued).toBe(3);
    expect(afterBatch1.body.status).toBe('PARTIAL');

    const issue2 = await http(app)
      .post('/finished/issues')
      .set(gamal.auth)
      .send({
        factoryId: f1.id,
        warehouseId: wh.id,
        salesOrderId: orderId,
        lines: [
          {
            salesOrderLineId: orderLineId,
            itemId: sc.parent.id,
            sets: 3,
            sizes: { '48': 1, '50': 4, '52': 1 },
          },
        ],
      })
      .expect(201);

    // The second batch's suggested price comes from the first batch's invoiced price.
    const priceAfterBatch1 = await http(app)
      .get(`/invoices/price-suggestion/${sc.parent.id}/${customer.id}`)
      .set(mgamal.auth)
      .expect(200);
    expect(priceAfterBatch1.body.unitPrice).toBe('100.00');
    const invoice2 = await http(app)
      .post('/invoices')
      .set(mgamal.auth)
      .send({
        issueDocumentId: issue2.body.id,
        lines: [{ itemId: sc.parent.id, unitPrice: priceAfterBatch1.body.unitPrice }],
      })
      .expect(201);
    expect(invoice2.body.totalEgp).toBe('600.00'); // 6 pieces * 100.00

    const afterBatch2 = await http(app).get(`/orders/${orderId}`).set(mgamal.auth).expect(200);
    expect(afterBatch2.body.lines[0].setsIssued).toBe(6);
    expect(afterBatch2.body.status).toBe('FULFILLED');

    // ── Step 8: one issue is reversed; stock and the invoice follow correctly ──
    // `invoices.cancel` is an owner-only permission in this repo's roles (not granted to mgamal).
    await http(app)
      .post(`/invoices/${invoice2.body.id}/cancel`)
      .set(owner.auth)
      .send({ reason: 'اختبار العكس' })
      .expect(201);
    // So is reversing an issue: gamal issued it, only the owner undoes it.
    await http(app)
      .post(`/finished/issues/${issue2.body.id}/reverse`)
      .set(gamal.auth)
      .send({ reason: 'اختبار العكس' })
      .expect(403);
    await http(app)
      .post(`/finished/issues/${issue2.body.id}/reverse`)
      .set(owner.auth)
      .send({ reason: 'اختبار العكس' })
      .expect(201);

    const bal48 = await raw.stockBalance.findFirst({
      where: { itemId: sc.children['48'].id, warehouseId: wh.id },
    });
    const bal50 = await raw.stockBalance.findFirst({
      where: { itemId: sc.children['50'].id, warehouseId: wh.id },
    });
    const bal52 = await raw.stockBalance.findFirst({
      where: { itemId: sc.children['52'].id, warehouseId: wh.id },
    });
    expect(bal48?.qty.toString()).toBe('1');
    expect(bal50?.qty.toString()).toBe('4');
    expect(bal52?.qty.toString()).toBe('1');

    const invoice2After = await raw.salesInvoice.findUniqueOrThrow({
      where: { id: invoice2.body.id },
    });
    expect(invoice2After.status).toBe('CANCELLED');

    const orderFinal = await http(app).get(`/orders/${orderId}`).set(mgamal.auth).expect(200);
    expect(orderFinal.body.lines[0].setsIssued).toBe(3);
    expect(orderFinal.body.status).toBe('PARTIAL');

    await app.get(PermissionService).invalidateAll();
    const integrity = await h.integrity.check();
    const own = integrity.differences.filter((d) => d.warehouseId === wh.id);
    expect(own).toEqual([]);
  }, 30000);
});
