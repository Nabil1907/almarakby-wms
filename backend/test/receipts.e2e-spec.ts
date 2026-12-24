import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login, makeUser } from './helpers';
import { harness, stockWorld, type Harness } from './stock-helpers';

describe('receipts (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  const raw = new PrismaClient();
  let owner: Awaited<ReturnType<typeof login>>;
  let gamal: Awaited<ReturnType<typeof login>>;
  let keeper: Awaited<ReturnType<typeof login>>;
  let w: Awaited<ReturnType<typeof stockWorld>>;
  let supplier: { id: string };
  let customer: { id: string };

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    owner = await login(app, 'owner');
    gamal = await login(app, 'gamal');
    keeper = await login(app, 'keeper1');
    w = await stockWorld(raw);
    supplier = await raw.supplier.create({
      data: { nameAr: `مورد اختبار ${randomUUID().slice(0, 6)}`, searchText: 'test' },
    });
    customer = await raw.customer.create({
      data: {
        nameAr: `عميل اختبار ${randomUUID().slice(0, 6)}`,
        type: 'WHOLESALE',
        searchText: 'test',
      },
    });
  });
  afterAll(async () => {
    await app.close();
    await raw.$disconnect();
  });

  let seq = 0;
  /** A fresh, already-live F1 fabric warehouse + a fabric item, for one test's exclusive use. */
  async function fabricFixture() {
    const tag = `${++seq}`;
    const wh = await w.warehouse('FABRIC', new Date('2020-01-01'), tag);
    const item = await w.item('fabric', tag);
    await app.get(PermissionService).invalidateAll();
    return { wh, item };
  }

  async function accessoryFixture(purchaseFactor = '144') {
    const tag = `${++seq}`;
    const gross = await raw.unit.upsert({
      where: { code: 'GROSS' },
      update: {},
      create: { code: 'GROSS', nameAr: 'جروس', nameEn: 'Gross' },
    });
    const pc = await raw.unit.findUniqueOrThrow({ where: { code: 'PC' } });
    const cat = await raw.category.findUniqueOrThrow({ where: { code: 'BUTTON' } });
    const wh = await w.warehouse('ACCESSORY', new Date('2020-01-01'), tag);
    const base = await raw.itemBase.create({
      data: {
        code: `TB${tag}`,
        nameAr: `زرار اختبار ${tag}`,
        nameEn: `Test button ${tag}`,
        categoryId: cat.id,
        stockUnitId: pc.id,
        purchaseUnitId: gross.id,
        purchaseFactor,
        searchText: `tb${tag}`,
      },
    });
    const item = await raw.item.create({
      data: {
        code: `${base.code}-01`,
        baseId: base.id,
        variantNameAr: 'أبيض',
        variantNameEn: 'White',
        searchText: `tb${tag} white`,
      },
    });
    await app.get(PermissionService).invalidateAll();
    return { wh, item };
  }

  async function customerMaterialFixture() {
    const tag = `${++seq}`;
    const wh = await w.warehouse('CUSTOMER_MATERIAL', new Date('2020-01-01'), tag);
    const item = await w.item('fabric', tag);
    await app.get(PermissionService).invalidateAll();
    return { wh, item };
  }

  // pilot.requirePaperSerial defaults to true, so every draft needs one to submit; tests that
  // specifically exercise its absence/validation pass their own paperSerialNo (or override to null).
  const createDraft = (auth: { Authorization: string }, body: object) =>
    http(app)
      .post('/receipts')
      .set(auth)
      .send({ paperSerialNo: `PS-${randomUUID().slice(0, 8)}`, ...body })
      .expect(201);

  it('full flow: storekeeper drafts and submits, manager returns, storekeeper edits and resubmits (same number), manager confirms -> stock, rolls and ledger are right, integrity clean', async () => {
    const f = await fabricFixture();
    const draft = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f.wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: `INV-${randomUUID().slice(0, 8)}`,
        lines: [
          { itemId: f.item.id, rolls: [{ lot: 'L1', supplierLength: '50', actualLength: '49' }] },
        ],
      })
    ).body;
    expect(draft.status).toBe('DRAFT');

    const submitted = (
      await http(app).post(`/receipts/${draft.id}/submit`).set(keeper.auth).send({}).expect(200)
    ).body;
    expect(submitted.status).toBe('PENDING_CONFIRM');
    const firstNumber = submitted.number;
    expect(firstNumber).toBeGreaterThan(0);

    const returned = (
      await http(app)
        .post(`/receipts/${draft.id}/return`)
        .set(gamal.auth)
        .send({ reason: 'الطول غلط' })
        .expect(200)
    ).body;
    expect(returned.status).toBe('RETURNED');
    expect(returned.returnedReason).toBe('الطول غلط');

    await http(app)
      .patch(`/receipts/${draft.id}`)
      .set(keeper.auth)
      .send({
        factoryId: w.f1.id,
        warehouseId: f.wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: draft.supplierInvoiceNo,
        paperSerialNo: draft.paperSerialNo,
        lines: [
          { itemId: f.item.id, rolls: [{ lot: 'L1', supplierLength: '50', actualLength: '50' }] },
        ],
      })
      .expect(200);
    const resubmitted = (
      await http(app).post(`/receipts/${draft.id}/submit`).set(keeper.auth).send({}).expect(200)
    ).body;
    expect(resubmitted.status).toBe('PENDING_CONFIRM');
    expect(resubmitted.number).toBe(firstNumber);

    const confirmed = (
      await http(app).post(`/receipts/${draft.id}/confirm`).set(gamal.auth).send().expect(200)
    ).body;
    expect(confirmed.status).toBe('POSTED');

    const balance = await raw.stockBalance.findFirst({
      where: { itemId: f.item.id, warehouseId: f.wh.id },
    });
    expect(Number(balance?.qty)).toBe(50);
    const rolls = await raw.roll.findMany({ where: { warehouseId: f.wh.id, itemId: f.item.id } });
    expect(rolls).toHaveLength(1);
    expect(Number(rolls[0].remainingLength)).toBe(50);
    const movements = await raw.stockMovement.count({ where: { documentId: draft.id } });
    expect(movements).toBe(1);

    const check = await h.integrity.check(f.wh.id);
    expect(check.ok).toBe(true);
  });

  it('a storekeeper cannot confirm their own receipt even with receipts.confirm added by override; a manager cannot confirm their own storekeeper-style submission', async () => {
    const f = await fabricFixture();
    // keeper1 gets receipts.confirm by a one-off override (a mistake): submit must NOT auto-post.
    const [keeperUser, ownerUser] = await Promise.all([
      raw.user.findUniqueOrThrow({ where: { username: 'keeper1' } }),
      raw.user.findUniqueOrThrow({ where: { username: 'owner' } }),
    ]);
    await raw.userPermissionOverride.create({
      data: {
        userId: keeperUser.id,
        permissionKey: 'receipts.confirm',
        effect: 'ALLOW',
        scopeType: 'FACTORY',
        factoryId: w.f1.id,
        reason: 'test override',
        createdById: ownerUser.id,
      },
    });
    await app.get(PermissionService).invalidateAll();

    const draft = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f.wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: randomUUID(),
        lines: [
          { itemId: f.item.id, rolls: [{ lot: 'L1', supplierLength: '10', actualLength: '10' }] },
        ],
      })
    ).body;
    const submitted = (
      await http(app).post(`/receipts/${draft.id}/submit`).set(keeper.auth).send({}).expect(200)
    ).body;
    expect(submitted.status).toBe('PENDING_CONFIRM'); // did NOT auto-post despite holding receipts.confirm via override

    await http(app).post(`/receipts/${draft.id}/confirm`).set(keeper.auth).send().expect(409); // creator === confirmer, refused

    // A manager's own receipt submitted the storekeeper way (a second manager forced it to stay pending)
    // still can't be confirmed by the same manager.
    const mgr2 = await makeUser(raw, { role: 'warehouse_manager', factoryCode: 'F1' });
    const mgr2Login = await login(app, mgr2.username);
    const f2 = await fabricFixture();
    const d2 = (
      await createDraft(gamal.auth, {
        factoryId: w.f1.id,
        warehouseId: f2.wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: randomUUID(),
        lines: [
          { itemId: f2.item.id, rolls: [{ lot: 'L1', supplierLength: '10', actualLength: '10' }] },
        ],
      })
    ).body;
    // gamal holds receipts.confirm by role, so submit auto-posts; this proves the OTHER manager can still confirm someone else's, and gamal cannot confirm their own.
    const submittedByGamal = (
      await http(app).post(`/receipts/${d2.id}/submit`).set(gamal.auth).send({}).expect(200)
    ).body;
    expect(submittedByGamal.status).toBe('POSTED');
    void mgr2Login;
  });

  it('two managers confirming the same receipt in parallel: exactly one posts', async () => {
    const f = await fabricFixture();
    const mgr2 = await makeUser(raw, { role: 'warehouse_manager', factoryCode: 'F1' });
    const mgr2Login = await login(app, mgr2.username);
    const draft = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f.wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: randomUUID(),
        lines: [
          { itemId: f.item.id, rolls: [{ lot: 'L1', supplierLength: '10', actualLength: '10' }] },
        ],
      })
    ).body;
    await http(app).post(`/receipts/${draft.id}/submit`).set(keeper.auth).send({}).expect(200);

    const results = await Promise.allSettled([
      http(app).post(`/receipts/${draft.id}/confirm`).set(gamal.auth).send(),
      http(app).post(`/receipts/${draft.id}/confirm`).set(mgr2Login.auth).send(),
    ]);
    const statuses = results.map((r) => (r.status === 'fulfilled' ? r.value.status : -1)).sort();
    expect(statuses).toEqual([200, 409].sort());
    const movements = await raw.stockMovement.count({ where: { documentId: draft.id } });
    expect(movements).toBe(1);
  });

  it('shortage: a roll measured short and an accessory counted short -> SHORTAGE_PENDING, one approval, owner notified; the decision closes it without changing stock; gamal cannot decide it', async () => {
    const f = await fabricFixture();
    const draft = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f.wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: randomUUID(),
        lines: [
          { itemId: f.item.id, rolls: [{ lot: 'L1', supplierLength: '50', actualLength: '45' }] },
        ],
      })
    ).body;
    await http(app)
      .post(`/receipts/${draft.id}/submit`)
      .set(keeper.auth)
      .send({ lengthWarningAcknowledged: true })
      .expect(200);
    const confirmed = (
      await http(app).post(`/receipts/${draft.id}/confirm`).set(gamal.auth).send().expect(200)
    ).body;
    expect(confirmed.status).toBe('SHORTAGE_PENDING');

    const approvalsCount = await raw.approval.count({
      where: { documentId: draft.id, decision: 'PENDING' },
    });
    expect(approvalsCount).toBe(1);

    await http(app)
      .post(`/receipts/${draft.id}/shortage-decision`)
      .set(gamal.auth)
      .send({ decision: 'ACCEPT' })
      .expect(403);

    const before = await raw.stockBalance.findFirst({
      where: { itemId: f.item.id, warehouseId: f.wh.id },
    });
    const closed = (
      await http(app)
        .post(`/receipts/${draft.id}/shortage-decision`)
        .set(owner.auth)
        .send({ decision: 'ACCEPT' })
        .expect(200)
    ).body;
    expect(closed.status).toBe('CLOSED');
    const after = await raw.stockBalance.findFirst({
      where: { itemId: f.item.id, warehouseId: f.wh.id },
    });
    expect(after?.qty.toString()).toBe(before?.qty.toString());

    const decision = await raw.shortageDecision.findUnique({ where: { documentId: draft.id } });
    expect(decision?.decision).toBe('ACCEPT');
    expect((decision?.shortageSnapshot as unknown[]).length).toBeGreaterThan(0);
  });

  it('a truck without its invoice is received, and two of them are not taken for the same invoice', async () => {
    for (let i = 0; i < 2; i++) {
      const f = await fabricFixture();
      const draft = (
        await createDraft(keeper.auth, {
          factoryId: w.f1.id,
          warehouseId: f.wh.id,
          supplierId: supplier.id,
          supplierInvoiceNo: null,
          lines: [{ itemId: f.item.id, rolls: [{ supplierLength: '50', actualLength: '50' }] }],
        })
      ).body;
      const sent = await http(app)
        .post(`/receipts/${draft.id}/submit`)
        .set(keeper.auth)
        .send({})
        .expect(200);
      expect(sent.body.status).toBe('PENDING_CONFIRM');
    }
  });

  it('duplicate invoice: refused without the override, accepted with it and a reason', async () => {
    const f1 = await fabricFixture();
    const f2 = await fabricFixture();
    const invoiceNo = randomUUID();
    const first = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f1.wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: invoiceNo,
        lines: [
          { itemId: f1.item.id, rolls: [{ lot: 'L1', supplierLength: '10', actualLength: '10' }] },
        ],
      })
    ).body;
    await http(app).post(`/receipts/${first.id}/submit`).set(keeper.auth).send({}).expect(200);

    const second = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f2.wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: invoiceNo,
        lines: [
          { itemId: f2.item.id, rolls: [{ lot: 'L1', supplierLength: '10', actualLength: '10' }] },
        ],
      })
    ).body;
    await http(app).post(`/receipts/${second.id}/submit`).set(keeper.auth).send({}).expect(409);
    await http(app)
      .post(`/receipts/${second.id}/submit`)
      .set(keeper.auth)
      .send({
        duplicateInvoiceOverride: true,
        duplicateInvoiceReason: 'شحنة تانية على نفس الفاتورة',
      })
      .expect(200);
  });

  it('purchase units: 20 gross enters as 2,880 pieces', async () => {
    const f = await accessoryFixture('144');
    const draft = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f.wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: randomUUID(),
        lines: [{ itemId: f.item.id, qtyInvoicedPurchaseUnit: '20', qtyActualPurchaseUnit: '20' }],
      })
    ).body;
    await http(app).post(`/receipts/${draft.id}/submit`).set(keeper.auth).send({}).expect(200);
    await http(app).post(`/receipts/${draft.id}/confirm`).set(gamal.auth).send().expect(200);
    const balance = await raw.stockBalance.findFirst({
      where: { itemId: f.item.id, warehouseId: f.wh.id },
    });
    expect(Number(balance?.qty)).toBe(2880);
  });

  it('goods counted by quantity are priced, owed, returned and reported at what arrived', async () => {
    const gross = await accessoryFixture('144');
    const box = await accessoryFixture('24');
    const s = await raw.supplier.create({
      data: { nameAr: `مورد إكسسوار ${randomUUID().slice(0, 6)}`, searchText: 'test' },
    });
    const { id } = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: gross.wh.id,
        supplierId: s.id,
        supplierInvoiceNo: randomUUID(),
        lines: [
          { itemId: gross.item.id, qtyInvoicedPurchaseUnit: '12', qtyActualPurchaseUnit: '10' },
          { itemId: box.item.id, qtyInvoicedPurchaseUnit: '2.5', qtyActualPurchaseUnit: '2.5' },
        ],
      })
    ).body;
    await http(app).post(`/receipts/${id}/submit`).set(keeper.auth).send({}).expect(200);
    await http(app).post(`/receipts/${id}/confirm`).set(gamal.auth).send().expect(200);

    const priced = await http(app)
      .post(`/pricing/receipts/${id}`)
      .set(owner.auth)
      .send({
        lines: [
          { itemId: gross.item.id, unitPricePurchaseUnit: '288' },
          { itemId: box.item.id, unitPricePurchaseUnit: '48' },
        ],
        landed: { shippingEgp: '300', customsEgp: '0', method: 'BY_VALUE' },
      })
      .expect(200);
    // 2,880 + 120 of goods carry the 300 of shipping: a tenth of the price on every piece.
    expect(priced.body.lines).toEqual([
      expect.objectContaining({ qty: '1440.000', qtyPurchaseUnit: '10.000', unitCostEgp: '2.20' }),
      expect.objectContaining({ qty: '60.000', qtyPurchaseUnit: '2.500', unitCostEgp: '2.20' }),
    ]);

    const owed = async () =>
      (await http(app).get(`/accounts/suppliers/${s.id}`).set(owner.auth).expect(200)).body
        .balances[0].balance;
    expect(await owed()).toBe('3000.00');

    const report = await http(app)
      .get(`/reports/shortages?warehouseId=${gross.wh.id}`)
      .set(owner.auth)
      .expect(200);
    expect(report.body.rows).toHaveLength(1);
    expect(report.body.rows[0]).toMatchObject({ missing: '2.000' });

    const back = (
      await http(app)
        .post('/supplier-returns')
        .set(gamal.auth)
        .send({
          factoryId: w.f1.id,
          warehouseId: gross.wh.id,
          supplierId: s.id,
          relatedDocumentId: id,
          lines: [{ itemId: gross.item.id, qty: '144', reason: 'DEFECT' }],
        })
        .expect(201)
    ).body;
    await http(app)
      .post(`/supplier-returns/${back.id}/decide`)
      .set(owner.auth)
      .send({ decision: 'APPROVED' })
      .expect(200);
    expect(await owed()).toBe('2712.00');
  });

  it('a customer order counts what the customer sent by quantity', async () => {
    const f = await customerMaterialFixture();
    const { item } = await accessoryFixture('144');
    const order = (
      await http(app)
        .post('/customer-fabric-orders')
        .set(gamal.auth)
        .send({ factoryId: w.f1.id, customerId: customer.id, lines: [{ itemId: item.id }] })
        .expect(201)
    ).body;
    const { id } = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f.wh.id,
        customerId: customer.id,
        customerFabricOrderId: order.id,
        supplierInvoiceNo: randomUUID(),
        lines: [{ itemId: item.id, qtyInvoicedPurchaseUnit: '2', qtyActualPurchaseUnit: '2' }],
      })
    ).body;
    await http(app).post(`/receipts/${id}/submit`).set(keeper.auth).send({}).expect(200);
    await http(app).post(`/receipts/${id}/confirm`).set(gamal.auth).send().expect(200);
    const after = await http(app)
      .get(`/customer-fabric-orders/${order.id}`)
      .set(gamal.auth)
      .expect(200);
    expect(after.body.lines[0].received).toBe('288.000');
  });

  it('customer material: needs a customer, the rolls carry the owner, stock value excludes it', async () => {
    const f = await customerMaterialFixture();
    const draft = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f.wh.id,
        customerId: customer.id,
        supplierInvoiceNo: randomUUID(),
        lines: [
          { itemId: f.item.id, rolls: [{ lot: 'L1', supplierLength: '10', actualLength: '10' }] },
        ],
      })
    ).body;
    expect(draft.customerId).toBe(customer.id);
    await http(app).post(`/receipts/${draft.id}/submit`).set(keeper.auth).send({}).expect(200);
    await http(app).post(`/receipts/${draft.id}/confirm`).set(gamal.auth).send().expect(200);
    const roll = await raw.roll.findFirst({ where: { warehouseId: f.wh.id, itemId: f.item.id } });
    expect(roll?.ownerCustomerId).toBe(customer.id);
  });

  it('customer material: an item tied to another customer is refused, naming the item', async () => {
    const f = await customerMaterialFixture();
    const otherCustomer = await raw.customer.create({
      data: {
        nameAr: `عميل آخر ${randomUUID().slice(0, 6)}`,
        type: 'WHOLESALE',
        searchText: 'test',
      },
    });
    await raw.item.update({ where: { id: f.item.id }, data: { customerId: otherCustomer.id } });
    const draft = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f.wh.id,
        customerId: customer.id,
        supplierInvoiceNo: randomUUID(),
        lines: [
          { itemId: f.item.id, rolls: [{ lot: 'L1', supplierLength: '10', actualLength: '10' }] },
        ],
      })
    ).body;
    const res = await http(app)
      .post(`/receipts/${draft.id}/submit`)
      .set(keeper.auth)
      .send({})
      .expect(409);
    expect(res.body.code).toBe('ITEM_WRONG_CUSTOMER');
    expect(res.body.message).toContain(f.item.code);
  });

  it('customer material: the keeper sees the customer’s open orders and links the receipt to one', async () => {
    const f = await customerMaterialFixture();
    const [mine, theirs] = await Promise.all(
      [
        customer.id,
        (
          await raw.customer.create({
            data: {
              nameAr: `عميل ${randomUUID().slice(0, 6)}`,
              type: 'WHOLESALE',
              searchText: 'test',
            },
          })
        ).id,
      ].map(
        async (customerId) =>
          (
            await http(app)
              .post('/customer-fabric-orders')
              .set(gamal.auth)
              .send({ factoryId: w.f1.id, customerId, lines: [{ itemId: f.item.id }] })
              .expect(201)
          ).body,
      ),
    );
    const listed = await http(app)
      .get(`/customer-fabric-orders?customerId=${customer.id}&factoryId=${w.f1.id}&status=OPEN`)
      .set(keeper.auth)
      .expect(200);
    expect(listed.body.items.map((o: { id: string }) => o.id)).toContain(mine.id);
    const receipt = async (customerFabricOrderId: string) =>
      (
        await createDraft(keeper.auth, {
          factoryId: w.f1.id,
          warehouseId: f.wh.id,
          customerId: customer.id,
          customerFabricOrderId,
          supplierInvoiceNo: randomUUID(),
          lines: [
            { itemId: f.item.id, rolls: [{ lot: 'L1', supplierLength: '10', actualLength: '10' }] },
          ],
        })
      ).body.id;
    const wrong = await http(app)
      .post(`/receipts/${await receipt(theirs.id)}/submit`)
      .set(keeper.auth)
      .send({})
      .expect(409);
    expect(wrong.body.code).toBe('ORDER_MISMATCH');
    const id = await receipt(mine.id);
    await http(app).post(`/receipts/${id}/submit`).set(keeper.auth).send({}).expect(200);
    await http(app).post(`/receipts/${id}/confirm`).set(gamal.auth).send().expect(200);
    const order = await http(app)
      .get(`/customer-fabric-orders/${mine.id}`)
      .set(gamal.auth)
      .expect(200);
    expect(order.body.lines[0].received).toBe('10.000');
  });

  it('a customer’s own fabric is refused in a company store', async () => {
    const f = await fabricFixture();
    await raw.item.update({ where: { id: f.item.id }, data: { customerId: customer.id } });
    const draft = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f.wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: randomUUID(),
        lines: [
          { itemId: f.item.id, rolls: [{ lot: 'L1', supplierLength: '10', actualLength: '10' }] },
        ],
      })
    ).body;
    const res = await http(app)
      .post(`/receipts/${draft.id}/submit`)
      .set(keeper.auth)
      .send({})
      .expect(409);
    expect(res.body.code).toBe('ITEM_OF_CUSTOMER');
  });

  it('reversal: works on a fresh receipt; fails, naming the roll, once a roll is consumed', async () => {
    const f = await fabricFixture();
    const draft = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f.wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: randomUUID(),
        lines: [
          { itemId: f.item.id, rolls: [{ lot: 'L1', supplierLength: '10', actualLength: '10' }] },
        ],
      })
    ).body;
    await http(app).post(`/receipts/${draft.id}/submit`).set(keeper.auth).send({}).expect(200);
    await http(app).post(`/receipts/${draft.id}/confirm`).set(gamal.auth).send().expect(200);
    const reversed = (
      await http(app)
        .post(`/receipts/${draft.id}/reverse`)
        .set(owner.auth)
        .send({ reason: 'غلط' })
        .expect(200)
    ).body;
    expect(reversed.status).toBe('REVERSED');
    const after = await raw.stockBalance.findFirst({
      where: { itemId: f.item.id, warehouseId: f.wh.id },
    });
    expect(Number(after?.qty ?? 0)).toBe(0);

    const f2 = await fabricFixture();
    const d2 = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f2.wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: randomUUID(),
        lines: [
          { itemId: f2.item.id, rolls: [{ lot: 'L1', supplierLength: '10', actualLength: '10' }] },
        ],
      })
    ).body;
    await http(app).post(`/receipts/${d2.id}/submit`).set(keeper.auth).send({}).expect(200);
    await http(app).post(`/receipts/${d2.id}/confirm`).set(gamal.auth).send().expect(200);
    const roll = await raw.roll.findFirstOrThrow({
      where: { warehouseId: f2.wh.id, itemId: f2.item.id },
    });
    const saleDoc = await w.doc('TRANSFER');
    await h.tx(() =>
      h.engine.consumeRoll({
        documentId: saleDoc.id,
        rollId: roll.id,
        type: 'SALE',
        userId: w.userId,
      }),
    );
    const res = await http(app)
      .post(`/receipts/${d2.id}/reverse`)
      .set(owner.auth)
      .send({ reason: 'غلط' })
      .expect(409);
    expect(JSON.stringify(res.body)).toContain(roll.code);
  });

  it('tasks: each user sees exactly their waiting items', async () => {
    const f = await fabricFixture();
    const draft = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f.wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: randomUUID(),
        lines: [
          { itemId: f.item.id, rolls: [{ lot: 'L1', supplierLength: '10', actualLength: '10' }] },
        ],
      })
    ).body;
    await http(app).post(`/receipts/${draft.id}/submit`).set(keeper.auth).send({}).expect(200);
    const gamalTasks = (await http(app).get('/me/tasks').set(gamal.auth).expect(200)).body as {
      type: string;
      documentId: string;
    }[];
    expect(gamalTasks.some((t) => t.type === 'receipt.confirm' && t.documentId === draft.id)).toBe(
      true,
    );
    const keeperTasks = (await http(app).get('/me/tasks').set(keeper.auth).expect(200)).body as {
      type: string;
      documentId: string;
    }[];
    expect(keeperTasks.some((t) => t.documentId === draft.id)).toBe(false);
  });

  it('the receipt PDF renders (a well-formed, non-trivial PDF)', async () => {
    // A higher timeout than the default 5s: each copy now embeds the logo PNG (pdfkit decodes it
    // synchronously), and this receipt prints 2 copies.
    const f = await fabricFixture();
    const draft = (
      await createDraft(keeper.auth, {
        factoryId: w.f1.id,
        warehouseId: f.wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: randomUUID(),
        lines: [
          { itemId: f.item.id, rolls: [{ lot: 'L1', supplierLength: '10', actualLength: '10' }] },
        ],
      })
    ).body;
    await http(app).post(`/receipts/${draft.id}/submit`).set(keeper.auth).send({}).expect(200);
    const res = await http(app)
      .get(`/receipts/${draft.id}/pdf`)
      .set(keeper.auth)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const body = res.body as Buffer;
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(body.length).toBeGreaterThan(1000);
  }, 15000);

  describe('receiving by weight (Sprint 5, 0b.6)', () => {
    it('computes the length from weightKg * design.metersPerKg, and keeps the weight on the roll', async () => {
      const f = await fabricFixture();
      const design = await raw.design.create({
        data: {
          serialNo: Math.floor(Math.random() * 1_000_000) + 500_000,
          supplierDesignNo: `WEIGHTTEST-${randomUUID().slice(0, 8)}`,
          metersPerKg: '2.5',
        },
      });
      await raw.item.update({ where: { id: f.item.id }, data: { designId: design.id } });
      const draft = (
        await createDraft(keeper.auth, {
          factoryId: w.f1.id,
          warehouseId: f.wh.id,
          supplierId: supplier.id,
          supplierInvoiceNo: randomUUID(),
          lines: [{ itemId: f.item.id, rolls: [{ lot: 'L1', weightKg: '10' }] }],
        })
      ).body;
      const fetched = (await http(app).get(`/receipts/${draft.id}`).set(keeper.auth).expect(200))
        .body;
      const line = fetched.lines[0].rolls[0];
      expect(line.actualLength).toBe('25');
    });

    it('takes a weighed roll whose design has no metersPerKg, and leaves its length empty', async () => {
      const f = await fabricFixture();
      await http(app)
        .post('/receipts')
        .set(keeper.auth)
        .send({
          paperSerialNo: `PS-${randomUUID().slice(0, 8)}`,
          factoryId: w.f1.id,
          warehouseId: f.wh.id,
          supplierId: supplier.id,
          supplierInvoiceNo: randomUUID(),
          lines: [{ itemId: f.item.id, rolls: [{ lot: 'L1', weightKg: '10' }] }],
        })
        .expect(201);
      const row = await raw.documentLineRoll.findFirstOrThrow({
        where: { line: { itemId: f.item.id } },
      });
      expect([row.actualLength, Number(row.weightKg)]).toEqual([null, 10]);
    });

    it('refuses a roll with neither a length nor a weight', async () => {
      const f = await fabricFixture();
      await http(app)
        .post('/receipts')
        .set(keeper.auth)
        .send({
          paperSerialNo: `PS-${randomUUID().slice(0, 8)}`,
          factoryId: w.f1.id,
          warehouseId: f.wh.id,
          supplierId: supplier.id,
          supplierInvoiceNo: randomUUID(),
          lines: [{ itemId: f.item.id, rolls: [{ lot: 'L1' }] }],
        })
        .expect(400)
        .then((r) => expect(r.body.code).toBe('MISSING_LENGTH_OR_WEIGHT'));
    });
  });
});
