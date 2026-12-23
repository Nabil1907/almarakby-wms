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
}

/** Whatever waits for a person reaches their bell, once, and nobody else's. */
describe('notifications (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  let world: Awaited<ReturnType<typeof stockWorld>>;
  let f2: { id: string };
  const names = ['owner', 'gamal', 'sameh', 'keeper1', 'keeper2', 'mgamal', 'acct'] as const;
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
    expect((await types('keeper1', t.id)).sort()).toEqual(['result.transfer', 'transfer.send']);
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
});
