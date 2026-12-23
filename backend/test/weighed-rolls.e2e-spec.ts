import { INestApplication } from '@nestjs/common';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login, makeUser } from './helpers';
import { harness, stockWorld, type Harness } from './stock-helpers';

const LIVE = new Date('2020-01-01T00:00:00Z');

/** توب بالكيلو: received by weight, unusable until its length is known. */
describe('rolls received by weight (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  let world: Awaited<ReturnType<typeof stockWorld>>;
  type Who = Awaited<ReturnType<typeof login>>;
  let owner: Who;
  let keeper: Who;

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    const k = await makeUser(h.prisma, { role: 'storekeeper' });
    await app.get(PermissionService).invalidateAll();
    owner = await login(app, 'owner');
    keeper = await login(app, k.username, k.password);
    world = await stockWorld(h.prisma);
  });
  afterAll(() => app.close());

  const post = (who: Who, path: string, body: object = {}) =>
    http(app).post(path).set(who.auth).send(body);

  const received = async (tag: string) => {
    const wh = await world.warehouse('FABRIC', LIVE, tag);
    const item = await world.item('fabric');
    const supplier = await h.prisma.supplier.create({
      data: { nameAr: `مورد ${tag}`, searchText: tag },
    });
    const draft = (
      await post(keeper, '/receipts', {
        factoryId: world.f1.id,
        warehouseId: wh.id,
        supplierId: supplier.id,
        supplierInvoiceNo: `${tag}-${world.sfx}`,
        paperSerialNo: `${tag}-${world.sfx}`,
        lines: [{ itemId: item.id, rolls: [{ lot: 'L1', weightKg: '12' }] }],
      }).expect(201)
    ).body;
    await post(keeper, `/receipts/${draft.id}/submit`).expect((r) =>
      expect(r.status).toBeLessThan(300),
    );
    await post(owner, `/receipts/${draft.id}/confirm`).expect((r) =>
      expect(r.status).toBeLessThan(300),
    );
    const roll = await h.prisma.roll.findFirstOrThrow({ where: { itemId: item.id } });
    return { wh, item, roll, receiptId: draft.id as string };
  };
  const balance = async (itemId: string) =>
    Number((await h.prisma.stockBalance.findFirst({ where: { itemId } }))?.qty ?? 0);

  it('enters without metres, is refused by the metre, and gets them from the tape', async () => {
    const { wh, item, roll } = await received('WR1');
    expect(roll).toMatchObject({ lengthPending: true, status: 'AVAILABLE' });
    expect(await balance(item.id)).toBe(0);
    expect((await h.integrity.check(wh.id)).differences).toEqual([]);

    const issue = await post(keeper, '/fabric-issues', {
      factoryId: world.f1.id,
      warehouseId: wh.id,
      kind: 'SOLD',
      customerId: (await world.customer()).id,
      lines: [{ itemId: item.id, rollId: roll.id }],
    });
    // Whether it is stopped when written or when approved, nothing may leave.
    if (issue.status === 201) {
      const res = await post(owner, `/fabric-issues/${issue.body.id}/decide`, {
        decision: 'APPROVED',
      });
      expect(res.body.code).toBe('LENGTH_PENDING');
    } else expect(issue.body.code).toBe('LENGTH_PENDING');

    await post(keeper, `/rolls/${roll.id}/length`, { length: '0' }).expect(400);
    const set = await post(keeper, `/rolls/${roll.id}/length`, { length: '31.5' }).expect(200);
    expect(set.body).toMatchObject({ remainingLength: '31.500', lengthPending: false });
    expect(await balance(item.id)).toBe(31.5);
    await post(keeper, `/rolls/${roll.id}/length`, { length: '40' }).expect(409);
    expect((await h.integrity.check(wh.id)).differences).toEqual([]);
  });

  it('a count can find it and measure it, or lose it', async () => {
    const { wh, item, roll } = await received('WR2');
    const c = (await post(keeper, '/counts', { warehouseId: wh.id }).expect(201)).body;
    const row = c.lines[0].rolls[0];
    expect(row).toMatchObject({ code: roll.code, weightKg: '12.000' });
    const rolls = [{ rowId: row.id, found: true, measuredLength: '30' }];
    await post(keeper, `/counts/${c.id}/submit`, { lines: [], rolls }).expect(200);
    await post(keeper, `/counts/${c.id}/submit`, { lines: [], rolls }).expect(200);
    await post(owner, `/counts/${c.id}/decide`, { decision: 'APPROVED' }).expect(200);
    expect(await balance(item.id)).toBe(30);
    expect((await h.prisma.roll.findUniqueOrThrow({ where: { id: roll.id } })).lengthPending).toBe(
      false,
    );
    expect((await h.integrity.check(wh.id)).differences).toEqual([]);
  });

  it('a receipt with a pending roll can be reversed', async () => {
    const { wh, item, receiptId } = await received('WR3');
    await post(owner, `/receipts/${receiptId}/reverse`, { reason: 'غلط' }).expect((r) =>
      expect(r.status).toBeLessThan(300),
    );
    expect(await balance(item.id)).toBe(0);
    expect((await h.integrity.check(wh.id)).differences).toEqual([]);
  });
});
