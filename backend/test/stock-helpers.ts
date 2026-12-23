import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { PrismaClient, type DocumentType, type WarehouseKind } from '@prisma/client';
import { StockEngine } from '../src/modules/stock/stock.engine';
import { StockIntegrityService } from '../src/modules/stock/stock-integrity.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { TransactionManager } from '../src/prisma/transaction-manager';
import { createApp } from './helpers';

/** Everything the stock tests need, created fresh so no test depends on seeded stock. */
export async function stockWorld(prisma: PrismaClient) {
  const owner = await prisma.user.findFirstOrThrow({ where: { username: 'owner' } });
  const f1 = await prisma.factory.findUniqueOrThrow({ where: { code: 'F1' } });
  const sfx = randomUUID().slice(0, 8).toUpperCase();
  const cat = async (code: string) => prisma.category.findUniqueOrThrow({ where: { code } });
  const unit = async (code: string) => prisma.unit.findUniqueOrThrow({ where: { code } });
  const [fabric, button, finished, m, pc] = await Promise.all([
    cat('FABRIC'),
    cat('BUTTON'),
    cat('FINISHED'),
    unit('M'),
    unit('PC'),
  ]);

  const warehouse = (
    kind: WarehouseKind,
    live: Date | null = new Date('2020-01-01T00:00:00Z'),
    tag = '',
  ) =>
    prisma.warehouse.create({
      data: {
        factoryId: f1.id,
        code: `T${sfx}${kind.slice(0, 3)}${tag}`,
        nameAr: `مخزن اختبار ${kind}${tag}`,
        nameEn: `Test ${kind}${tag}`,
        kind,
        searchText: `test ${sfx}`,
        liveFrom: live,
      },
    });
  let n = 0;
  const item = async (cls: 'fabric' | 'accessory' | 'finished', label = '') => {
    n++;
    const base = await prisma.itemBase.create({
      data: {
        code: `X${sfx}${n}`,
        nameAr: `صنف اختبار ${n}${label}`,
        nameEn: `Test item ${n}${label}`,
        categoryId: (cls === 'fabric' ? fabric : cls === 'accessory' ? button : finished).id,
        stockUnitId: (cls === 'fabric' ? m : pc).id,
        purchaseUnitId: (cls === 'fabric' ? m : pc).id,
        searchText: `x${sfx}${n}`.toLowerCase(),
      },
    });
    return prisma.item.create({
      data: {
        code: `${base.code}-01`,
        baseId: base.id,
        variantNameAr: 'لون',
        variantNameEn: 'Colour',
        searchText: `x${sfx}${n} colour`.toLowerCase(),
      },
    });
  };
  let docNo = Math.floor(Math.random() * 100000);
  const doc = (type: DocumentType = 'RECEIPT', postedAt: Date | null = null) =>
    prisma.document.create({
      data: {
        type,
        factoryId: f1.id,
        year: 3000 + Math.floor(Math.random() * 6000),
        number: ++docNo,
        status: 'POSTED',
        createdById: owner.id,
        postedAt,
      },
    });
  const customer = () =>
    prisma.customer.create({
      data: { nameAr: `عميل اختبار ${randomUUID().slice(0, 6)}`, type: 'RETAIL', searchText: sfx },
    });
  return { owner, f1, sfx, warehouse, item, doc, customer, userId: owner.id };
}

export interface Harness {
  app: INestApplication;
  prisma: PrismaService;
  engine: StockEngine;
  integrity: StockIntegrityService;
  tx: <T>(fn: () => Promise<T>) => Promise<T>;
}

export async function harness(): Promise<Harness> {
  const app = await createApp();
  const prisma = app.get(PrismaService);
  return {
    app,
    prisma,
    engine: app.get(StockEngine),
    integrity: app.get(StockIntegrityService),
    tx: (fn) => app.get(TransactionManager).run(fn, { timeout: 60_000, maxWait: 60_000 }),
  };
}

/** What the stock tables look like, for "nothing changed" and "exactly restored" assertions. */
export async function snapshot(prisma: PrismaClient, warehouseIds: string[]) {
  const where = { warehouseId: { in: warehouseIds } };
  const [balances, rolls, layers, movements] = await Promise.all([
    prisma.stockBalance.findMany({
      where,
      orderBy: [{ itemId: 'asc' }, { warehouseId: 'asc' }, { ownerCustomerId: 'asc' }],
    }),
    prisma.roll.findMany({ where, orderBy: { code: 'asc' } }),
    prisma.costLayer.findMany({ where, orderBy: { id: 'asc' } }),
    prisma.stockMovement.count({ where }),
  ]);
  const pick = <T extends Record<string, unknown>>(r: T, keys: string[]) =>
    Object.fromEntries(keys.map((k) => [k, String(r[k])]));
  return {
    balances: balances.map((b) => pick(b, ['itemId', 'warehouseId', 'ownerCustomerId', 'qty'])),
    rolls: rolls.map((r) =>
      pick(r, ['code', 'warehouseId', 'remainingLength', 'status', 'isRemnant']),
    ),
    layers: layers.map((l) => pick(l, ['id', 'qtyRemaining', 'unitCostEgp'])),
    movements,
  };
}

/** supertest: collect a binary body (xlsx, pdf) into a Buffer. */
export const binary = (
  res: NodeJS.ReadableStream & { on: (e: string, cb: (...a: never[]) => void) => void },
  cb: (err: Error | null, body: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on('data', ((c: Buffer) => chunks.push(c)) as never);
  res.on('end', (() => cb(null, Buffer.concat(chunks))) as never);
};
