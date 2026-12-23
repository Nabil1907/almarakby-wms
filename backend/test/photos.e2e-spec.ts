import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { http, login, type LoggedIn } from './helpers';
import { binary, harness, stockWorld, type Harness } from './stock-helpers';

const PNG = Buffer.from('iVBORw0KGgo=', 'base64');

/** Photos of a fabric sample, of a customer's order line, and of the signed delivery note. */
describe('photos (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  let w: Awaited<ReturnType<typeof stockWorld>>;
  const as = {} as Record<'owner' | 'keeper1' | 'gamal' | 'acct', LoggedIn>;
  type Who = keyof typeof as;
  const add = (who: Who, path: string, contentType = 'image/png') =>
    http(app)
      .post(`/files/${path}/attachments`)
      .set(as[who].auth)
      .attach('file', PNG, { filename: 'sample.png', contentType });
  const list = (who: Who, path: string) =>
    http(app).get(`/files/${path}/attachments`).set(as[who].auth);

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    w = await stockWorld(h.prisma);
    for (const who of ['owner', 'keeper1', 'gamal', 'acct'] as const)
      as[who] = await login(app, who);
  });
  afterAll(() => app.close());

  it('a fabric sample is added by who receives it, and seen by everyone who sees stock', async () => {
    const item = await w.item('fabric');
    const saved = (await add('keeper1', `items/${item.id}`).expect(201)).body;
    expect((await list('acct', `items/${item.id}`).expect(200)).body).toHaveLength(1);
    const file = await http(app)
      .get(`/files/items/${item.id}/attachments/${saved.id}/file`)
      .set(as.acct.auth)
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    expect(file.body).toEqual(PNG);
    await add('acct', `items/${item.id}`).expect(403);
    // A photo is read only through the record it belongs to.
    const other = await w.item('fabric');
    await http(app)
      .get(`/files/items/${other.id}/attachments/${saved.id}/file`)
      .set(as.owner.auth)
      .expect(404);
    const audit = await h.prisma.auditLog.findFirst({
      where: { action: 'documents.attach', entityType: 'Item', entityId: item.id },
    });
    expect(audit).not.toBeNull();
  });

  it("a customer's order line has its own photo, kept inside its factory", async () => {
    const customer = await w.customer();
    const f2 = await h.prisma.factory.findUniqueOrThrow({ where: { code: 'F2' } });
    const line = async (factoryId: string) =>
      (
        await h.prisma.customerFabricOrder.create({
          data: {
            factoryId,
            number: Math.floor(Math.random() * 1e9),
            customerId: customer.id,
            lines: { create: { itemId: (await w.item('fabric')).id } },
          },
          include: { lines: true },
        })
      ).lines[0].id;
    const [own, far] = [await line(w.f1.id), await line(f2.id)];
    await add('owner', `fabric-order-lines/${own}`).expect(201);
    await add('owner', `fabric-order-lines/${far}`).expect(201);
    expect((await list('keeper1', `fabric-order-lines/${own}`).expect(200)).body).toHaveLength(1);
    await list('keeper1', `fabric-order-lines/${far}`).expect(403);
    await add('keeper1', `fabric-order-lines/${own}`).expect(403);
  });

  it('the signed delivery note is seen by the accountant, not by the store', async () => {
    const issue = await w.doc('FABRIC_ISSUE', new Date());
    const invoice = await h.prisma.salesInvoice.create({
      data: {
        year: issue.year,
        number: issue.number,
        issueDocumentId: issue.id,
        customerId: (await w.customer()).id,
        status: 'POSTED',
        createdById: w.userId,
      },
    });
    await add('owner', `invoices/${invoice.id}`).expect(201);
    expect((await list('acct', `invoices/${invoice.id}`).expect(200)).body).toHaveLength(1);
    await add('acct', `invoices/${invoice.id}`).expect(403);
    await list('keeper1', `invoices/${invoice.id}`).expect(403);
  });

  it('refuses other file types, unknown kinds and records that do not exist', async () => {
    const item = await w.item('fabric');
    await add('owner', `items/${item.id}`, 'text/html').expect(400);
    await add('owner', `users/${item.id}`).expect(400);
    await add('owner', `items/${randomUUID()}`).expect(404);
    await list('owner', `invoices/${randomUUID()}`).expect(404);
  });
});
