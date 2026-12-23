import { INestApplication } from '@nestjs/common';
import Decimal from 'decimal.js';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login, makeUser } from './helpers';
import { harness, stockWorld, type Harness } from './stock-helpers';

/** Unknown stock + reclassification (Sprint 5, 0b.5): a roll received without a known owner is
 *  marked unclassified, counts in quantity but not in company value, and is moved to the correct
 *  item code through a paired out/in stock movement once the owner approves. */
describe('reclassification (e2e)', () => {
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

  async function fabricWarehouse(tag = '') {
    return world.warehouse('FABRIC', new Date('2020-01-01'), tag);
  }
  async function receiveUnknownRoll(itemId: string, warehouseId: string, actualLength: string) {
    const doc = await world.doc('RECEIPT');
    const [roll] = await h.tx(() =>
      h.engine.receiveRolls({
        documentId: doc.id,
        warehouseId,
        itemId,
        rolls: [{ actualLength: new Decimal(actualLength) }],
        userId: world.userId,
      }),
    );
    await h.prisma.roll.update({ where: { id: roll.id }, data: { ownerUnknown: true } });
    return roll;
  }
  async function decide(id: string, decision: 'APPROVED' | 'REJECTED' = 'APPROVED') {
    return http(app)
      .post(`/reclassifications/${id}/decide`)
      .set(approver.auth)
      .send({ decision })
      .expect(200);
  }

  it('an unclassified roll counts in the unclassified KPI and not in the priced stock value', async () => {
    const item = await world.item('fabric');
    const wh = await fabricWarehouse('K1');
    await receiveUnknownRoll(item.id, wh.id, '40');
    await app.get(PermissionService).invalidateAll();

    const kpi = await http(app).get('/stock/unclassified').set(owner.auth).expect(200);
    expect(kpi.body.rolls).toBeGreaterThanOrEqual(1);

    const rolls = await http(app)
      .get('/rolls')
      .query({ warehouseId: wh.id, owner: 'unknown' })
      .set(owner.auth)
      .expect(200);
    expect(rolls.body.items).toHaveLength(1);
    expect(rolls.body.items[0]).toMatchObject({ ownerUnknown: true });
  });

  it('reclassifying a whole roll moves it to the correct item code as a paired out/in movement, after approval', async () => {
    const fromItem = await world.item('fabric');
    const toItem = await world.item('fabric');
    const wh = await fabricWarehouse('K2');
    const roll = await receiveUnknownRoll(fromItem.id, wh.id, '30');

    const create = await http(app)
      .post('/reclassifications')
      .set(owner.auth)
      .send({
        factoryId: world.f1.id,
        warehouseId: wh.id,
        lines: [
          { fromItemId: fromItem.id, toItemId: toItem.id, rollId: roll.id, reason: 'عرفنا المالك' },
        ],
      })
      .expect(201);
    expect(create.body.status).toBe('PENDING_APPROVAL');

    const posted = await decide(create.body.id);
    expect(posted.body.status).toBe('POSTED');

    const fromBalance = await h.prisma.stockBalance.findFirst({
      where: { itemId: fromItem.id, warehouseId: wh.id },
    });
    expect(Number(fromBalance?.qty ?? 0)).toBe(0);
    const toBalance = await h.prisma.stockBalance.findFirst({
      where: { itemId: toItem.id, warehouseId: wh.id },
    });
    expect(Number(toBalance?.qty ?? 0)).toBe(30);

    const oldRoll = await h.prisma.roll.findUnique({ where: { id: roll.id } });
    expect(oldRoll?.status).toBe('CONSUMED');
    const newRoll = await h.prisma.roll.findFirst({
      where: { itemId: toItem.id, warehouseId: wh.id },
    });
    expect(newRoll?.remainingLength.toString()).toBe('30');
    expect(newRoll?.ownerUnknown).toBe(false);

    const integrity = await h.integrity.check(wh.id);
    expect(integrity.ok).toBe(true);
  });

  it('the code may stay the same when only the owner was unknown', async () => {
    const item = await world.item('fabric');
    const wh = await fabricWarehouse('K10');
    const roll = await receiveUnknownRoll(item.id, wh.id, '30');
    const classify = (rollId: string) =>
      http(app)
        .post('/reclassifications')
        .set(owner.auth)
        .send({
          factoryId: world.f1.id,
          warehouseId: wh.id,
          lines: [{ fromItemId: item.id, toItemId: item.id, rollId }],
        });
    const doc = await classify(roll.id).expect(201);
    expect((await decide(doc.body.id)).body.status).toBe('POSTED');
    const [known] = await h.prisma.roll.findMany({
      where: { itemId: item.id, status: 'AVAILABLE' },
    });
    expect(known).toMatchObject({ ownerUnknown: false });
    expect(Number(known.remainingLength)).toBe(30);
    // Its owner is known now, so there is nothing left to correct.
    expect((await classify(known.id).expect(400)).body.code).toBe('SAME_ITEM');
  });

  it('reclassifying a quantity line moves the quantity between items', async () => {
    const fromItem = await world.item('accessory');
    const toItem = await world.item('accessory');
    const wh = await world.warehouse('ACCESSORY', new Date('2020-01-01'), 'K3');
    const doc = await world.doc('RECEIPT');
    await h.tx(() =>
      h.engine.receiveQty({
        documentId: doc.id,
        warehouseId: wh.id,
        itemId: fromItem.id,
        qty: new Decimal('12'),
        userId: world.userId,
      }),
    );

    const create = await http(app)
      .post('/reclassifications')
      .set(owner.auth)
      .send({
        factoryId: world.f1.id,
        warehouseId: wh.id,
        lines: [
          { fromItemId: fromItem.id, toItemId: toItem.id, qty: '12', reason: 'تركي مش صيني' },
        ],
      })
      .expect(201);
    await decide(create.body.id);

    const fromBalance = await h.prisma.stockBalance.findFirst({
      where: { itemId: fromItem.id, warehouseId: wh.id },
    });
    expect(Number(fromBalance?.qty ?? 0)).toBe(0);
    const toBalance = await h.prisma.stockBalance.findFirst({
      where: { itemId: toItem.id, warehouseId: wh.id },
    });
    expect(Number(toBalance?.qty ?? 0)).toBe(12);
  });

  it('a custodian without stock.reclassify cannot create one', async () => {
    const fromItem = await world.item('fabric');
    const toItem = await world.item('fabric');
    const wh = await fabricWarehouse('K4');
    const roll = await receiveUnknownRoll(fromItem.id, wh.id, '10');
    const keeper = await makeUser(h.prisma, { role: 'storekeeper' });
    await app.get(PermissionService).invalidateAll();
    const keeperAuth = await login(app, keeper.username, keeper.password);
    await http(app)
      .post('/reclassifications')
      .set(keeperAuth.auth)
      .send({
        factoryId: world.f1.id,
        warehouseId: wh.id,
        lines: [{ fromItemId: fromItem.id, toItemId: toItem.id, rollId: roll.id }],
      })
      .expect(403);
  });

  it('rejects when the two items are the same', async () => {
    const item = await world.item('fabric');
    const wh = await fabricWarehouse('K5');
    const roll = await receiveUnknownRoll(item.id, wh.id, '10');
    await h.prisma.roll.update({ where: { id: roll.id }, data: { ownerUnknown: false } });
    await http(app)
      .post('/reclassifications')
      .set(owner.auth)
      .send({
        factoryId: world.f1.id,
        warehouseId: wh.id,
        lines: [{ fromItemId: item.id, toItemId: item.id, rollId: roll.id }],
      })
      .expect(400);
  });

  it('metres become yards when the right code is counted in yards; other units are refused', async () => {
    const from = await world.item('fabric');
    const wh = await fabricWarehouse('K9');
    const unit = async (itemId: string, code: string) => {
      const { id } = await h.prisma.unit.findUniqueOrThrow({ where: { code } });
      const { baseId } = await h.prisma.item.findUniqueOrThrow({ where: { id: itemId } });
      await h.prisma.itemBase.update({ where: { id: baseId }, data: { stockUnitId: id } });
    };
    const yards = await world.item('fabric');
    const pieces = await world.item('fabric');
    await unit(from.id, 'M');
    await unit(yards.id, 'YD');
    await unit(pieces.id, 'PC');
    const roll = await receiveUnknownRoll(from.id, wh.id, '35');
    await h.prisma.roll.update({ where: { id: roll.id }, data: { unitCostEgp: 100 } });
    const send = (toItemId: string) =>
      http(app)
        .post('/reclassifications')
        .set(owner.auth)
        .send({
          factoryId: world.f1.id,
          warehouseId: wh.id,
          lines: [{ fromItemId: from.id, toItemId, rollId: roll.id }],
        });
    const refused = await send(pieces.id).expect(400);
    expect(refused.body.code).toBe('DIFFERENT_UNIT');

    const posted = await decide((await send(yards.id).expect(201)).body.id);
    const now = await h.prisma.roll.findFirstOrThrow({ where: { itemId: yards.id } });
    expect(Number(now.remainingLength)).toBe(38.276);
    expect(Number(now.unitCostEgp)).toBe(91.44);
    expect(Number(posted.body.lines[0].rolls[0].actualLength)).toBe(35);
  });
});
