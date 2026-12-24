import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { DocumentPdfService } from '../src/modules/documents/document-pdf.service';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login, makeUser } from './helpers';
import { binary, harness, type Harness } from './stock-helpers';

/**
 * End to end through Sprint 5's finished-goods store: series reconciliation/closing rules,
 * the order -> set-builder issue -> invoice chain (including the price-suggestion order and the
 * cancel-and-reinvoice row reuse), using `owner` (superadmin) throughout so the test exercises
 * business rules rather than permission scoping (covered separately by guard.e2e-spec.ts).
 */
describe('finished goods (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  const raw = new PrismaClient();
  let owner: Awaited<ReturnType<typeof login>>;
  let f1: { id: string };
  let finishedCategory: { id: string; stockUnitId?: string };
  let pcUnit: { id: string };

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    owner = await login(app, 'owner');
    f1 = await raw.factory.findUniqueOrThrow({ where: { code: 'F1' } });
    finishedCategory = await raw.category.findUniqueOrThrow({ where: { code: 'FINISHED' } });
    pcUnit = await raw.unit.findUniqueOrThrow({ where: { code: 'PC' } });
  });

  afterAll(async () => {
    await app.close();
    await raw.$disconnect();
  });

  let seq = 0;
  /** A style-color parent item plus N size SKUs, all FINISHED category. */
  async function styleColor(sizes: string[]) {
    const tag = `${++seq}-${randomUUID().slice(0, 6)}`;
    const base = await raw.itemBase.create({
      data: {
        code: `SC${tag}`,
        nameAr: `موديل اختبار ${tag}`,
        nameEn: `Test style ${tag}`,
        categoryId: finishedCategory.id,
        stockUnitId: pcUnit.id,
        purchaseUnitId: pcUnit.id,
        searchText: `sc${tag}`,
      },
    });
    const parent = await raw.item.create({
      data: {
        code: `${base.code}-00`,
        baseId: base.id,
        variantNameAr: 'أسود',
        variantNameEn: 'Black',
        searchText: `${base.code} black`.toLowerCase(),
      },
    });
    const children: Awaited<ReturnType<typeof raw.item.create>>[] = [];
    for (const size of sizes) {
      children.push(
        await raw.item.create({
          data: {
            code: `${base.code}-${size}`,
            baseId: base.id,
            parentItemId: parent.id,
            size,
            variantNameAr: `أسود ${size}`,
            variantNameEn: `Black ${size}`,
            searchText: `${base.code} ${size}`.toLowerCase(),
          },
        }),
      );
    }
    return { parent, children: Object.fromEntries(sizes.map((s, i) => [s, children[i]])) };
  }

  async function finishedWarehouse() {
    const tag = randomUUID().slice(0, 6);
    return raw.warehouse.create({
      data: {
        factoryId: f1.id,
        code: `TFIN${tag}`,
        nameAr: `مخزن تام ${tag}`,
        nameEn: `Finished ${tag}`,
        kind: 'FINISHED',
        searchText: `tfin${tag}`,
        liveFrom: new Date('2020-01-01'),
      },
    });
  }

  async function openSeries(plan: { itemId: string; plannedQty: number }[]) {
    const res = await http(app)
      .post('/series')
      .set(owner.auth)
      .send({ factoryId: f1.id, plan })
      .expect(201);
    await app.get(PermissionService).invalidateAll();
    return res.body as { id: string };
  }

  async function postFinishedReceipt(
    warehouseId: string,
    seriesId: string,
    lines: { itemId: string; qty: string }[],
  ) {
    return http(app)
      .post('/finished/receipts')
      .set(owner.auth)
      .send({ factoryId: f1.id, warehouseId, seriesId, lines })
      .expect(201);
  }

  describe('series reconciliation and closing rules', () => {
    it('closes cleanly when the plan exactly matches what was received', async () => {
      const sc = await styleColor(['48']);
      const wh = await finishedWarehouse();
      const series = await openSeries([{ itemId: sc.children['48'].id, plannedQty: 10 }]);
      await postFinishedReceipt(wh.id, series.id, [{ itemId: sc.children['48'].id, qty: '10' }]);

      const detail = await http(app).get(`/series/${series.id}`).set(owner.auth).expect(200);
      const row = detail.body.reconciliation.find(
        (r: { itemId: string }) => r.itemId === sc.children['48'].id,
      );
      expect(row.planned).toBe(10);
      expect(row.received).toBe(10);
      expect(row.unexplained).toBe(0);

      await http(app).post(`/series/${series.id}/close`).set(owner.auth).expect(200);
    });

    it('refuses to close with an unexplained difference, even after it is marked STILL_IN_PRODUCTION', async () => {
      const sc = await styleColor(['50']);
      const wh = await finishedWarehouse();
      const series = await openSeries([{ itemId: sc.children['50'].id, plannedQty: 10 }]);
      await postFinishedReceipt(wh.id, series.id, [{ itemId: sc.children['50'].id, qty: '7' }]);

      const before = await http(app).post(`/series/${series.id}/close`).set(owner.auth).expect(400);
      expect(before.body.code).toBe('UNEXPLAINED_DIFFERENCE');

      await http(app)
        .post(`/series/${series.id}/variances`)
        .set(owner.auth)
        .send({ itemId: sc.children['50'].id, reason: 'STILL_IN_PRODUCTION', qty: 3 })
        .expect(200);
      const detail = await http(app).get(`/series/${series.id}`).set(owner.auth).expect(200);
      const row = detail.body.reconciliation.find(
        (r: { itemId: string }) => r.itemId === sc.children['50'].id,
      );
      expect(row.unexplained).toBe(0);

      const stillBlocked = await http(app)
        .post(`/series/${series.id}/close`)
        .set(owner.auth)
        .expect(400);
      expect(stillBlocked.body.code).toBe('STILL_IN_PRODUCTION');
    });

    it('closes once the shortfall is explained with a reason other than STILL_IN_PRODUCTION', async () => {
      const sc = await styleColor(['52']);
      const wh = await finishedWarehouse();
      const series = await openSeries([{ itemId: sc.children['52'].id, plannedQty: 10 }]);
      await postFinishedReceipt(wh.id, series.id, [{ itemId: sc.children['52'].id, qty: '7' }]);
      await http(app)
        .post(`/series/${series.id}/variances`)
        .set(owner.auth)
        .send({ itemId: sc.children['52'].id, reason: 'CUTTING_WASTE', qty: 3 })
        .expect(200);
      await http(app).post(`/series/${series.id}/close`).set(owner.auth).expect(200);
    });
  });

  describe('order -> set-builder issue -> invoice', () => {
    it('proposes a batch and posts the issue against both size SKUs, fulfilling the order exactly', async () => {
      const sc = await styleColor(['44', '46']);
      const wh = await finishedWarehouse();
      const series = await openSeries([
        { itemId: sc.children['44'].id, plannedQty: 10 },
        { itemId: sc.children['46'].id, plannedQty: 10 },
      ]);
      await postFinishedReceipt(wh.id, series.id, [
        { itemId: sc.children['44'].id, qty: '10' },
        { itemId: sc.children['46'].id, qty: '10' },
      ]);

      const customer = await raw.customer.create({
        data: { nameAr: `عميل ${randomUUID().slice(0, 6)}`, type: 'WHOLESALE', searchText: 'test' },
      });
      // The order asks for 3 sets, matching what the set builder can actually build below — an
      // issue is never allowed to post more sets than the order line has left (OVER_REMAINING).
      const order = await http(app)
        .post('/orders')
        .set(owner.auth)
        .send({
          customerId: customer.id,
          lines: [{ itemId: sc.parent.id, unit: 'SETS', qtySets: 3 }],
        })
        .expect(201);
      const orderLineId = order.body.lines[0].id;

      // targetSets=2 over stock {44:10, 46:10}: weight = min(3, floor(10/2)) = 3 for both sizes,
      // so setsBuilt = min(floor(10/3), floor(10/3)) = 3 — the set builder can build more sets than
      // the target when the per-size weights round down (see set-builder.ts's worked example).
      const proposal = await http(app)
        .post('/finished/issues/propose')
        .set(owner.auth)
        .send({ warehouseId: wh.id, itemId: sc.parent.id, targetSets: 2 })
        .expect(201);
      expect(proposal.body.setsBuilt).toBe(3);
      expect(proposal.body.weights['44']).toBe(3);
      expect(proposal.body.weights['46']).toBe(3);

      const issue = await http(app)
        .post('/finished/issues')
        .set(owner.auth)
        .send({
          factoryId: f1.id,
          warehouseId: wh.id,
          salesOrderId: order.body.id,
          lines: [
            {
              salesOrderLineId: orderLineId,
              itemId: sc.parent.id,
              sets: proposal.body.setsBuilt,
              sizes: { '44': 9, '46': 9 },
            },
          ],
        })
        .expect(201);

      const bal44 = await raw.stockBalance.findFirst({
        where: { itemId: sc.children['44'].id, warehouseId: wh.id },
      });
      const bal46 = await raw.stockBalance.findFirst({
        where: { itemId: sc.children['46'].id, warehouseId: wh.id },
      });
      expect(bal44?.qty.toString()).toBe('1');
      expect(bal46?.qty.toString()).toBe('1');

      const orderAfter = await http(app)
        .get(`/orders/${order.body.id}`)
        .set(owner.auth)
        .expect(200);
      expect(orderAfter.body.lines[0].setsIssued).toBe(3);
      expect(orderAfter.body.status).toBe('FULFILLED');

      // ── invoice: price-suggestion order, duplicate-create rejection, cancel + re-invoice ──
      const beforeAnyPrice = await http(app)
        .get(`/invoices/price-suggestion/${sc.parent.id}/${customer.id}`)
        .set(owner.auth)
        .expect(200);
      expect(beforeAnyPrice.body.unitPrice).toBeNull();

      await http(app)
        .post('/admin/prices')
        .set(owner.auth)
        .send({ itemId: sc.parent.id, customerType: 'WHOLESALE', unitPrice: '80.00' })
        .expect(201);
      const withPriceList = await http(app)
        .get(`/invoices/price-suggestion/${sc.parent.id}/${customer.id}`)
        .set(owner.auth)
        .expect(200);
      expect(withPriceList.body.unitPrice).toBe('80.00');

      const invoice = await http(app)
        .post('/invoices')
        .set(owner.auth)
        .send({
          issueDocumentId: issue.body.id,
          lines: [{ itemId: sc.parent.id, unitPrice: '100.00' }],
        })
        .expect(201);
      expect(invoice.body.totalEgp).toBe('1800.00'); // 18 pieces * 100.00
      expect(invoice.body.status).toBe('POSTED');

      // once this customer has an invoiced price, it outranks the price list.
      const afterInvoice = await http(app)
        .get(`/invoices/price-suggestion/${sc.parent.id}/${customer.id}`)
        .set(owner.auth)
        .expect(200);
      expect(afterInvoice.body.unitPrice).toBe('100.00');

      const duplicate = await http(app)
        .post('/invoices')
        .set(owner.auth)
        .send({
          issueDocumentId: issue.body.id,
          lines: [{ itemId: sc.parent.id, unitPrice: '100.00' }],
        })
        .expect(400);
      expect(duplicate.body.code).toBe('ALREADY_INVOICED');

      await http(app)
        .post(`/invoices/${invoice.body.id}/cancel`)
        .set(owner.auth)
        .send({ reason: 'test cancel' })
        .expect(201);
      const cancelled = await http(app)
        .get(`/invoices/${invoice.body.id}`)
        .set(owner.auth)
        .expect(200);
      expect(cancelled.body.status).toBe('CANCELLED');

      const reinvoiced = await http(app)
        .post('/invoices')
        .set(owner.auth)
        .send({
          issueDocumentId: issue.body.id,
          lines: [{ itemId: sc.parent.id, unitPrice: '90.00' }],
        })
        .expect(201);
      expect(reinvoiced.body.id).toBe(invoice.body.id);
      expect(reinvoiced.body.docNo).toBe(invoice.body.docNo); // same year/number: the row was reused, not duplicated.
      expect(reinvoiced.body.status).toBe('POSTED');
      expect(reinvoiced.body.totalEgp).toBe('1620.00'); // 18 * 90.00
    });

    it('the invoice of a part delivery prints the sets of that delivery, not of the whole order', async () => {
      const sc = await styleColor(['44', '46']);
      const wh = await finishedWarehouse();
      const plan = Object.values(sc.children).map((c) => ({ itemId: c.id, plannedQty: 12 }));
      const series = await openSeries(plan);
      await postFinishedReceipt(
        wh.id,
        series.id,
        plan.map((p) => ({ itemId: p.itemId, qty: '12' })),
      );
      const customer = await raw.customer.create({
        data: { nameAr: `عميل ${randomUUID().slice(0, 6)}`, type: 'WHOLESALE', searchText: 'test' },
      });
      const order = await http(app)
        .post('/orders')
        .set(owner.auth)
        .send({
          customerId: customer.id,
          lines: [{ itemId: sc.parent.id, unit: 'SETS', qtySets: 6 }],
        })
        .expect(201);

      const render = jest
        .spyOn(app.get(DocumentPdfService), 'renderInvoice')
        .mockResolvedValue(Buffer.from('x'));
      try {
        for (const [sets, each] of [
          [4, 8],
          [2, 4],
        ]) {
          const issue = await http(app)
            .post('/finished/issues')
            .set(owner.auth)
            .send({
              factoryId: f1.id,
              warehouseId: wh.id,
              salesOrderId: order.body.id,
              lines: [
                {
                  salesOrderLineId: order.body.lines[0].id,
                  itemId: sc.parent.id,
                  sets,
                  sizes: { '44': each, '46': each },
                },
              ],
            })
            .expect(201);
          const invoice = await http(app)
            .post('/invoices')
            .set(owner.auth)
            .send({
              issueDocumentId: issue.body.id,
              lines: [{ itemId: sc.parent.id, unitPrice: '10' }],
            })
            .expect(201);
          await http(app).get(`/invoices/${invoice.body.id}/pdf`).set(owner.auth).expect(200);
          const printed = render.mock.lastCall![0];
          expect(printed.doc.sets).toBe(String(sets));
          expect(printed.lines[0].pieces).toBe(each * 2);
        }
      } finally {
        render.mockRestore();
      }
    });

    it('fulfils a PIECES-unit order line only once every size is issued exactly', async () => {
      const sc = await styleColor(['54']);
      const wh = await finishedWarehouse();
      const series = await openSeries([{ itemId: sc.children['54'].id, plannedQty: 6 }]);
      await postFinishedReceipt(wh.id, series.id, [{ itemId: sc.children['54'].id, qty: '6' }]);

      const customer = await raw.customer.create({
        data: { nameAr: `عميل ${randomUUID().slice(0, 6)}`, type: 'RETAIL', searchText: 'test' },
      });
      const order = await http(app)
        .post('/orders')
        .set(owner.auth)
        .send({
          customerId: customer.id,
          lines: [{ itemId: sc.parent.id, unit: 'PIECES', qtyPiecesBySize: { '54': 6 } }],
        })
        .expect(201);
      const orderLineId = order.body.lines[0].id;

      await http(app)
        .post('/finished/issues')
        .set(owner.auth)
        .send({
          factoryId: f1.id,
          warehouseId: wh.id,
          salesOrderId: order.body.id,
          lines: [{ salesOrderLineId: orderLineId, itemId: sc.parent.id, sizes: { '54': 4 } }],
        })
        .expect(201);
      const partial = await http(app).get(`/orders/${order.body.id}`).set(owner.auth).expect(200);
      expect(partial.body.status).toBe('PARTIAL');

      const line2 = partial.body.lines[0];
      await http(app)
        .post('/finished/issues')
        .set(owner.auth)
        .send({
          factoryId: f1.id,
          warehouseId: wh.id,
          salesOrderId: order.body.id,
          lines: [{ salesOrderLineId: line2.id, itemId: sc.parent.id, sizes: { '54': 2 } }],
        })
        .expect(201);
      const full = await http(app).get(`/orders/${order.body.id}`).set(owner.auth).expect(200);
      expect(full.body.status).toBe('FULFILLED');
    });
  });

  describe('prices stay hidden from store custodians (Sprint 5 close-out, Step 3)', () => {
    it('a custodian without prices.view never sees price fields on an invoice, and cannot open invoice or delivery-note PDFs; mgamal can', async () => {
      const sc = await styleColor(['60']);
      const wh = await finishedWarehouse();
      const series = await openSeries([{ itemId: sc.children['60'].id, plannedQty: 5 }]);
      await postFinishedReceipt(wh.id, series.id, [{ itemId: sc.children['60'].id, qty: '5' }]);
      const customer = await raw.customer.create({
        data: { nameAr: `عميل ${randomUUID().slice(0, 6)}`, type: 'RETAIL', searchText: 'test' },
      });
      const order = await http(app)
        .post('/orders')
        .set(owner.auth)
        .send({
          customerId: customer.id,
          lines: [{ itemId: sc.parent.id, unit: 'PIECES', qtyPiecesBySize: { '60': 5 } }],
        })
        .expect(201);
      const issue = await http(app)
        .post('/finished/issues')
        .set(owner.auth)
        .send({
          factoryId: f1.id,
          warehouseId: wh.id,
          salesOrderId: order.body.id,
          lines: [
            { salesOrderLineId: order.body.lines[0].id, itemId: sc.parent.id, sizes: { '60': 5 } },
          ],
        })
        .expect(201);
      const invoice = await http(app)
        .post('/invoices')
        .set(owner.auth)
        .send({
          issueDocumentId: issue.body.id,
          lines: [{ itemId: sc.parent.id, unitPrice: '77.00' }],
        })
        .expect(201);

      const custodian = await makeUser(raw, { role: 'warehouse_manager', factoryCode: 'F1' });
      const custodianAuth = (await login(app, custodian.username)).auth;
      const mgamalAuth = (await login(app, 'mgamal')).auth;

      // GET /invoices/:id itself is already gated behind `sales.invoice` inside InvoicesService
      // (access.require), which a plain warehouse_manager custodian doesn't hold.
      await http(app).get(`/invoices/${invoice.body.id}`).set(custodianAuth).expect(403);
      const asGamal = await http(app)
        .get(`/invoices/${invoice.body.id}`)
        .set(mgamalAuth)
        .expect(200);
      expect(asGamal.body.totalEgp).toBe('385.00');

      await http(app).get(`/invoices/${invoice.body.id}/pdf`).set(custodianAuth).expect(403);
      await http(app).get(`/invoices/${invoice.body.id}/pdf`).set(mgamalAuth).expect(200);
      await http(app)
        .get(`/invoices/${invoice.body.id}/delivery-note/pdf`)
        .set(custodianAuth)
        .expect(403);
      await http(app)
        .get(`/invoices/${invoice.body.id}/delivery-note/pdf`)
        .set(mgamalAuth)
        .expect(200);
    }, 20000);
  });

  describe('prints (Sprint 5 close-out gap closed: series-card, finished-receipt, finished-issue)', () => {
    async function pdf(path: string) {
      return http(app)
        .get(path)
        .set(owner.auth)
        .buffer(true)
        .parse(binary as never)
        .expect(200);
    }

    it('prints a series card, a finished-goods receipt and a finished-goods issue against real posted records', async () => {
      const sc = await styleColor(['46', '48']);
      const wh = await finishedWarehouse();
      const series = await openSeries([
        { itemId: sc.children['46'].id, plannedQty: 4 },
        { itemId: sc.children['48'].id, plannedQty: 4 },
      ]);

      const seriesPdf = await pdf(`/series/${series.id}/pdf`);
      expect((seriesPdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

      const receipt = await postFinishedReceipt(wh.id, series.id, [
        { itemId: sc.children['46'].id, qty: '4' },
        { itemId: sc.children['48'].id, qty: '4' },
      ]);
      const receiptPdf = await pdf(`/finished/receipts/${receipt.body.id}/pdf`);
      expect((receiptPdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

      const customer = await raw.customer.create({
        data: { nameAr: `عميل ${randomUUID().slice(0, 6)}`, type: 'WHOLESALE', searchText: 'test' },
      });
      const order = await http(app)
        .post('/orders')
        .set(owner.auth)
        .send({
          customerId: customer.id,
          lines: [{ itemId: sc.parent.id, unit: 'PIECES', qtyPiecesBySize: { '46': 4, '48': 4 } }],
        })
        .expect(201);
      const issue = await http(app)
        .post('/finished/issues')
        .set(owner.auth)
        .send({
          factoryId: f1.id,
          warehouseId: wh.id,
          salesOrderId: order.body.id,
          lines: [
            {
              salesOrderLineId: order.body.lines[0].id,
              itemId: sc.parent.id,
              sizes: { '46': 4, '48': 4 },
            },
          ],
        })
        .expect(201);
      const issuePdf = await pdf(`/finished/issues/${issue.body.id}/pdf`);
      expect((issuePdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    }, 20000);
  });
});
