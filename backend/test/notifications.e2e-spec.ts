import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { WarehouseKind } from '@prisma/client';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { TaskNotifier } from '../src/modules/tasks/task-notifier';
import { http, login, makeUser, type LoggedIn } from './helpers';
import { harness, stockWorld, type Harness } from './stock-helpers';

interface Bell {
  id: string;
  type: string;
  payload: { documentId: string; titleAr: string; titleEn: string };
  readAt: string | null;
  doneAt: string | null;
}

/** Whatever waits for a person reaches their bell, once, and nobody else's. */
describe('notifications (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  let world: Awaited<ReturnType<typeof stockWorld>>;
  let f2: { id: string };
  const names = [
    'owner',
    'gamal',
    'sameh',
    'keeper1',
    'keeper2',
    'mgamal',
    'acct',
    'mohamed',
  ] as const;
  type Who = (typeof names)[number] | 'approver';
  const as = {} as Record<Who, LoggedIn>;

  const get = (who: Who, path: string) => http(app).get(path).set(as[who].auth);
  const post = (who: Who, path: string, body: object = {}) =>
    http(app).post(path).set(as[who].auth).send(body);
  const bell = async (who: Who, documentId?: string): Promise<Bell[]> => {
    await app.get(TaskNotifier).changed();
    const all = (await get(who, '/me/notifications').expect(200)).body as Bell[];
    return documentId ? all.filter((n) => n.payload.documentId === documentId) : all;
  };
  const types = async (who: Who, id: string) => (await bell(who, id)).map((n) => n.type).reverse();

  const warehouse = (kind: WarehouseKind, factoryId: string) => {
    const tag = randomUUID().slice(0, 6);
    return h.prisma.warehouse.create({
      data: {
        factoryId,
        code: `NT${tag}`,
        nameAr: `مخزن ${tag}`,
        nameEn: `Store ${tag}`,
        kind,
        searchText: tag,
        liveFrom: new Date('2020-01-01'),
      },
    });
  };
  /** keeper1 asks for a transfer of ten buttons from Warraq to Shubra. */
  async function asked() {
    const [from, to] = [
      await warehouse('ACCESSORY', world.f1.id),
      await warehouse('ACCESSORY', f2.id),
    ];
    const item = await world.item('accessory');
    const doc = await world.doc();
    await h.tx(() =>
      h.engine.receiveQty({
        documentId: doc.id,
        warehouseId: from.id,
        itemId: item.id,
        userId: world.userId,
        qty: 10,
        unitCostEgp: 77.31,
      }),
    );
    const res = await post('keeper1', '/transfers', {
      factoryId: world.f1.id,
      warehouseId: from.id,
      toWarehouseId: to.id,
      lines: [{ itemId: item.id, qty: '10' }],
    }).expect(201);
    return { id: res.body.id as string, docNo: res.body.docNo as string, item };
  }

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    world = await stockWorld(h.prisma);
    f2 = await h.prisma.factory.findUniqueOrThrow({ where: { code: 'F2' } });
    const approver = await makeUser(h.prisma, { role: 'owner' });
    await app.get(PermissionService).invalidateAll();
    for (const u of names) as[u] = await login(app, u);
    as.approver = await login(app, approver.username);
  }, 30_000);
  afterAll(() => app.close());

  it('a transfer tells each person when it is their turn, and its creator how it went', async () => {
    const t = await asked();
    expect(await types('owner', t.id)).toEqual(['approval.transfer']);
    expect(await types('keeper1', t.id)).toEqual([]);

    await post('owner', `/transfers/${t.id}/decide`, { decision: 'APPROVED' }).expect(200);
    expect(await types('keeper1', t.id)).toEqual(['transfer.send']);
    expect(await types('keeper2', t.id)).toEqual([]);

    await post('keeper1', `/transfers/${t.id}/send`).expect(200);
    expect(await types('keeper2', t.id)).toEqual(['transfer.receive']);

    await post('keeper2', `/transfers/${t.id}/receive`, {
      items: [{ itemId: t.item.id, qty: '8' }],
    }).expect(200);
    expect(await types('owner', t.id)).toEqual(['approval.transfer', 'transfer.difference']);
    expect(await types('keeper1', t.id)).toContain('transfer.received');

    await post('owner', `/transfers/${t.id}/resolve`, { decision: 'LOST', reason: 'x' }).expect(
      200,
    );
    const mine = await bell('keeper1', t.id);
    expect(mine.map((n) => n.type)).toContain('transfer.resolved');
    // Both languages, the document's number, and never what the goods cost.
    for (const n of [...mine, ...(await bell('owner', t.id))]) {
      expect(n.payload.titleAr).toContain(t.docNo);
      expect(n.payload.titleEn).toContain(t.docNo);
      expect(n.payload.titleAr).not.toBe(n.payload.titleEn);
      expect(JSON.stringify(n)).not.toContain('77.31');
    }
    // Nobody who has no part in it heard of it.
    for (const who of ['mgamal', 'acct'] as const) expect(await bell(who, t.id)).toEqual([]);
  });

  it('a refusal reaches whoever asked, with its reason', async () => {
    const t = await asked();
    await post('owner', `/transfers/${t.id}/decide`, {
      decision: 'REJECTED',
      reason: 'المخزن هناك مليان',
    }).expect(200);
    const [n] = await bell('keeper1', t.id);
    expect(n.type).toBe('result.transfer');
    expect(n.payload.titleAr).toContain('المخزن هناك مليان');
  });

  it('a task is announced once, however often things change and however many look at once', async () => {
    const t = await asked();
    const notifier = app.get(TaskNotifier);
    await Promise.all([notifier.changed(), notifier.changed(), bell('owner'), bell('approver')]);
    await asked();
    expect(await types('owner', t.id)).toEqual(['approval.transfer']);
    expect(await types('approver', t.id)).toEqual(['approval.transfer']);
  });

  it('the bell fills by itself after a change, without anybody asking', async () => {
    const t = await asked();
    for (let i = 0; i < 40; i++) {
      const list = (await get('owner', '/me/notifications')).body as Bell[];
      if (list.some((n) => n.payload.documentId === t.id)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('no notification came');
  });

  it('read one, then all of them; only your own', async () => {
    await asked();
    await asked();
    const [first] = await bell('owner');
    await post('keeper1', `/me/notifications/${first.id}/read`).expect(404);
    await post('owner', `/me/notifications/${first.id}/read`).expect(200);
    const others = (await bell('approver')).filter((n) => !n.readAt).length;
    expect(others).toBeGreaterThan(0);
    await post('owner', '/me/notifications/read-all').expect(200);
    expect((await get('owner', '/me/notifications?unread=true').expect(200)).body).toEqual([]);
    expect((await bell('approver')).filter((n) => !n.readAt)).toHaveLength(others);
  });

  const state = async (who: Who, id: string, type: string) => {
    const rows = (await bell(who, id)).filter((n) => n.type === type);
    // Newest first, as the bell shows them.
    return rows.map((n) => (n.doneAt ? (n.readAt ? 'done' : 'done, unread') : 'waits'));
  };

  it('what one person finishes is closed for everybody it was waiting for, and stays in the list', async () => {
    const t = await asked();
    expect(await state('owner', t.id, 'approval.transfer')).toEqual(['waits']);
    expect(await state('approver', t.id, 'approval.transfer')).toEqual(['waits']);
    await post('approver', `/transfers/${t.id}/decide`, { decision: 'APPROVED' }).expect(200);
    for (const who of ['owner', 'approver'] as const)
      expect(await state(who, t.id, 'approval.transfer')).toEqual(['done']);
    expect(await state('keeper1', t.id, 'transfer.send')).toEqual(['waits']);
    // News is not a task: it stays unread until it is opened.
    const [news] = (await bell('keeper1', t.id)).filter((n) => n.type === 'result.transfer');
    if (news) expect(news).toMatchObject({ readAt: null, doneAt: null });

    await post('keeper1', `/transfers/${t.id}/send`).expect(200);
    expect(await state('keeper1', t.id, 'transfer.send')).toEqual(['done']);
    expect(await state('keeper2', t.id, 'transfer.receive')).toEqual(['waits']);
    await post('keeper2', `/transfers/${t.id}/receive`, {
      items: [{ itemId: t.item.id, qty: '8' }],
    }).expect(200);
    expect(await state('keeper2', t.id, 'transfer.receive')).toEqual(['done']);
    expect(await state('owner', t.id, 'transfer.difference')).toEqual(['waits']);
    await post('owner', `/transfers/${t.id}/resolve`, { decision: 'LOST', reason: 'x' }).expect(
      200,
    );
    expect(await state('approver', t.id, 'transfer.difference')).toEqual(['done']);
  });

  it('a refusal closes it too, and reading alone does not', async () => {
    const t = await asked();
    const [n] = await bell('owner', t.id);
    await post('owner', `/me/notifications/${n.id}/read`).expect(200);
    expect((await bell('owner', t.id))[0]).toMatchObject({ doneAt: null });
    await post('owner', `/transfers/${t.id}/decide`, { decision: 'REJECTED', reason: 'لا' }).expect(
      200,
    );
    expect(await state('owner', t.id, 'approval.transfer')).toEqual(['done']);
    expect(await state('approver', t.id, 'approval.transfer')).toEqual(['done']);
  });

  /** A receipt keeper1 wrote, in the status. */
  const receipt = async (status: string) => {
    const keeper = await h.prisma.user.findUniqueOrThrow({ where: { username: 'keeper1' } });
    const store = await warehouse('ACCESSORY', world.f1.id);
    const doc = await world.doc('RECEIPT', status === 'POSTED' ? new Date() : null);
    await h.prisma.document.update({
      where: { id: doc.id },
      data: { status, warehouseId: store.id, createdById: keeper.id },
    });
    return doc.id;
  };
  const setStatus = (id: string, status: string) =>
    h.prisma.document.update({ where: { id }, data: { status } });
  /** As the modules do: the message is written with the change itself. */
  const tell = async (who: Who, type: string, documentId: string) => {
    const { id } = (await get(who, '/me').expect(200)).body;
    await h.prisma.notification.create({
      data: {
        userId: id,
        type,
        channel: 'IN_APP',
        payload: { documentId, titleAr: 'x', titleEn: 'x' },
      },
    });
  };

  it('a receipt sent back is announced again each time it comes back', async () => {
    const id = await receipt('RETURNED');
    await tell('keeper1', 'receipt.returned', id);
    expect(await state('keeper1', id, 'receipt.returned')).toEqual(['waits']);
    await setStatus(id, 'PENDING_CONFIRM');
    expect(await state('keeper1', id, 'receipt.returned')).toEqual(['done']);
    await setStatus(id, 'RETURNED');
    await tell('keeper1', 'receipt.returned', id);
    expect(await state('keeper1', id, 'receipt.returned')).toEqual(['waits', 'done']);
    await setStatus(id, 'CANCELLED');
    expect(await state('keeper1', id, 'receipt.returned')).toEqual(['done', 'done']);
  });

  it('receipts to confirm, short ones and recounts close with their document', async () => {
    const toConfirm = await receipt('PENDING_CONFIRM');
    const confirmers = (['owner', 'gamal', 'sameh'] as const).map(async (who) => ({
      who,
      now: await state(who, toConfirm, 'receipt.confirm'),
    }));
    const told = (await Promise.all(confirmers)).filter((x) => x.now.length > 0);
    expect(told.length).toBeGreaterThan(0);
    await setStatus(toConfirm, 'CANCELLED');
    for (const { who } of told)
      expect(await state(who, toConfirm, 'receipt.confirm')).toEqual(['done']);

    const short = await receipt('SHORTAGE_PENDING');
    await tell('owner', 'receipt.shortage', short);
    expect(await state('owner', short, 'receipt.shortage')).toEqual(['waits']);
    await setStatus(short, 'CLOSED');
    expect(await state('owner', short, 'receipt.shortage')).toEqual(['done']);

    const count = await world.doc('COUNT');
    await setStatus(count.id, 'DRAFT');
    await tell('keeper1', 'count.recount', count.id);
    expect(await state('keeper1', count.id, 'count.recount')).toEqual(['waits']);
    await setStatus(count.id, 'PENDING_APPROVAL');
    expect(await state('keeper1', count.id, 'count.recount')).toEqual(['done']);
  });

  it('an issue to invoice closes with its invoice, and is announced anew when that is cancelled', async () => {
    const store = await warehouse('FINISHED', world.f1.id);
    const customer = await world.customer();
    const issue = await world.doc('FINISHED_ISSUE', new Date());
    await h.prisma.document.update({
      where: { id: issue.id },
      data: { warehouseId: store.id, customerId: customer.id },
    });
    expect(await state('mgamal', issue.id, 'finished_issue.invoice')).toEqual(['waits']);
    const invoice = await h.prisma.salesInvoice.create({
      data: {
        year: 2999,
        number: Math.floor(Math.random() * 1e8),
        issueDocumentId: issue.id,
        customerId: customer.id,
        status: 'POSTED',
        createdById: world.userId,
      },
    });
    expect(await state('mgamal', issue.id, 'finished_issue.invoice')).toEqual(['done']);
    await h.prisma.salesInvoice.update({
      where: { id: invoice.id },
      data: { status: 'CANCELLED' },
    });
    expect(await state('mgamal', issue.id, 'finished_issue.invoice')).toEqual(['waits', 'done']);
  });

  it('a receipt to price closes when the receipt is reversed', async () => {
    const id = await receipt('POSTED');
    const supplier = await h.prisma.supplier.create({
      data: { nameAr: 'مورد', searchText: randomUUID() },
    });
    await h.prisma.document.update({ where: { id }, data: { supplierId: supplier.id } });
    expect(await state('mohamed', id, 'receipt.price')).toEqual(['waits']);
    await setStatus(id, 'REVERSED');
    expect(await state('mohamed', id, 'receipt.price')).toEqual(['done']);
  });
});
