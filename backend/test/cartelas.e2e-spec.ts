import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login, rndBaseCode, rndEn, rndName, type LoggedIn } from './helpers';
import { binary, harness, stockWorld, type Harness } from './stock-helpers';

/** Rolls that come off a truck by swatch card, before the fabric has a name. */
describe('swatch cards (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  let w: Awaited<ReturnType<typeof stockWorld>>;
  const as = {} as Record<'admin' | 'owner' | 'keeper1' | 'gamal', LoggedIn>;
  type Who = keyof typeof as;
  let supplierId: string;

  const code = () => `ك ${randomUUID().slice(0, 8)}`;
  const hue = () => `#${randomUUID().slice(0, 6)}`;
  const picture = (background: string) =>
    sharp({ create: { width: 500, height: 400, channels: 3, background } })
      .jpeg()
      .toBuffer();
  const add = (who: Who, body: Record<string, string>, file?: Buffer, path = '/cartelas') => {
    const req = http(app).post(path).set(as[who].auth);
    for (const [k, v] of Object.entries(body)) req.field(k, v);
    return file ? req.attach('file', file, { filename: 'c.jpg', contentType: 'image/jpeg' }) : req;
  };
  const settle = (who: Who, id: string, how: 'complete' | 'link', body: object) =>
    http(app).post(`/cartelas/${id}/${how}`).set(as[who].auth).send(body);
  const fabricBase = async () => {
    const holding = await h.prisma.itemBase.findFirstOrThrow({ where: { code: 'CRT' } });
    return h.prisma.itemBase.create({
      data: {
        code: rndBaseCode(),
        nameAr: rndName(),
        nameEn: rndEn(),
        categoryId: holding.categoryId,
        stockUnitId: holding.stockUnitId,
        purchaseUnitId: holding.purchaseUnitId,
      },
    });
  };
  const receive = async (itemId: string, tag: string, confirm = true) => {
    const store = await w.warehouse('FABRIC', new Date('2020-01-01'), tag);
    await app.get(PermissionService).invalidateAll();
    const { body: draft } = await http(app)
      .post('/receipts')
      .set(as.keeper1.auth)
      .send({
        factoryId: w.f1.id,
        warehouseId: store.id,
        supplierId,
        paperSerialNo: randomUUID().slice(0, 8),
        lines: [
          {
            itemId,
            rolls: [
              { supplierLength: '50', actualLength: '50' },
              { supplierLength: '40', actualLength: '40' },
            ],
          },
        ],
      })
      .expect(201);
    await http(app).post(`/receipts/${draft.id}/submit`).set(as.keeper1.auth).send({}).expect(200);
    const post = () =>
      http(app).post(`/receipts/${draft.id}/confirm`).set(as.gamal.auth).send().expect(200);
    if (confirm) await post();
    return { store, post };
  };

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    w = await stockWorld(h.prisma);
    for (const who of ['admin', 'owner', 'keeper1', 'gamal'] as const)
      as[who] = await login(app, who);
    supplierId = (
      await h.prisma.supplier.create({ data: { nameAr: rndName('مورد'), searchText: 'x' } })
    ).id;
  });
  afterAll(() => app.close());

  it('the storekeeper adds a card and it is an item to receive on; the same code typed another way is the same card', async () => {
    const n = String(Date.now()).slice(-7);
    const { body: card } = await add('keeper1', { code: `${n} / أ` }, await picture(hue())).expect(
      201,
    );
    expect(card).toMatchObject({ code: `${n} / أ`, isWaiting: true });
    expect(card.item.base.category.trackingMode).toBe('ROLL');
    expect(card).not.toHaveProperty('print');

    const arabic = n.replace(/\d/g, (d) => String.fromCharCode(0x0660 + Number(d)));
    await add('keeper1', { code: `${arabic}/ا` }).expect(409);
    const found = await add('keeper1', { code: `${arabic}/ا` }, undefined, '/cartelas/matches');
    expect(found.body.same.id).toBe(card.id);

    const img = await http(app)
      .get(`/cartela-photos/${card.photoId}`)
      .set(as.owner.auth)
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    expect((await sharp(img.body).metadata()).format).toBe('webp');
    await http(app).get(`/cartela-photos/${randomUUID()}`).set(as.owner.auth).expect(404);
  });

  it('two people adding one card together make one', async () => {
    const same = code();
    const results = await Promise.all([1, 2, 3].map(() => add('keeper1', { code: same })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  });

  it('suggests the card that looks the same, and says nothing about a picture like no other', async () => {
    const { body: card } = await add('keeper1', { code: code() }, await picture('#00ff40')).expect(
      201,
    );
    const like = await add('keeper1', {}, await picture('#08f63c'), '/cartelas/matches').expect(
      200,
    );
    expect(like.body.similar.map((c: { id: string }) => c.id)).toContain(card.id);
    const unlike = await add('keeper1', {}, await picture('#ff00ff'), '/cartelas/matches').expect(
      200,
    );
    expect(unlike.body.similar.map((c: { id: string }) => c.id)).not.toContain(card.id);
  });

  it("a customer's card is not suggested to anybody else", async () => {
    const customer = await w.customer();
    const { body: card } = await add(
      'keeper1',
      { code: code(), customerId: customer.id },
      await picture('#ffee00'),
    ).expect(201);
    const ids = async (body: Record<string, string>) =>
      (await add('keeper1', body, await picture('#ffee00'), '/cartelas/matches')).body.similar.map(
        (c: { id: string }) => c.id,
      );
    expect(await ids({})).not.toContain(card.id);
    expect(await ids({ customerId: customer.id })).toContain(card.id);
  });

  it('refuses a file that is no picture, and an empty code', async () => {
    await add('keeper1', { code: code() }, Buffer.from('hello')).expect(400);
    await add('keeper1', { code: '  ' }).expect(400);
  });

  it('the owner gives the card its real name: the rolls stay where they are, and the card code still finds it', async () => {
    const c = code();
    const { body: card } = await add('keeper1', { code: c }).expect(201);
    const { store } = await receive(card.itemId, 'C1');
    const base = await fabricBase();
    const body = { baseId: base.id, variantNameAr: 'كحلي', variantNameEn: 'Navy' };
    await settle('keeper1', card.id, 'complete', body).expect(403);
    const { body: done } = await settle('owner', card.id, 'complete', body).expect(200);
    expect(done).toMatchObject({ isWaiting: false, itemId: card.itemId });
    expect(done.item).toMatchObject({ code: `${base.code}-01`, variantNameAr: 'كحلي' });
    expect(
      await h.prisma.roll.count({ where: { itemId: card.itemId, warehouseId: store.id } }),
    ).toBe(2);
    await settle('owner', card.id, 'complete', body).expect(409);

    // Also after the admin edits the item.
    await http(app)
      .patch(`/items/${card.itemId}`)
      .set(as.admin.auth)
      .send({ variantNameAr: 'كحلي غامق' })
      .expect(200);
    const list = await http(app).get('/items').query({ q: c }).set(as.keeper1.auth).expect(200);
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([card.itemId]);
    expect(list.body.items[0].cartelas).toEqual([{ code: c }]);
  });

  it('a card of a fabric that is there already leads to it, and its rolls move on a paper', async () => {
    const c = code();
    const { body: card } = await add('keeper1', { code: c }).expect(201);
    const target = await w.item('fabric');
    const { store, post } = await receive(card.itemId, 'C2', false);
    await settle('owner', card.id, 'link', { itemId: target.id }).expect(409);
    await post();
    const { body: done } = await settle('owner', card.id, 'link', { itemId: target.id }).expect(
      200,
    );
    expect(done).toMatchObject({ isWaiting: false, itemId: target.id });
    expect(done.papers).toHaveLength(1);
    expect(done.papers[0].status).toBe('PENDING_APPROVAL');
    const paper = await h.prisma.document.findFirstOrThrow({
      where: { type: 'RECLASSIFICATION', warehouseId: store.id },
    });
    await http(app)
      .post(`/reclassifications/${paper.id}/decide`)
      .set(as.admin.auth)
      .send({ decision: 'APPROVED' })
      .expect(200);
    const moved = await h.prisma.stockBalance.findFirst({
      where: { itemId: target.id, warehouseId: store.id },
    });
    expect(Number(moved?.qty)).toBe(90);
    expect((await h.integrity.check(store.id)).ok).toBe(true);

    const again = await add('keeper1', { code: c }, undefined, '/cartelas/matches').expect(200);
    expect(again.body.same.itemId).toBe(target.id);
  });

  it('refuses an item that is not fabric', async () => {
    const { body: card } = await add('keeper1', { code: code() }).expect(201);
    const button = await w.item('accessory');
    await settle('owner', card.id, 'link', { itemId: button.id }).expect(400);
    await settle('owner', card.id, 'complete', {
      baseId: button.baseId,
      variantNameAr: 'أسود',
      variantNameEn: 'Black',
    }).expect(400);
  });

  it('the storekeeper adds a plain new item too, but may not change one', async () => {
    const base = await fabricBase();
    const { body: item } = await http(app)
      .post('/items')
      .set(as.keeper1.auth)
      .send({ baseId: base.id, variantNameAr: 'رمادي', variantNameEn: 'Grey' })
      .expect(201);
    expect(item).toMatchObject({ code: `${base.code}-01`, base: { id: base.id } });
    await http(app)
      .patch(`/items/${item.id}`)
      .set(as.keeper1.auth)
      .send({ variantNameAr: 'أسود' })
      .expect(403);
    await http(app).get('/cartelas').set(as.keeper1.auth).expect(403);
  });
});
