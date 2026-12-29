import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { WarehouseKind } from '@prisma/client';
import Decimal from 'decimal.js';
import { grantNewKeys } from '../prisma/bootstrap/roles';
import { DocumentPdfService } from '../src/modules/documents/document-pdf.service';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login, makeUser, type LoggedIn } from './helpers';
import { harness, stockWorld, type Harness } from './stock-helpers';

/**
 * The daily work of each role, as the role does it: who can read what the screens need, who is kept
 * out, and a transfer that arrives short. Warraq is F1 (gamal, keeper1), Shubra is F2 (sameh, keeper2).
 */
describe('daily work by role (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  let world: Awaited<ReturnType<typeof stockWorld>>;
  let f2: { id: string };
  const as = {} as Record<
    | 'owner'
    | 'approver'
    | 'mohamed'
    | 'gamal'
    | 'sameh'
    | 'keeper1'
    | 'keeper2'
    | 'acct'
    | 'mgamal',
    LoggedIn
  >;

  const get = (who: keyof typeof as, path: string) => http(app).get(path).set(as[who].auth);
  const post = (who: keyof typeof as, path: string, body: object = {}) =>
    http(app).post(path).set(as[who].auth).send(body);

  const warehouse = (kind: WarehouseKind, factoryId: string) => {
    const tag = randomUUID().slice(0, 6);
    return h.prisma.warehouse.create({
      data: {
        factoryId,
        code: `DW${tag}`,
        nameAr: `مخزن ${tag}`,
        nameEn: `Store ${tag}`,
        kind,
        searchText: tag,
        liveFrom: new Date('2020-01-01'),
      },
    });
  };
  /** A style-color with one size, ten pieces of it in stock, and an open order for five. */
  async function orderReady() {
    const parent = await world.item('finished');
    const size = await h.prisma.item.create({
      data: {
        code: `${parent.code}-50`,
        baseId: parent.baseId,
        parentItemId: parent.id,
        size: '50',
        variantNameAr: 'أسود 50',
        variantNameEn: 'Black 50',
        searchText: 'x',
      },
    });
    const wh = await warehouse('FINISHED', world.f1.id);
    const doc = await world.doc();
    await h.tx(() =>
      h.engine.receiveQty({
        documentId: doc.id,
        userId: world.userId,
        warehouseId: wh.id,
        itemId: size.id,
        qty: 10,
        unitCostEgp: 90,
      }),
    );
    const customer = await world.customer();
    const order = await post('mgamal', '/orders', {
      customerId: customer.id,
      lines: [{ itemId: parent.id, unit: 'PIECES', qtyPiecesBySize: { '50': 5 } }],
    }).expect(201);
    return { parent, size, wh, orderId: order.body.id as string, line: order.body.lines[0].id };
  }
  type Ready = Awaited<ReturnType<typeof orderReady>>;
  const issue = (who: keyof typeof as, o: Ready) =>
    post(who, '/finished/issues', {
      factoryId: world.f1.id,
      warehouseId: o.wh.id,
      salesOrderId: o.orderId,
      lines: [{ salesOrderLineId: o.line, itemId: o.parent.id, sizes: { '50': 5 } }],
    });

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    world = await stockWorld(h.prisma);
    f2 = await h.prisma.factory.findUniqueOrThrow({ where: { code: 'F2' } });
    const approver = await makeUser(h.prisma, { role: 'owner' });
    await app.get(PermissionService).invalidateAll();
    for (const u of [
      'owner',
      'mohamed',
      'gamal',
      'sameh',
      'keeper1',
      'keeper2',
      'acct',
      'mgamal',
    ] as const)
      as[u] = await login(app, u);
    as.approver = await login(app, approver.username);
  }, 30_000);
  afterAll(() => app.close());

  describe('role permissions', () => {
    it('mgamal reads finished issues and makes the invoice, but moves no stock', async () => {
      const o = await orderReady();
      await issue('mgamal', o).expect(403);
      const doc = await issue('keeper1', o).expect(201);

      const list = await get('mgamal', '/finished/issues').expect(200);
      expect(list.body.items.map((d: { id: string }) => d.id)).toContain(doc.body.id);
      await get('mgamal', `/finished/issues/${doc.body.id}`).expect(200);
      await post('mgamal', `/finished/issues/${doc.body.id}/reverse`, { reason: 'x' }).expect(403);
      await post('mgamal', '/invoices', {
        issueDocumentId: doc.body.id,
        lines: [{ itemId: o.parent.id, unitPrice: '700.00' }],
      }).expect(201);
    });

    it('an order waits for the storekeeper whose store has it, until it is issued', async () => {
      const o = await orderReady();
      const waiting = async (who: keyof typeof as) =>
        (
          (await get(who, '/me/tasks').expect(200)).body as {
            type: string;
            documentId: string;
            factoryId: string;
          }[]
        ).filter((t) => t.documentId === o.orderId);
      expect(await waiting('keeper1')).toMatchObject([
        { type: 'order.issue', factoryId: world.f1.id },
      ]);
      expect(await waiting('keeper2')).toEqual([]);
      expect(await waiting('owner')).toEqual([]);
      expect(await waiting('mgamal')).toEqual([]);

      await h.prisma.warehouse.update({ where: { id: o.wh.id }, data: { isDamaged: true } });
      expect(await waiting('keeper1')).toEqual([]);
      await h.prisma.warehouse.update({ where: { id: o.wh.id }, data: { isDamaged: false } });

      await issue('keeper1', o).expect(201);
      expect(await waiting('keeper1')).toEqual([]);
    });

    it('an order issued twice at the same moment leaves once', async () => {
      const o = await orderReady();
      const both = await Promise.all([1, 2].map(() => issue('keeper1', o)));
      expect(both.filter((r) => r.status === 201)).toHaveLength(1);
    });

    it('mgamal reads sold fabric issues only', async () => {
      const make = (kind: 'SOLD' | 'TO_CUTTING') =>
        h.prisma.document.create({
          data: {
            type: 'FABRIC_ISSUE',
            fabricIssueKind: kind,
            factoryId: world.f1.id,
            year: 2000 + Math.floor(Math.random() * 90000),
            number: Math.floor(Math.random() * 1e6),
            status: 'POSTED',
            createdById: world.userId,
          },
        });
      const [sold, cut] = [await make('SOLD'), await make('TO_CUTTING')];
      const ids = (body: { items: { id: string }[] }) => body.items.map((d) => d.id);
      const list = await get('mgamal', '/fabric-issues').expect(200);
      expect(ids(list.body)).toContain(sold.id);
      expect(ids(list.body)).not.toContain(cut.id);
      const asked = await get('mgamal', '/fabric-issues?kind=TO_CUTTING').expect(200);
      expect(asked.body.items).toEqual([]);
      await get('mgamal', `/fabric-issues/${sold.id}`).expect(200);
      await get('mgamal', `/fabric-issues/${cut.id}`).expect(403);
    });

    it('a storekeeper does the store work of their own factory, and approves nothing', async () => {
      const keys = (await get('keeper1', '/me/permissions').expect(200)).body as {
        key: string;
        scopes: { type: string; factoryId?: string }[];
      }[];
      for (const k of [
        'finished.receive',
        'finished.issue',
        'fabric.issue',
        'fabric.return_from_cutting',
        'transfers.create',
        'transfers.send',
        'transfers.receive',
        'supplier_returns.create',
        'series.view',
      ])
        expect(keys.find((p) => p.key === k)?.scopes).toEqual([
          { type: 'FACTORY', factoryId: world.f1.id },
        ]);
      expect(keys.filter((p) => /approve|decide|cancel|reverse|prices/.test(p.key))).toEqual([]);

      await get('keeper1', '/series').expect(200);
      await post('keeper1', '/series', { factoryId: world.f1.id }).expect(403);
      await issue('keeper2', await orderReady()).expect(403);
    });

    it('only the owner reverses a finished issue; whoever issues does not', async () => {
      const o = await orderReady();
      const doc = await issue('keeper1', o).expect(201);
      const path = `/finished/issues/${doc.body.id}/reverse`;
      for (const who of [
        'gamal',
        'sameh',
        'keeper1',
        'keeper2',
        'mgamal',
        'acct',
        'mohamed',
      ] as const)
        await post(who, path, { reason: 'x' }).expect(403);
      await post('owner', path, { reason: 'اختبار' }).expect(201);
      const order = (await get('gamal', `/orders/${o.orderId}`).expect(200)).body;
      expect(order.status).toBe('OPEN');
      expect(order.issues[0]).toMatchObject({
        status: 'REVERSED',
        docNo: expect.stringMatching(/^F1-D-/),
      });
    });

    it('acct reads invoices, delivery notes and the price list, and changes none of them', async () => {
      const o = await orderReady();
      const doc = await issue('gamal', o).expect(201);
      const lines = [{ itemId: o.parent.id, unitPrice: '700.00' }];
      const inv = await post('mgamal', '/invoices', { issueDocumentId: doc.body.id, lines }).expect(
        201,
      );

      const seen = await get('acct', `/invoices/${inv.body.id}`).expect(200);
      expect(seen.body.totalEgp).toBe('3500.00');
      await get('acct', '/invoices').expect(200);
      await get('acct', '/admin/prices').expect(200);
      await get('acct', `/invoices/${inv.body.id}/delivery-note/pdf`).expect(200);

      await post('acct', '/invoices', { issueDocumentId: doc.body.id, lines }).expect(403);
      await post('acct', `/invoices/${inv.body.id}/cancel`, { reason: 'x' }).expect(403);
      await post('acct', `/invoices/${inv.body.id}/delivery-note/sign`).expect(403);
      await post('acct', '/admin/prices', {
        itemId: o.parent.id,
        customerType: 'RETAIL',
        unitPrice: '1.00',
      }).expect(403);
    }, 20_000);

    it('a database that already has the roles gets the new keys once, and keeps what an admin removed', async () => {
      const role = await h.prisma.role.findUniqueOrThrow({ where: { code: 'invoicing' } });
      const key = { roleId: role.id, permissionKey: 'finished.view' };
      const holds = () => h.prisma.rolePermission.count({ where: key });
      const setting = { key: 'seed.roleKeysApplied' };
      const before = await h.prisma.setting.findUniqueOrThrow({ where: setting });

      await h.prisma.rolePermission.deleteMany({ where: key });
      await h.prisma.setting.update({ where: setting, data: { value: [] } });
      expect(await grantNewKeys(h.prisma)).toEqual(['invoicing:finished.view']);
      expect(await holds()).toBe(1);

      await h.prisma.rolePermission.deleteMany({ where: key });
      expect(await grantNewKeys(h.prisma)).toEqual([]);
      expect(await holds()).toBe(0);

      await h.prisma.rolePermission.create({ data: key });
      await h.prisma.setting.update({ where: setting, data: { value: before.value as never } });
      await app.get(PermissionService).invalidateAll();
    });
  });

  describe('issuing an order', () => {
    it('gamal opens the order and issues it; its invoices and other factories’ issues stay out', async () => {
      const o = await orderReady();
      await get('gamal', '/orders').expect(200);
      await get('gamal', `/orders/${o.orderId}`).expect(200);
      const doc = await issue('gamal', o).expect(201);
      await post('mgamal', '/invoices', {
        issueDocumentId: doc.body.id,
        lines: [{ itemId: o.parent.id, unitPrice: '700.00' }],
      }).expect(201);

      const gamal = (await get('gamal', `/orders/${o.orderId}`).expect(200)).body;
      expect(gamal.issues.map((d: { id: string }) => d.id)).toEqual([doc.body.id]);
      expect(gamal.invoices).toEqual([]);
      const sameh = (await get('sameh', `/orders/${o.orderId}`).expect(200)).body;
      expect(sameh.issues).toEqual([]);
      expect((await get('mgamal', `/orders/${o.orderId}`)).body.invoices).toHaveLength(1);

      await post('gamal', '/orders', { customerId: gamal.customerId, lines: [] }).expect(403);
      await get('acct', '/orders').expect(403);
    });
  });

  describe('a transfer that arrives short', () => {
    /** keeper1 writes it, the owner approves it, gamal sends it to Shubra. */
    async function sent(content: 'roll' | 'quantity', amount: number) {
      const kind = content === 'roll' ? 'FABRIC' : 'ACCESSORY';
      const [from, to] = [await warehouse(kind, world.f1.id), await warehouse(kind, f2.id)];
      const item = await world.item(content === 'roll' ? 'fabric' : 'accessory');
      const doc = await world.doc();
      const base = {
        documentId: doc.id,
        warehouseId: from.id,
        itemId: item.id,
        userId: world.userId,
      };
      let rollId: string | undefined;
      if (content === 'roll')
        [{ id: rollId }] = await h.tx(() =>
          h.engine.receiveRolls({
            ...base,
            rolls: [{ actualLength: new Decimal(amount), unitCostEgp: 12.5 }],
          }),
        );
      else await h.tx(() => h.engine.receiveQty({ ...base, qty: amount, unitCostEgp: 4 }));
      const created = await post('keeper1', '/transfers', {
        factoryId: world.f1.id,
        warehouseId: from.id,
        toWarehouseId: to.id,
        lines: [{ itemId: item.id, ...(rollId ? { rollId } : { qty: String(amount) }) }],
      }).expect(201);
      const id = created.body.id as string;
      await post('approver', `/transfers/${id}/decide`, { decision: 'APPROVED' }).expect(200);
      const waiting = async (who: keyof typeof as) =>
        ((await get(who, '/me/tasks').expect(200)).body as { type: string; documentId: string }[])
          .filter((x) => x.documentId === id)
          .map((x) => x.type);
      expect(await waiting('keeper1')).toEqual(['transfer.send']);
      expect(await waiting('keeper2')).toEqual([]);
      await post('gamal', `/transfers/${id}/send`).expect(200);
      return { id, from, to, item, rollId: rollId! };
    }
    type Sent = Awaited<ReturnType<typeof sent>>;
    const arrive = (t: Sent, receivedLength: string) =>
      post('keeper2', `/transfers/${t.id}/receive`, {
        rolls: [{ rollId: t.rollId, receivedLength }],
      });
    const decide = (t: Sent, decision: string) =>
      post('owner', `/transfers/${t.id}/resolve`, { decision, reason: 'قرار اختبار' });
    const tasks = async (t: Sent, who: keyof typeof as = 'owner') =>
      ((await get(who, '/me/tasks').expect(200)).body as { type: string; documentId: string }[])
        .filter((x) => x.documentId === t.id)
        .map((x) => x.type);
    const balance = async (t: Sent, warehouseId: string) =>
      Number(
        (await h.prisma.stockBalance.findFirst({ where: { itemId: t.item.id, warehouseId } }))
          ?.qty ?? 0,
      );
    const written = async (t: Sent) =>
      (
        await h.prisma.stockMovement.findMany({
          where: { documentId: t.id, movementType: 'COUNT_ADJUSTMENT' },
        })
      ).map((m) => [Number(m.qty), Number(m.unitCostEgp)]);
    const clean = async (t: Sent) =>
      expect((await h.integrity.check()).differences.filter((d) => d.itemId === t.item.id)).toEqual(
        [],
      );

    it('a storekeeper sends from their own warehouse, and only once it is approved', async () => {
      const [from, to] = [await warehouse('FABRIC', world.f1.id), await warehouse('FABRIC', f2.id)];
      const item = await world.item('fabric');
      const rcv = await world.doc();
      const [roll] = await h.tx(() =>
        h.engine.receiveRolls({
          documentId: rcv.id,
          warehouseId: from.id,
          itemId: item.id,
          userId: world.userId,
          rolls: [{ actualLength: new Decimal(20) }],
        }),
      );
      const id = (
        await post('keeper1', '/transfers', {
          factoryId: world.f1.id,
          warehouseId: from.id,
          toWarehouseId: to.id,
          lines: [{ itemId: item.id, rollId: roll.id }],
        }).expect(201)
      ).body.id as string;
      const send = (who: keyof typeof as) => post(who, `/transfers/${id}/send`);

      expect((await send('keeper1').expect(400)).body.code).toBe('NOT_READY_TO_SEND');
      await post('keeper1', `/transfers/${id}/decide`, { decision: 'APPROVED' }).expect(400);
      await post('keeper2', `/transfers/${id}/decide`, { decision: 'APPROVED' }).expect(403);
      // Written while no approval rule was active: nobody approved it, so a storekeeper cannot send it.
      await h.prisma.document.update({ where: { id }, data: { status: 'DRAFT' } });
      await send('keeper1').expect(403);
      await h.prisma.document.update({ where: { id }, data: { status: 'PENDING_APPROVAL' } });

      await post('approver', `/transfers/${id}/decide`, { decision: 'APPROVED' }).expect(200);
      await send('keeper2').expect(403);
      expect((await send('keeper1').expect(200)).body.status).toBe('SENT');
    });

    it('a storekeeper of one warehouse sends from that warehouse, not from its neighbour', async () => {
      const [mine, other, to] = [
        await warehouse('ACCESSORY', world.f1.id),
        await warehouse('ACCESSORY', world.f1.id),
        await warehouse('ACCESSORY', f2.id),
      ];
      const u = await makeUser(h.prisma);
      const role = await h.prisma.role.findUniqueOrThrow({ where: { code: 'storekeeper' } });
      await h.prisma.userRole.create({
        data: {
          userId: u.id,
          roleId: role.id,
          scopeType: 'WAREHOUSE',
          factoryId: world.f1.id,
          warehouseId: mine.id,
        },
      });
      const me = await login(app, u.username);
      const item = await world.item('accessory');
      const approvedFrom = async (warehouseId: string) => {
        const doc = await world.doc();
        await h.tx(() =>
          h.engine.receiveQty({
            documentId: doc.id,
            warehouseId,
            itemId: item.id,
            qty: 5,
            userId: world.userId,
          }),
        );
        const t = await post('gamal', '/transfers', {
          factoryId: world.f1.id,
          warehouseId,
          toWarehouseId: to.id,
          lines: [{ itemId: item.id, qty: '5' }],
        }).expect(201);
        await post('approver', `/transfers/${t.body.id}/decide`, { decision: 'APPROVED' }).expect(
          200,
        );
        return t.body.id as string;
      };
      const [fromMine, fromOther] = [await approvedFrom(mine.id), await approvedFrom(other.id)];
      await http(app).post(`/transfers/${fromOther}/send`).set(me.auth).expect(403);
      await http(app).post(`/transfers/${fromMine}/send`).set(me.auth).expect(200);
    });

    it('sent twice at the same moment, it leaves once', async () => {
      const [from, to] = [
        await warehouse('ACCESSORY', world.f1.id),
        await warehouse('ACCESSORY', f2.id),
      ];
      const item = await world.item('accessory');
      const opening = await world.doc();
      await h.tx(() =>
        h.engine.receiveQty({
          documentId: opening.id,
          warehouseId: from.id,
          itemId: item.id,
          userId: world.userId,
          qty: 100,
        }),
      );
      const { id } = (
        await post('keeper1', '/transfers', {
          factoryId: world.f1.id,
          warehouseId: from.id,
          toWarehouseId: to.id,
          lines: [{ itemId: item.id, qty: '10' }],
        }).expect(201)
      ).body;
      await post('approver', `/transfers/${id}/decide`, { decision: 'APPROVED' }).expect(200);
      const both = await Promise.all([1, 2].map(() => post('keeper1', `/transfers/${id}/send`)));
      expect(both.filter((r) => r.status === 200)).toHaveLength(1);
      const left = await h.prisma.stockBalance.findFirstOrThrow({
        where: { itemId: item.id, warehouseId: from.id },
      });
      expect(Number(left.qty)).toBe(90);
    });

    it('asks for no more than the store has, and an approved one can still be refused', async () => {
      const [from, to] = [
        await warehouse('ACCESSORY', world.f1.id),
        await warehouse('ACCESSORY', f2.id),
      ];
      const item = await world.item('accessory');
      const opening = await world.doc();
      await h.tx(() =>
        h.engine.receiveQty({
          documentId: opening.id,
          warehouseId: from.id,
          itemId: item.id,
          userId: world.userId,
          qty: 10,
        }),
      );
      const ask = (...qty: string[]) =>
        post('keeper1', '/transfers', {
          factoryId: world.f1.id,
          warehouseId: from.id,
          toWarehouseId: to.id,
          lines: qty.map((q) => ({ itemId: item.id, qty: q })),
        });
      expect((await ask('6', '5').expect(409)).body.code).toBe('INSUFFICIENT_STOCK');
      const { id } = (await ask('6', '4').expect(201)).body;
      const decision = (d: string) => post('approver', `/transfers/${id}/decide`, { decision: d });
      await decision('APPROVED').expect(200);
      await post('keeper1', `/transfers/${id}/decide`, { decision: 'REJECTED' }).expect(403);
      expect((await decision('REJECTED').expect(200)).body.status).toBe('REJECTED');
      await post('keeper1', `/transfers/${id}/send`).expect(400);
    });

    it('48 sent, 46 received: 2 stay in transit, the owner gets one task, and LOST writes them off', async () => {
      const t = await sent('roll', 48);
      expect(await tasks(t, 'keeper2')).toEqual(['transfer.receive']);
      expect(await tasks(t, 'keeper1')).toEqual([]);
      expect(await tasks(t)).toEqual([]);
      await get('keeper2', `/transfers/${t.id}`).expect(200);
      const list = await get('keeper2', '/transfers').expect(200);
      expect(list.body.map((d: { id: string }) => d.id)).toContain(t.id);

      const got = await arrive(t, '46').expect(200);
      expect(got.body.status).toBe('RECEIVED_WITH_DIFF');
      expect(got.body.lines[0].rolls[0]).toMatchObject({ sentLength: '48', receivedLength: '46' });
      expect(await balance(t, t.from.id)).toBe(0);
      expect(await balance(t, t.to.id)).toBe(46);
      expect(await written(t)).toEqual([]);
      expect(await tasks(t)).toEqual(['transfer.difference']);
      expect(await tasks(t, 'keeper2')).toEqual([]);
      await clean(t);

      await post('keeper2', `/transfers/${t.id}/resolve`, { decision: 'LOST' }).expect(403);
      await post('sameh', `/transfers/${t.id}/resolve`, { decision: 'LOST' }).expect(403);
      const done = await decide(t, 'LOST').expect(200);
      expect(done.body.status).toBe('RECEIVED');
      expect(done.body.lines[0]).toMatchObject({ diffDecision: 'LOST' });
      expect(done.body.lines[0].rolls[0]).toMatchObject({ sentLength: '48', receivedLength: '46' });
      expect(await written(t)).toEqual([[-2, 12.5]]);
      expect(await balance(t, t.from.id)).toBe(0);
      expect(await balance(t, t.to.id)).toBe(46);
      expect(await tasks(t)).toEqual([]);
      const audit = await h.prisma.auditLog.findFirstOrThrow({
        where: { action: 'transfers.decide_diff', entityId: t.id, result: 'SUCCESS' },
      });
      expect(audit.after).toMatchObject({
        decision: 'LOST',
        reason: 'قرار اختبار',
        lines: [{ missing: '2' }],
      });
      await clean(t);
      await decide(t, 'LOST').expect(400);
      await arrive(t, '2').expect(400);
    });

    it('found later: the rest is received onto the same roll, and a gap that remains asks again', async () => {
      const t = await sent('roll', 48);
      await arrive(t, '45').expect(200);
      const found = await decide(t, 'FOUND_LATER').expect(200);
      expect(found.body.status).toBe('RECEIVED_WITH_DIFF');
      expect(await tasks(t)).toEqual([]);

      await arrive(t, '5').expect(409);
      const more = await arrive(t, '2').expect(200);
      expect(more.body.status).toBe('RECEIVED_WITH_DIFF');
      expect(await tasks(t)).toEqual(['transfer.difference']);
      const all = await arrive(t, '1').expect(200);
      expect(all.body.status).toBe('RECEIVED');
      expect(all.body.lines[0].rolls[0]).toMatchObject({ sentLength: '48', receivedLength: '48' });
      expect(await balance(t, t.to.id)).toBe(48);
      expect(await tasks(t)).toEqual([]);
      await clean(t);
    });

    it('sent back: a missing roll returns to the source; part of a roll cannot', async () => {
      const t = await sent('roll', 30);
      await post('keeper2', `/transfers/${t.id}/receive`, { rolls: [] }).expect(200);
      expect((await decide(t, 'SENT_BACK').expect(200)).body.status).toBe('RECEIVED');
      const roll = await h.prisma.roll.findUniqueOrThrow({ where: { id: t.rollId } });
      expect(roll).toMatchObject({ status: 'AVAILABLE', warehouseId: t.from.id });
      expect(await balance(t, t.from.id)).toBe(30);
      await clean(t);

      const short = await sent('roll', 30);
      await arrive(short, '29').expect(200);
      expect((await decide(short, 'SENT_BACK').expect(400)).body.code).toBe(
        'CANNOT_SEND_BACK_PART',
      );
    });

    it('a roll that never came and a short quantity are written off the same way', async () => {
      const r = await sent('roll', 20);
      await post('keeper2', `/transfers/${r.id}/receive`, { rolls: [] }).expect(200);
      await decide(r, 'LOST').expect(200);
      expect((await h.prisma.roll.findUniqueOrThrow({ where: { id: r.rollId } })).status).toBe(
        'LOST',
      );
      expect(await written(r)).toEqual([[-20, 12.5]]);
      await clean(r);

      const q = await sent('quantity', 10);
      const got = await post('keeper2', `/transfers/${q.id}/receive`, {
        items: [{ itemId: q.item.id, qty: '7' }],
      }).expect(200);
      expect(got.body.lines[0]).toMatchObject({ qtySent: '10', qtyReceived: '7' });
      expect(await tasks(q)).toEqual(['transfer.difference']);
      await decide(q, 'LOST').expect(200);
      expect(await written(q)).toEqual([[-3, 4]]);
      expect(await balance(q, q.from.id)).toBe(0);
      expect(await balance(q, q.to.id)).toBe(7);
      await clean(q);
    });

    it('neither end sees the cost of the goods; who may see prices does', async () => {
      const t = await sent('roll', 48);
      const got = await arrive(t, '46').expect(200);
      expect(got.text).not.toMatch(/unitCostEgp/);
      for (const who of ['keeper1', 'gamal', 'sameh', 'keeper2'] as const) {
        expect((await get(who, `/transfers/${t.id}`).expect(200)).text).not.toMatch(/unitCostEgp/);
        expect((await get(who, '/transfers').expect(200)).text).not.toMatch(/unitCostEgp/);
      }
      const owner = await get('owner', `/transfers/${t.id}`).expect(200);
      expect(owner.body.lines[0].rolls[0].roll.unitCostEgp).toBe('12.5');
    });
  });

  describe('lists stay inside the user’s factory and warehouses', () => {
    it('sameh sees no Warraq series, receipts, issues or fabric orders', async () => {
      const o = await orderReady();
      await issue('gamal', o).expect(201);
      const customer = await world.customer();
      const fabric = await world.item('fabric');
      const series = await post('gamal', '/series', { factoryId: world.f1.id }).expect(201);
      await post('gamal', '/finished/receipts', {
        factoryId: world.f1.id,
        warehouseId: o.wh.id,
        seriesId: series.body.id,
        lines: [{ itemId: o.size.id, qty: '1' }],
      }).expect(201);
      await post('gamal', '/customer-fabric-orders', {
        factoryId: world.f1.id,
        customerId: customer.id,
        lines: [{ itemId: fabric.id }],
      }).expect(201);

      for (const path of [
        '/series',
        '/finished/receipts',
        '/finished/issues',
        '/customer-fabric-orders',
      ]) {
        const rows = (body: { items?: unknown[] } | unknown[]) =>
          (Array.isArray(body) ? body : body.items!) as { factoryId: string }[];
        const mine = rows((await get('gamal', path).expect(200)).body);
        expect(mine.length).toBeGreaterThan(0);
        const theirs = rows((await get('sameh', path).expect(200)).body);
        expect(theirs.filter((r) => r.factoryId === world.f1.id)).toEqual([]);
        await get('sameh', `${path}?factoryId=${world.f1.id}`).expect(403);
        expect(rows((await get('owner', path).expect(200)).body).length).toBeGreaterThanOrEqual(
          mine.length,
        );
      }
      await get('sameh', `/series/${series.body.id}`).expect(403);
    });

    it('a storekeeper of one warehouse sees that warehouse only, and the series of its factory', async () => {
      const [a, b] = [await orderReady(), await orderReady()];
      const [inA, inB] = [await issue('gamal', a).expect(201), await issue('gamal', b).expect(201)];
      const u = await makeUser(h.prisma);
      const role = await h.prisma.role.findUniqueOrThrow({ where: { code: 'storekeeper' } });
      await h.prisma.userRole.create({
        data: {
          userId: u.id,
          roleId: role.id,
          scopeType: 'WAREHOUSE',
          factoryId: world.f1.id,
          warehouseId: a.wh.id,
        },
      });
      const me = await login(app, u.username);
      const list = await http(app).get('/finished/issues').set(me.auth).expect(200);
      expect(list.body.items.map((d: { id: string }) => d.id)).toEqual([inA.body.id]);
      await http(app).get(`/finished/issues/${inB.body.id}`).set(me.auth).expect(403);
      const series = await http(app).get('/series').set(me.auth).expect(200);
      expect(series.body.length).toBeGreaterThan(0);
    });
  });

  it('a receipt shortage is one task, not one for the shortage and one for its approval', async () => {
    const doc = await h.prisma.document.create({
      data: {
        type: 'RECEIPT',
        factoryId: world.f1.id,
        year: 2000 + Math.floor(Math.random() * 90000),
        number: Math.floor(Math.random() * 1e6),
        status: 'SHORTAGE_PENDING',
        createdById: world.userId,
      },
    });
    const rule = await h.prisma.approvalRule.findFirstOrThrow({ where: { docType: 'RECEIPT' } });
    await h.prisma.approval.create({ data: { documentId: doc.id, ruleId: rule.id } });
    const tasks = (await get('owner', '/me/tasks').expect(200)).body as {
      type: string;
      documentId: string;
    }[];
    expect(tasks.filter((t) => t.documentId === doc.id).map((t) => t.type)).toEqual([
      'receipt.shortage',
    ]);
  });

  it('a priced finished issue reaches store staff without its prices', async () => {
    const o = await orderReady();
    const doc = await issue('gamal', o).expect(201);
    await h.prisma.documentLine.updateMany({
      where: { documentId: doc.body.id },
      data: { unitPrice: '812.34', unitCostEgp: '456.78' },
    });
    for (const who of ['gamal', 'keeper1'] as const)
      for (const path of [
        '/finished/issues',
        `/finished/issues/${doc.body.id}`,
        `/orders/${o.orderId}`,
      ]) {
        const res = await get(who, path).expect(200);
        expect(res.text).not.toMatch(/unitPrice|unitCostEgp|812\.34|456\.78/);
      }
    const priced = await get('mgamal', `/finished/issues/${doc.body.id}`).expect(200);
    expect(priced.body.lines[0]).toMatchObject({ unitPrice: '812.34', unitCostEgp: '456.78' });
  });

  describe('what lists and papers say', () => {
    it('an issue keeps its customer; invoice and delivery note carry the full numbers', async () => {
      const o = await orderReady();
      const doc = await issue('gamal', o).expect(201);
      const { customer } = (await get('mgamal', `/orders/${o.orderId}`)).body;
      const saved = await h.prisma.document.findUniqueOrThrow({ where: { id: doc.body.id } });
      expect(saved.customerId).toBe(customer.id);

      const inv = await post('mgamal', '/invoices', {
        issueDocumentId: doc.body.id,
        lines: [{ itemId: o.parent.id, unitPrice: '700.00' }],
      }).expect(201);
      const listed = (await get('mgamal', '/invoices').expect(200)).body.items.find(
        (i: { id: string }) => i.id === inv.body.id,
      );
      expect(doc.body.docNo).toMatch(/^F1-D-\d+\/\d+$/);
      expect(listed).toMatchObject({
        customer: { nameAr: customer.nameAr },
        issueDocNo: doc.body.docNo,
      });

      const print = jest.spyOn(app.get(DocumentPdfService), 'renderDeliveryNote');
      print.mockResolvedValue(Buffer.from('%PDF'));
      await get('mgamal', `/invoices/${inv.body.id}/delivery-note/pdf`).expect(200);
      expect(print.mock.calls[0][0].doc.issueNo).toBe(doc.body.docNo);
      print.mockRestore();

      const invoice = jest.spyOn(app.get(DocumentPdfService), 'renderInvoice');
      invoice.mockResolvedValue(Buffer.from('%PDF'));
      await get('mgamal', `/invoices/${inv.body.id}/pdf`).expect(200);
      expect(invoice.mock.calls[0][0].doc.issueNo).toBe(doc.body.docNo);
      invoice.mockRestore();
    });

    it('the set proposal shows the whole size grid with the stock of each size', async () => {
      const o = await orderReady();
      await app.get(PermissionService).invalidateAll(); // it knows the new warehouse's factory then
      const { body } = await post('gamal', '/finished/issues/propose', {
        warehouseId: o.wh.id,
        itemId: o.parent.id,
        targetSets: 1,
      }).expect(201);
      expect(body.sizes).toEqual([
        '44',
        '46',
        '48',
        '50',
        '52',
        '54',
        '56',
        '58',
        '60',
        '62',
        '64',
      ]);
      expect(body.stockBySize).toEqual({ '50': 10 });
    });

    it('series and receipts name the customer, the full series number and each item', async () => {
      const customer = await world.customer();
      const o = await orderReady();
      const series = await post('gamal', '/series', {
        factoryId: world.f1.id,
        customerId: customer.id,
        plan: [{ itemId: o.size.id, plannedQty: 5 }],
      }).expect(201);
      expect(series.body.displayNo).toMatch(/^\D+\d+$/);
      const detail = (await get('gamal', `/series/${series.body.id}`).expect(200)).body;
      expect(detail.reconciliation[0].item).toMatchObject({ code: o.size.code, size: '50' });

      const receipt = await post('gamal', '/finished/receipts', {
        factoryId: world.f1.id,
        warehouseId: o.wh.id,
        seriesId: series.body.id,
        lines: [{ itemId: o.size.id, qty: '5' }],
      }).expect(201);
      const listed = (await get('gamal', '/finished/receipts').expect(200)).body.items.find(
        (d: { id: string }) => d.id === receipt.body.id,
      );
      expect(listed.series).toMatchObject({
        displayNo: series.body.displayNo,
        customer: { nameAr: customer.nameAr },
      });
    });

    it('transfers name both factories and are filtered by warehouse', async () => {
      const [from, to] = [await warehouse('FABRIC', world.f1.id), await warehouse('FABRIC', f2.id)];
      const doc = await h.prisma.document.create({
        data: {
          type: 'TRANSFER',
          status: 'DRAFT',
          year: 26,
          number: 900_000 + Math.floor(Math.random() * 99_999),
          factoryId: world.f1.id,
          warehouseId: from.id,
          toWarehouseId: to.id,
          createdById: world.userId,
        },
      });
      const { nameAr } = await h.prisma.factory.findUniqueOrThrow({ where: { id: f2.id } });
      for (const wh of [from, to]) {
        const { body } = await get('owner', `/transfers?warehouseId=${wh.id}`).expect(200);
        expect(body.map((d: { id: string }) => d.id)).toEqual([doc.id]);
        expect(body[0].toWarehouse.factory.nameAr).toBe(nameAr);
      }
    });

    it('stock of one warehouse lists what is in it, with the owner of customer fabric', async () => {
      const customer = await world.customer();
      const fabric = await world.item('fabric');
      const elsewhere = await world.item('fabric');
      await h.prisma.item.update({
        where: { id: fabric.id },
        data: { customerId: customer.id },
      });
      const wh = await warehouse('FABRIC', world.f1.id);
      const doc = await world.doc();
      await h.tx(() =>
        h.engine.receiveRolls({
          documentId: doc.id,
          userId: world.userId,
          warehouseId: wh.id,
          itemId: fabric.id,
          rolls: [{ actualLength: new Decimal(20) }],
        }),
      );
      const { items } = (await get('owner', `/stock?warehouseId=${wh.id}`).expect(200)).body;
      const codes = items.map((i: { code: string }) => i.code);
      expect(codes).toContain(fabric.code);
      expect(codes).not.toContain(elsewhere.code);
      expect(items.find((i: { code: string }) => i.code === fabric.code).customer.nameAr).toBe(
        customer.nameAr,
      );
      const picked = await get('owner', `/items?baseId=${fabric.baseId}`).expect(200);
      expect(picked.body.items[0].customer.nameAr).toBe(customer.nameAr);
    });

    it('customers show their fabric code', async () => {
      const customer = await world.customer();
      const { code } = await h.prisma.customer.update({
        where: { id: customer.id },
        data: { code: `9${randomUUID().slice(0, 6)}` },
      });
      expect((await get('owner', `/customers/${customer.id}`)).body.fabricCode).toBe(code);
    });

    it('the approval rules in force are readable by anybody signed in', async () => {
      const rule = await h.prisma.approvalRule.findFirstOrThrow({ where: { docType: 'TRANSFER' } });
      const types = async () =>
        (await get('keeper1', '/approvals/rules').expect(200)).body.docTypes;
      expect(await types()).toContain('TRANSFER');
      await h.prisma.approvalRule.update({ where: { id: rule.id }, data: { isActive: false } });
      try {
        expect(await types()).not.toContain('TRANSFER');
      } finally {
        await h.prisma.approvalRule.update({ where: { id: rule.id }, data: { isActive: true } });
      }
    });
  });
});
