import { INestApplication } from '@nestjs/common';
import { DocumentPdfService } from '../src/modules/documents/document-pdf.service';
import { HtmlPdfRenderer } from '../src/modules/documents/html-pdf-renderer';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login, makeUser } from './helpers';
import { harness, stockWorld, type Harness } from './stock-helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */

const LIVE = new Date('2020-01-01T00:00:00Z');

/** فاتورة بيع القماش: sold fabric is billed in its own unit, once, and only when it is ours. */
describe('invoice for sold fabric (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  let owner: Awaited<ReturnType<typeof login>>;
  let approver: Awaited<ReturnType<typeof login>>;
  let biller: Awaited<ReturnType<typeof login>>;
  let world: Awaited<ReturnType<typeof stockWorld>>;
  let n = 0;

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    const a = await makeUser(h.prisma, { role: 'owner' });
    const b = await makeUser(h.prisma, { role: 'invoicing' });
    await app.get(PermissionService).invalidateAll();
    owner = await login(app, 'owner');
    approver = await login(app, a.username, a.password);
    biller = await login(app, b.username, b.password);
    world = await stockWorld(h.prisma);
  });
  afterAll(() => app.close());

  type Who = typeof owner;
  const post = (who: Who, path: string, body: object = {}) =>
    http(app).post(path).set(who.auth).send(body);
  const get = (who: Who, path: string) => http(app).get(path).set(who.auth);

  const sell = async (lengths: string[], ownerId?: string, kind = 'SOLD') => {
    const wh = await world.warehouse(ownerId ? 'CUSTOMER_MATERIAL' : 'FABRIC', LIVE, `FI${++n}`);
    const item = await world.item('fabric');
    const customerId = ownerId ?? (await world.customer()).id;
    const d = await world.doc('RECEIPT');
    const rolls = await h.tx(() =>
      h.engine.receiveRolls({
        documentId: d.id,
        itemId: item.id,
        warehouseId: wh.id,
        ownerCustomerId: ownerId ?? null,
        rolls: lengths.map((l) => ({ actualLength: l, unitCostEgp: ownerId ? null : '10' })),
        userId: world.userId,
      }),
    );
    const res = await post(owner, '/fabric-issues', {
      factoryId: world.f1.id,
      warehouseId: wh.id,
      kind,
      customerId,
      lines: rolls.map((r) => ({ itemId: item.id, rollId: r.id })),
    });
    return { res, item, customerId };
  };
  const approve = (id: string) =>
    post(approver, `/fabric-issues/${id}/decide`, { decision: 'APPROVED' }).expect(200);

  it('waits in the invoicing queue, is billed by the metre at a suggested price, once', async () => {
    const { res, item, customerId } = await sell(['12.5', '7.333']);
    const id = res.body.id as string;
    const waits = async () =>
      ((await get(biller, '/invoices/waiting').expect(200)).body as { id: string }[]).some(
        (d) => d.id === id,
      );
    expect(await waits()).toBe(false);
    await post(biller, '/invoices', {
      issueDocumentId: id,
      lines: [{ itemId: item.id, unitPrice: '85.25' }],
    }).expect(400);
    await approve(id);
    expect(await waits()).toBe(true);
    expect(JSON.stringify((await get(biller, '/me/tasks').expect(200)).body)).toContain(id);

    const customer = await h.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    await post(owner, '/admin/prices', {
      itemId: item.id,
      customerType: customer.type,
      unitPrice: '80',
    }).expect(201);
    const draft = (await get(biller, `/invoices/draft/${id}`).expect(200)).body;
    expect(draft.lines).toHaveLength(1);
    expect(draft.lines[0]).toMatchObject({
      quantity: '19.833',
      unit: { nameAr: expect.any(String) },
      suggestedPrice: '80.00',
    });

    const inv = (
      await post(biller, '/invoices', {
        issueDocumentId: id,
        lines: [{ itemId: item.id, unitPrice: '85.25' }],
      }).expect(201)
    ).body;
    // 19.833 × 85.25 = 1690.76325
    expect(inv).toMatchObject({
      orderDocNo: null,
      totalEgp: '1690.76',
      lines: [{ pieces: null, qty: '19.833', lineTotal: '1690.76' }],
    });
    expect(await waits()).toBe(false);
    await post(biller, '/invoices', {
      issueDocumentId: id,
      lines: [{ itemId: item.id, unitPrice: '1' }],
    }).expect(400);
    // The goods cannot come back while the invoice stands.
    const back = await post(approver, `/fabric-issues/${id}/reverse`, { reason: 'اختبار' });
    expect([back.status, back.body.code]).toEqual([400, 'ALREADY_INVOICED']);

    // The next sale starts from what this customer paid last.
    const pdf = app.get(DocumentPdfService);
    for (const [path, method] of [
      ['pdf', 'renderInvoice'],
      ['delivery-note/pdf', 'renderDeliveryNote'],
    ] as const) {
      const render = jest.spyOn(pdf, method as never).mockResolvedValue(Buffer.from('x') as never);
      await get(owner, `/invoices/${inv.id}/${path}`).expect(200);
      expect((render.mock.calls[0] as any)[0].lines[0]).toMatchObject({
        pieces: 19.833,
        lineTotal: 1690.76,
        unit: { nameAr: expect.any(String) },
      });
      render.mockRestore();
    }
    await post(owner, `/invoices/${inv.id}/cancel`, { reason: 'غلط' }).expect(201);
    expect(await waits()).toBe(true);
    await post(approver, `/fabric-issues/${id}/reverse`, { reason: 'اختبار' }).expect(200);
    expect(await waits()).toBe(false);
  });

  it('never sells or bills a customer their own fabric', async () => {
    const c = await world.customer();
    const sold = await sell(['10'], c.id);
    expect([sold.res.status, sold.res.body.code]).toEqual([400, 'CUSTOMER_FABRIC']);
    const back = await sell(['10'], c.id, 'BACK_TO_CUSTOMER');
    expect(back.res.status).toBe(201);
    await approve(back.res.body.id);
    await get(biller, `/invoices/draft/${back.res.body.id}`).expect(404);
  });

  it('prints the unit and the recorded totals on the paper', async () => {
    const renderer = app.get(HtmlPdfRenderer);
    const seen: string[] = [];
    const render = jest.spyOn(renderer, 'renderPdf').mockImplementation((name, data) => {
      seen.push(renderer.buildHtml(name, data));
      return Promise.resolve(Buffer.from('x'));
    });
    const data: any = {
      company: { legalNameAr: 'x', addressAr: 'y' },
      printedBy: '',
      printedAt: '',
      copies: [],
      doc: { number: 'I-26/1', date: '', customer: 'c', issueNo: 'i', orderNo: null, sets: '' },
      lines: [
        {
          code: 'A',
          itemName: 'قماش',
          pieces: 19.833,
          unitPrice: 85.25,
          lineTotal: 1690.76,
          unit: { code: 'M', nameAr: 'متر', nameEn: 'Metre' },
        },
      ],
    };
    await app.get(DocumentPdfService).renderInvoice(data);
    await app.get(DocumentPdfService).renderDeliveryNote(data);
    render.mockRestore();
    expect(seen[0]).toContain('متر');
    expect(seen[0]).toContain('1,690.76');
    expect(seen[0]).not.toContain('عدد القطع');
    expect(seen[1]).toContain('متر');
  });
});
