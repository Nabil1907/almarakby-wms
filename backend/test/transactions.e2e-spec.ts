import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { AuditService } from '../src/modules/audit/audit.service';
import { NotificationService } from '../src/modules/notifications/notification.service';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { TransactionManager } from '../src/prisma/transaction-manager';
import { http, login } from './helpers';
import { harness, stockWorld, type Harness } from './stock-helpers';

/** Services never see the transaction, so these prove it is still there: numbering, stock and audit commit or fail together. */
describe('transactions (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  const raw = new PrismaClient();
  let owner: Awaited<ReturnType<typeof login>>;
  let w: Awaited<ReturnType<typeof stockWorld>>;
  let supplier: { id: string };
  let warehouse: { id: string };
  let item: { id: string };

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    owner = await login(app, 'owner');
    w = await stockWorld(raw);
    supplier = await raw.supplier.create({ data: { nameAr: 'مورد المعاملات', searchText: 'tx' } });
    warehouse = await w.warehouse('FABRIC');
    item = await w.item('fabric');
    const role = await raw.role.findUniqueOrThrow({ where: { code: 'warehouse_manager' } });
    await raw.userRole.create({ data: { userId: w.userId, roleId: role.id, scopeType: 'ALL' } });
    await app.get(PermissionService).invalidateAll();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await app.close();
    await raw.$disconnect();
  });

  const draft = async () =>
    (
      await http(app)
        .post('/receipts')
        .set(owner.auth)
        .send({
          factoryId: w.f1.id,
          warehouseId: warehouse.id,
          supplierId: supplier.id,
          supplierInvoiceNo: `INV-${randomUUID()}`,
          paperSerialNo: `PS-${randomUUID().slice(0, 8)}`,
          lines: [
            { itemId: item.id, rolls: [{ lot: 'L', supplierLength: '10', actualLength: '10' }] },
          ],
        })
        .expect(201)
    ).body.id as string;
  const submit = (id: string) => http(app).post(`/receipts/${id}/submit`).set(owner.auth).send({});

  it('parallel postings never get the same number, and leave no gap', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 8; i++) ids.push(await draft());
    const posted = await Promise.all(ids.map((id) => submit(id).expect(200)));
    expect(posted.map((r) => r.body.status)).toEqual(ids.map(() => 'POSTED'));
    const numbers = posted.map((r) => r.body.number as number).sort((a, b) => a - b);
    expect(numbers).toEqual(numbers.map((_, i) => numbers[0] + i));
  });

  it('an audit entry holds nobody up: two changes that need each other’s rows after it do not lock', async () => {
    const [tx, audit] = [app.get(TransactionManager), app.get(AuditService)];
    const key = 990_001;
    const entityId = randomUUID();
    const entry = (n: number) =>
      audit.record({ action: 'test.order', entityType: 'T', entityId, after: { n } });
    const lock = () => tx.client.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${key})`);
    const pause = () => new Promise((r) => setTimeout(r, 150));
    await Promise.all([
      tx.run(async () => {
        await lock();
        await pause();
        await entry(1);
      }),
      tx.run(async () => {
        const after = { n: 2 };
        await audit.record({ action: 'test.order', entityType: 'T', entityId, after });
        after.n = 99; // Changed after it was recorded.
        await entry(3);
        await lock();
      }),
    ]);
    const rows = await raw.auditLog.findMany({ where: { entityId }, orderBy: { id: 'asc' } });
    // Each in the order it was recorded, as it was then.
    expect(rows.map((r) => (r.after as { n: number }).n)).toEqual([1, 2, 3]);
    expect((await audit.verifyFull()).ok).toBe(true);
  });

  it('a posting that fails at its last step leaves no movement, stock, audit entry or used number', async () => {
    const id = await draft();
    const state = async () => ({
      document: await raw.document.findUnique({
        where: { id },
        select: { status: true, number: true, postedAt: true },
      }),
      movements: await raw.stockMovement.count({ where: { documentId: id } }),
      layers: await raw.costLayer.count({ where: { sourceDocumentId: id } }),
      rolls: await raw.roll.count({ where: { warehouseId: warehouse.id } }),
      balance: (
        await raw.stockBalance.findFirst({ where: { itemId: item.id, warehouseId: warehouse.id } })
      )?.qty.toString(),
      audit: await raw.auditLog.count({ where: { result: 'SUCCESS' } }),
      sequence: await raw.docSequence.findMany({
        where: { factoryId: w.f1.id, docType: 'RECEIPT' },
      }),
    });
    const before = await state();
    const notify = jest
      .spyOn(app.get(NotificationService), 'notify')
      .mockRejectedValue(new Error('failed after everything was written'));
    await submit(id).expect(500);
    expect(notify).toHaveBeenCalled();
    expect(await state()).toEqual(before);

    notify.mockRestore();
    const retried = (await submit(id).expect(200)).body;
    expect(retried.status).toBe('POSTED');
    expect(await raw.stockMovement.count({ where: { documentId: id } })).toBe(1);
  });

  it('run() inside run() joins it; runSeparately() keeps what it wrote', async () => {
    const tm = app.get(TransactionManager);
    const audit = app.get(AuditService);
    const joined = `test.joined.${randomUUID()}`;
    const separate = `test.separate.${randomUUID()}`;
    await expect(
      tm.run(async () => {
        await audit.recordStandalone({ action: separate, entityType: 'Test' });
        await tm.run(() => audit.record({ action: joined, entityType: 'Test' }));
        throw new Error('roll back');
      }),
    ).rejects.toThrow('roll back');
    expect(await raw.auditLog.count({ where: { action: joined } })).toBe(0);
    expect(await raw.auditLog.count({ where: { action: separate } })).toBe(1);
  });
});
