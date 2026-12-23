import { INestApplication } from '@nestjs/common';
import Decimal from 'decimal.js';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login, makeUser } from './helpers';
import { binary, harness, stockWorld, type Harness } from './stock-helpers';

/** End to end through Sprint 6's fabric flow: customer fabric orders, fabric issues (all four
 *  kinds), leftovers back from cutting, transfers through transit, and supplier returns. Uses
 *  `owner` (superadmin) to create documents and a second owner-role user to decide approvals
 *  (a creator cannot approve their own document — see ApprovalService.decide). */
describe('fabric flow (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  let owner: Awaited<ReturnType<typeof login>>;
  let approver: Awaited<ReturnType<typeof login>>;
  let world: Awaited<ReturnType<typeof stockWorld>>;

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    owner = await login(app, 'owner');
    const approverUser = await makeUser(h.prisma, { role: 'owner' });
    await app.get(PermissionService).invalidateAll();
    approver = await login(app, approverUser.username, approverUser.password);
    world = await stockWorld(h.prisma);
  });

  afterAll(async () => {
    await app.close();
  });

  const touchedWarehouseIds = new Set<string>();
  async function fabricWarehouse(tag = '') {
    const wh = await world.warehouse('FABRIC', new Date('2020-01-01'), tag);
    touchedWarehouseIds.add(wh.id);
    return wh;
  }
  async function customerMaterialWarehouse(tag = '') {
    const wh = await world.warehouse('CUSTOMER_MATERIAL', new Date('2020-01-01'), tag);
    touchedWarehouseIds.add(wh.id);
    return wh;
  }
  async function receiveRoll(
    itemId: string,
    warehouseId: string,
    actualLength: string,
    ownerCustomerId?: string,
  ) {
    const doc = await world.doc('RECEIPT');
    return h.tx(() =>
      h.engine.receiveRolls({
        documentId: doc.id,
        warehouseId,
        itemId,
        ownerCustomerId,
        rolls: [{ actualLength: new Decimal(actualLength) }],
        userId: world.userId,
      }),
    );
  }
  /** Decides a pending approval on a document that's currently PENDING_APPROVAL, as the approver. */
  async function decide(path: string, id: string, decision: 'APPROVED' | 'REJECTED' = 'APPROVED') {
    return http(app)
      .post(`/${path}/${id}/decide`)
      .set(approver.auth)
      .send({ decision })
      .expect(200);
  }

  describe('customer fabric orders', () => {
    it('numbers the order from the factory series counter, and tracks received/issued/remaining', async () => {
      const customer = await world.customer();
      const item = await world.item('fabric');
      const res = await http(app)
        .post('/customer-fabric-orders')
        .set(owner.auth)
        .send({
          factoryId: world.f1.id,
          customerId: customer.id,
          model: 'موديل اختبار',
          lines: [{ itemId: item.id }],
        })
        .expect(201);
      const orderId = res.body.id as string;
      expect(res.body.number).toBeGreaterThan(0);

      const wh = await customerMaterialWarehouse('ORD');
      await receiveRoll(item.id, wh.id, '100', customer.id);

      const detail = await http(app)
        .get(`/customer-fabric-orders/${orderId}`)
        .set(owner.auth)
        .expect(200);
      const line = detail.body.lines.find((l: { itemId: string }) => l.itemId === item.id);
      expect(line.remainingRolls.length).toBe(1);
    });
  });

  describe('fabric issue', () => {
    it('TO_CUTTING moves stock off the fabric store and fills workOrderNo with the series number', async () => {
      const item = await world.item('fabric');
      const wh = await fabricWarehouse('CUT');
      const roll = await receiveRoll(item.id, wh.id, '50');
      const series = await http(app)
        .post('/series')
        .set(owner.auth)
        .send({ factoryId: world.f1.id })
        .expect(201);

      const issue = await http(app)
        .post('/fabric-issues')
        .set(owner.auth)
        .send({
          factoryId: world.f1.id,
          warehouseId: wh.id,
          kind: 'TO_CUTTING',
          seriesId: series.body.id,
          lines: [{ itemId: item.id, rollId: roll[0].id }],
        })
        .expect(201);
      expect(issue.body.status).toBe('PENDING_APPROVAL');
      expect(issue.body.workOrderNo).toBe(series.body.displayNo);

      const posted = await decide('fabric-issues', issue.body.id);
      expect(posted.body.status).toBe('POSTED');

      const balance = await h.prisma.stockBalance.findFirst({
        where: { itemId: item.id, warehouseId: wh.id },
      });
      expect(Number(balance?.qty ?? 0)).toBe(0);

      const pdf = await http(app)
        .get(`/fabric-issues/${issue.body.id}/pdf`)
        .set(owner.auth)
        .buffer(true)
        .parse(binary as never)
        .expect(200);
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    }, 20000);

    it("refuses to issue a customer roll to cutting for a different customer's series", async () => {
      const item = await world.item('fabric');
      const wh = await customerMaterialWarehouse('OWN');
      const customerA = await world.customer();
      const customerB = await world.customer();
      const roll = await receiveRoll(item.id, wh.id, '30', customerA.id);
      const series = await http(app)
        .post('/series')
        .set(owner.auth)
        .send({ factoryId: world.f1.id, customerId: customerB.id })
        .expect(201);

      await http(app)
        .post('/fabric-issues')
        .set(owner.auth)
        .send({
          factoryId: world.f1.id,
          warehouseId: wh.id,
          kind: 'TO_CUTTING',
          seriesId: series.body.id,
          lines: [{ itemId: item.id, rollId: roll[0].id }],
        })
        .expect(400);
    });

    it('BACK_TO_CUSTOMER refuses company fabric', async () => {
      const item = await world.item('fabric');
      const wh = await fabricWarehouse('B2C');
      const customer = await world.customer();
      const roll = await receiveRoll(item.id, wh.id, '20');
      await http(app)
        .post('/fabric-issues')
        .set(owner.auth)
        .send({
          factoryId: world.f1.id,
          warehouseId: wh.id,
          kind: 'BACK_TO_CUSTOMER',
          customerId: customer.id,
          lines: [{ itemId: item.id, rollId: roll[0].id }],
        })
        .expect(400);
    });

    it('reverses a posted fabric issue through the stock engine', async () => {
      const item = await world.item('fabric');
      const wh = await customerMaterialWarehouse('REV');
      const customer = await world.customer();
      const roll = await receiveRoll(item.id, wh.id, '40', customer.id);
      const issue = await http(app)
        .post('/fabric-issues')
        .set(owner.auth)
        .send({
          factoryId: world.f1.id,
          warehouseId: wh.id,
          kind: 'BACK_TO_CUSTOMER',
          customerId: customer.id,
          lines: [{ itemId: item.id, rollId: roll[0].id }],
        })
        .expect(201);
      const posted = await decide('fabric-issues', issue.body.id);
      expect(posted.body.status).toBe('POSTED');

      await http(app)
        .post(`/fabric-issues/${issue.body.id}/reverse`)
        .set(owner.auth)
        .send({ reason: 'اختبار' })
        .expect(200);
      const balance = await h.prisma.stockBalance.findFirst({
        where: { itemId: item.id, warehouseId: wh.id, ownerCustomerId: customer.id },
      });
      expect(Number(balance?.qty ?? 0)).toBe(40);
    });
  });

  describe('cutting returns and series closing', () => {
    it('a series cannot close with fabric still on the cutting floor, and closes once it is returned', async () => {
      const item = await world.item('fabric');
      const wh = await fabricWarehouse('CLS');
      const roll = await receiveRoll(item.id, wh.id, '60');
      const series = await http(app)
        .post('/series')
        .set(owner.auth)
        .send({ factoryId: world.f1.id })
        .expect(201);
      const issue = await http(app)
        .post('/fabric-issues')
        .set(owner.auth)
        .send({
          factoryId: world.f1.id,
          warehouseId: wh.id,
          kind: 'TO_CUTTING',
          seriesId: series.body.id,
          lines: [{ itemId: item.id, rollId: roll[0].id }],
        })
        .expect(201);
      await decide('fabric-issues', issue.body.id);

      await http(app).post(`/series/${series.body.id}/close`).set(owner.auth).expect(400);

      await http(app)
        .post('/cutting-returns')
        .set(owner.auth)
        .send({
          factoryId: world.f1.id,
          warehouseId: wh.id,
          seriesId: series.body.id,
          lines: [{ itemId: item.id, rolls: [{ actualLength: '60' }] }],
        })
        .expect(201);

      await http(app).post(`/series/${series.body.id}/close`).set(owner.auth).expect(200);
    });
  });

  describe('leftovers from cutting', () => {
    it('come back at the cost of the fabric that was cut', async () => {
      const wh = await fabricWarehouse('CBC');
      const cutAndReturn = async (rolls: { length: string; cost: string }[]) => {
        const item = await world.item('fabric');
        const series = await http(app)
          .post('/series')
          .set(owner.auth)
          .send({ factoryId: world.f1.id })
          .expect(201);
        for (const r of rolls) {
          const [roll] = await receiveRoll(item.id, wh.id, r.length);
          await h.prisma.roll.update({ where: { id: roll.id }, data: { unitCostEgp: r.cost } });
          const issue = await http(app)
            .post('/fabric-issues')
            .set(owner.auth)
            .send({
              factoryId: world.f1.id,
              warehouseId: wh.id,
              kind: 'TO_CUTTING',
              seriesId: series.body.id,
              lines: [{ itemId: item.id, rollId: roll.id }],
            })
            .expect(201);
          await decide('fabric-issues', issue.body.id);
        }
        const back = await http(app)
          .post('/cutting-returns')
          .set(owner.auth)
          .send({
            factoryId: world.f1.id,
            warehouseId: wh.id,
            seriesId: series.body.id,
            lines: [{ itemId: item.id, rolls: [{ actualLength: '5' }] }],
          })
          .expect(201);
        const made = await h.prisma.stockMovement.findFirstOrThrow({
          where: { documentId: back.body.id },
          include: { roll: true },
        });
        return made.roll!;
      };
      const one = await cutAndReturn([{ length: '60', cost: '120' }]);
      expect(Number(one.unitCostEgp)).toBe(120);
      expect(one.originRollId).not.toBeNull();
      const two = await cutAndReturn([
        { length: '10', cost: '100' },
        { length: '30', cost: '140' },
      ]);
      expect(Number(two.unitCostEgp)).toBe(130);
      expect(two.originRollId).toBeNull();
    });
  });

  it('no paper asks for more than the roll has', async () => {
    const item = await world.item('fabric');
    const [wh, other] = [await fabricWarehouse('MORE'), await fabricWarehouse('MORE2')];
    const [roll] = await receiveRoll(item.id, wh.id, '70');
    const [customer, supplier] = await Promise.all([
      h.prisma.customer.findFirstOrThrow({ where: { isSystemUnknownOwner: false } }),
      h.prisma.supplier.findFirstOrThrow(),
    ]);
    const send = (path: string, warehouseId: string, body: object, ...lengths: string[]) =>
      http(app)
        .post(path)
        .set(owner.auth)
        .send({
          factoryId: world.f1.id,
          warehouseId,
          ...body,
          lines: lengths.map((length) => ({
            itemId: item.id,
            rollId: roll.id,
            length,
            ...(path === '/supplier-returns' ? { reason: 'DEFECT' } : {}),
          })),
        });
    const sold = { kind: 'SOLD', customerId: customer.id };
    const code = async (r: ReturnType<typeof send>) => (await r.expect(409)).body.code;
    expect(await code(send('/fabric-issues', wh.id, sold, '71'))).toBe('INSUFFICIENT_STOCK');
    expect(await code(send('/fabric-issues', wh.id, sold, '40', '40'))).toBe('INSUFFICIENT_STOCK');
    expect(await code(send('/fabric-issues', other.id, sold, '5'))).toBe('ROLL_NOT_AVAILABLE');
    const back = { supplierId: supplier.id };
    expect(await code(send('/supplier-returns', wh.id, back, '71'))).toBe('INSUFFICIENT_STOCK');
  });

  it('two approvals at the same moment move the stock once', async () => {
    const item = await world.item('fabric');
    const wh = await fabricWarehouse('TWICE');
    const customer = await h.prisma.customer.findFirstOrThrow({
      where: { isSystemUnknownOwner: false },
    });
    const [roll] = await receiveRoll(item.id, wh.id, '70');
    const issue = await http(app)
      .post('/fabric-issues')
      .set(owner.auth)
      .send({
        factoryId: world.f1.id,
        warehouseId: wh.id,
        kind: 'SOLD',
        customerId: customer.id,
        lines: [{ itemId: item.id, rollId: roll.id, length: '10' }],
      })
      .expect(201);
    const both = await Promise.all(
      [1, 2].map(() =>
        http(app)
          .post(`/fabric-issues/${issue.body.id}/decide`)
          .set(approver.auth)
          .send({ decision: 'APPROVED' }),
      ),
    );
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const left = await h.prisma.roll.findUniqueOrThrow({ where: { id: roll.id } });
    expect(Number(left.remainingLength)).toBe(60);
  });

  describe('supplier returns', () => {
    it('creates a supplier return and posts it once the owner approves', async () => {
      const item = await world.item('fabric');
      const wh = await fabricWarehouse('SR');
      const supplier = await h.prisma.supplier.create({
        data: { nameAr: 'مورد اختبار', searchText: 'sr-test' },
      });
      const roll = await receiveRoll(item.id, wh.id, '25');
      const ret = await http(app)
        .post('/supplier-returns')
        .set(owner.auth)
        .send({
          factoryId: world.f1.id,
          warehouseId: wh.id,
          supplierId: supplier.id,
          lines: [{ itemId: item.id, rollId: roll[0].id, reason: 'DEFECT' }],
        })
        .expect(201);
      expect(ret.body.status).toBe('PENDING_APPROVAL');
      const posted = await decide('supplier-returns', ret.body.id);
      expect(posted.body.status).toBe('POSTED');
      const balance = await h.prisma.stockBalance.findFirst({
        where: { itemId: item.id, warehouseId: wh.id },
      });
      expect(Number(balance?.qty ?? 0)).toBe(0);

      const pdf = await http(app)
        .get(`/supplier-returns/${ret.body.id}/pdf`)
        .set(owner.auth)
        .buffer(true)
        .parse(binary as never)
        .expect(200);
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    }, 20000);
  });

  describe('transfers', () => {
    it('sends through transit, receives with a missing roll, and lets the owner resolve it', async () => {
      const item = await world.item('fabric');
      const from = await fabricWarehouse('TFROM');
      const to = await fabricWarehouse('TTO');
      const sent = await receiveRoll(item.id, from.id, '15');
      const create = await http(app)
        .post('/transfers')
        .set(owner.auth)
        .send({
          factoryId: world.f1.id,
          warehouseId: from.id,
          toWarehouseId: to.id,
          lines: [{ itemId: item.id, rollId: sent[0].id }],
        })
        .expect(201);
      const id = create.body.id as string;
      expect(create.body.status).toBe('PENDING_APPROVAL');

      await decide('transfers', id);
      await http(app).post(`/transfers/${id}/send`).set(owner.auth).expect(200);

      const pdf = await http(app)
        .get(`/transfers/${id}/pdf`)
        .set(owner.auth)
        .buffer(true)
        .parse(binary as never)
        .expect(200);
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

      const received = await http(app)
        .post(`/transfers/${id}/receive`)
        .set(owner.auth)
        .send({ rolls: [] })
        .expect(200);
      expect(received.body.status).toBe('RECEIVED_WITH_DIFF');

      const roll = await h.prisma.roll.findUniqueOrThrow({ where: { id: sent[0].id } });
      expect(roll.status).toBe('IN_TRANSIT');

      await http(app)
        .post(`/transfers/${id}/resolve`)
        .set(approver.auth)
        .send({ decision: 'LOST', reason: 'اختبار فقدان' })
        .expect(200);
    });
  });

  it('the stock integrity check stays clean after this whole flow', async () => {
    await app.get(PermissionService).invalidateAll();
    const result = await h.integrity.check();
    const own = result.differences.filter((d) => touchedWarehouseIds.has(d.warehouseId ?? ''));
    expect(own).toEqual([]);
  });
});
