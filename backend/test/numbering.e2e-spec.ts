import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { NumberingService } from '../src/modules/documents/numbering/numbering.service';
import { TransactionManager } from '../src/prisma/transaction-manager';
import { createApp } from './helpers';

describe('NumberingService (e2e)', () => {
  let app: INestApplication;
  let numbering: NumberingService;
  let transactions: TransactionManager;
  const raw = new PrismaClient();
  let factoryId: string;

  beforeAll(async () => {
    app = await createApp();
    numbering = app.get(NumberingService);
    transactions = app.get(TransactionManager);
    // A factory of its own, so no other test shares the counter.
    factoryId = (
      await raw.factory.create({
        data: {
          code: `N${Date.now().toString().slice(-8)}`,
          nameAr: 'مصنع الترقيم',
          nameEn: 'Numbering factory',
        },
      })
    ).id;
  });
  afterAll(async () => {
    await app.close();
    await raw.$disconnect();
  });

  const post = (type: 'RECEIPT' | 'TRANSFER' | 'COUNT', date = new Date('2026-06-15T10:00:00Z')) =>
    transactions.run(() => numbering.next(factoryId, type, date));

  it('50 parallel calls give 1..50 with no gaps', async () => {
    const res = await Promise.all(Array.from({ length: 50 }, () => post('RECEIPT')));
    expect(res.map((r) => r.number).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 50 }, (_, i) => i + 1),
    );
    expect(new Set(res.map((r) => r.year))).toEqual(new Set([2026]));
  });

  it('a call that rolls back does not use a number', async () => {
    const first = await post('TRANSFER');
    await expect(
      transactions.run(async () => {
        await numbering.next(factoryId, 'TRANSFER', new Date('2026-06-15T10:00:00Z'));
        throw new Error('document failed to post');
      }),
    ).rejects.toThrow('document failed');
    const next = await post('TRANSFER');
    expect(next.number).toBe(first.number + 1);
  });

  it('31 Dec 23:30 Cairo goes to that year; 1 Jan 00:10 Cairo starts again at 1', async () => {
    const lastNight = await post('COUNT', new Date('2026-12-31T21:30:00Z')); // 23:30 in Cairo
    const newYear = await post('COUNT', new Date('2026-12-31T22:10:00Z')); // 00:10 on 1 Jan in Cairo
    expect(lastNight).toEqual({ number: 1, year: 2026 });
    expect(newYear).toEqual({ number: 1, year: 2027 });
    expect((await post('COUNT', new Date('2026-12-31T21:40:00Z'))).number).toBe(2);
  });

  it('GET /meta/enums exposes the type letters', async () => {
    const { http, login } = await import('./helpers');
    const { auth } = await login(app, 'owner');
    const res = await http(app).get('/meta/enums').set(auth).expect(200);
    expect(res.body.documentTypeLetters).toMatchObject({
      RECEIPT: 'R',
      OUTWORK: 'W',
      OPENING_BALANCE: 'O',
      CUSTOMER_RETURN: 'CR',
    });
  });
});
