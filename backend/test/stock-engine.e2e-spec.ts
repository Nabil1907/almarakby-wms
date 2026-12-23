import { ConflictException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { Harness, harness, snapshot, stockWorld } from './stock-helpers';

describe('StockEngine (e2e)', () => {
  let h: Harness;
  let w: Awaited<ReturnType<typeof stockWorld>>;
  const raw = new PrismaClient();
  let fab: { id: string };
  let acc: { id: string };

  beforeAll(async () => {
    h = await harness();
    w = await stockWorld(raw);
    fab = await w.warehouse('FABRIC');
    acc = await w.warehouse('ACCESSORY');
  });
  afterAll(async () => {
    await h.app.close();
    await raw.$disconnect();
  });

  const rolls = async (
    item: string,
    lengths: number[],
    opts: { wh?: string; owner?: string | null; cost?: number; doc?: string } = {},
  ) => {
    const doc = opts.doc ?? (await w.doc()).id;
    return h.tx(() =>
      h.engine.receiveRolls({
        documentId: doc,
        userId: w.userId,
        warehouseId: opts.wh ?? fab.id,
        itemId: item,
        ownerCustomerId: opts.owner ?? null,
        rolls: lengths.map((l, i) => ({
          lot: `L${i}`,
          supplierLength: l,
          actualLength: l,
          unitCostEgp: opts.cost ?? null,
        })),
      }),
    );
  };
  const qty = async (
    item: string,
    q: number,
    cost: number | null,
    opts: { wh?: string; owner?: string | null; doc?: string } = {},
  ) => {
    const doc = opts.doc ?? (await w.doc()).id;
    return h.tx(() =>
      h.engine.receiveQty({
        documentId: doc,
        userId: w.userId,
        warehouseId: opts.wh ?? acc.id,
        itemId: item,
        ownerCustomerId: opts.owner ?? null,
        qty: q,
        unitCostEgp: cost,
      }),
    );
  };
  const take = async (
    item: string,
    q: number,
    opts: { wh?: string; owner?: string | null; type?: 'SALE' | 'SCRAP' } = {},
  ) => {
    const doc = await w.doc();
    return h.tx(() =>
      h.engine.consumeQty({
        documentId: doc.id,
        userId: w.userId,
        warehouseId: opts.wh ?? acc.id,
        itemId: item,
        ownerCustomerId: opts.owner ?? null,
        qty: q,
        type: opts.type ?? 'SALE',
      }),
    );
  };
  const balance = async (item: string, wh: string, owner: string | null = null) =>
    Number(
      (
        await raw.stockBalance.findFirst({
          where: { itemId: item, warehouseId: wh, ownerCustomerId: owner },
        })
      )?.qty ?? 0,
    );
  const expectRejected = async (p: Promise<unknown>, code: string) => {
    const err = await p.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ConflictException);
    const body = (err as ConflictException).getResponse() as {
      code: string;
      message: string;
      messageEn: string;
    };
    expect(body.code).toBe(code);
    expect(body.message).toMatch(/[؀-ۿ]/);
    expect(body.messageEn).toMatch(/^[\x20-\x7E]+$/);
    return body;
  };

  it('receiveRolls writes codes T-000000, one + movement per roll and raises the balance', async () => {
    const item = await w.item('fabric');
    const res = await rolls(item.id, [50.5, 40.25, 60]);
    expect(res.map((r) => r.code)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^T-\d{6}$/)]),
    );
    expect(new Set(res.map((r) => r.code)).size).toBe(3);
    expect(await balance(item.id, fab.id)).toBeCloseTo(150.75);
    expect(await raw.stockMovement.count({ where: { itemId: item.id } })).toBe(3);
    const r = await raw.roll.findFirstOrThrow({ where: { id: res[0].id } });
    expect(r).toMatchObject({ status: 'AVAILABLE' });
    expect(r.lastMovementAt).toBeTruthy();
  });

  it('FIFO: 10 at 5 EGP then 10 at 7 EGP, consume 15 → 10 × 5 and 5 × 7', async () => {
    const item = await w.item('accessory');
    await qty(item.id, 10, 5);
    await qty(item.id, 10, 7);
    const res = await take(item.id, 15);
    expect(res.movements.map((m) => [Number(m.qty), Number(m.unitCostEgp)])).toEqual([
      [-10, 5],
      [-5, 7],
    ]);
    expect(res.totalCostEgp).toBe('85.00');
    const layers = await raw.costLayer.findMany({
      where: { itemId: item.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(layers.map((l) => Number(l.qtyRemaining))).toEqual([0, 5]);
    expect(await balance(item.id, acc.id)).toBe(5);
  });

  describe('no negative stock', () => {
    it('consuming more than a roll has fails with a bilingual 409 and changes nothing', async () => {
      const item = await w.item('fabric');
      const [roll] = await rolls(item.id, [30]);
      const snap = await snapshot(raw, [fab.id]);
      const doc = await w.doc();
      const body = await expectRejected(
        h.tx(() =>
          h.engine.consumeRoll({
            documentId: doc.id,
            userId: w.userId,
            rollId: roll.id,
            length: 30.001,
            type: 'SALE',
          }),
        ),
        'INSUFFICIENT_STOCK',
      );
      expect(body.message).toContain('صنف اختبار');
      expect(body.messageEn).toContain('Test item');
      expect(await snapshot(raw, [fab.id])).toEqual(snap);
    });
    it('consuming more than a balance fails and changes nothing', async () => {
      const item = await w.item('accessory');
      await qty(item.id, 10, 5);
      const snap = await snapshot(raw, [acc.id]);
      await expectRejected(take(item.id, 10.001), 'INSUFFICIENT_STOCK');
      expect(await snapshot(raw, [acc.id])).toEqual(snap);
    });
    it('a failure halfway through a multi-step transaction rolls the earlier steps back', async () => {
      const item = await w.item('accessory');
      await qty(item.id, 10, 5);
      const snap = await snapshot(raw, [acc.id]);
      const doc = await w.doc();
      await expect(
        h.tx(async () => {
          await h.engine.consumeQty({
            documentId: doc.id,
            userId: w.userId,
            warehouseId: acc.id,
            itemId: item.id,
            qty: 4,
            type: 'SALE',
          });
          await h.engine.consumeQty({
            documentId: doc.id,
            userId: w.userId,
            warehouseId: acc.id,
            itemId: item.id,
            qty: 7,
            type: 'SALE',
          });
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(await snapshot(raw, [acc.id])).toEqual(snap);
    });
  });

  describe('roll statuses', () => {
    it('partial consumption keeps the roll AVAILABLE; the rest makes it SOLD; a sold roll cannot be consumed again', async () => {
      const item = await w.item('fabric');
      const [roll] = await rolls(item.id, [20]);
      const doc = await w.doc();
      const a = await h.tx(() =>
        h.engine.consumeRoll({
          documentId: doc.id,
          userId: w.userId,
          rollId: roll.id,
          length: 8,
          type: 'SALE',
        }),
      );
      expect(a.roll).toMatchObject({ status: 'AVAILABLE' });
      expect(Number(a.roll.remainingLength)).toBe(12);
      const b = await h.tx(() =>
        h.engine.consumeRoll({
          documentId: doc.id,
          userId: w.userId,
          rollId: roll.id,
          type: 'SALE',
        }),
      );
      expect(b.roll.status).toBe('SOLD');
      await expectRejected(
        h.tx(() =>
          h.engine.consumeRoll({
            documentId: doc.id,
            userId: w.userId,
            rollId: roll.id,
            type: 'SALE',
          }),
        ),
        'ROLL_NOT_AVAILABLE',
      );
    });
    it('ISSUE_TO_WIP and SCRAP end as CONSUMED', async () => {
      const item = await w.item('fabric');
      const [r1, r2] = await rolls(item.id, [10, 10]);
      const doc = await w.doc();
      expect(
        (
          await h.tx(() =>
            h.engine.consumeRoll({
              documentId: doc.id,
              userId: w.userId,
              rollId: r1.id,
              type: 'ISSUE_TO_WIP',
            }),
          )
        ).roll.status,
      ).toBe('CONSUMED');
      expect(
        (
          await h.tx(() =>
            h.engine.consumeRoll({
              documentId: doc.id,
              userId: w.userId,
              rollId: r2.id,
              type: 'SCRAP',
            }),
          )
        ).roll.status,
      ).toBe('CONSUMED');
    });
  });

  describe('concurrency', () => {
    it('two transactions consuming the same roll: exactly one succeeds', async () => {
      const item = await w.item('fabric');
      const [roll] = await rolls(item.id, [25]);
      const d1 = await w.doc();
      const d2 = await w.doc();
      const run = (d: string) =>
        h.tx(() =>
          h.engine.consumeRoll({ documentId: d, userId: w.userId, rollId: roll.id, type: 'SALE' }),
        );
      const res = await Promise.allSettled([run(d1.id), run(d2.id)]);
      expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const failed = res.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(failed.reason).toBeInstanceOf(ConflictException);
      expect(await balance(item.id, fab.id)).toBe(0);
      expect(
        await raw.stockMovement.count({ where: { rollId: roll.id, movementType: 'SALE' } }),
      ).toBe(1);
    });

    it('100 parallel FIFO consumptions across two items: no negative layer, no deadlock, integrity clean', async () => {
      const a = await w.item('accessory');
      const b = await w.item('accessory');
      const [first, second] = a.id < b.id ? [a, b] : [b, a]; // callers lock in item-id order
      for (const it of [first, second]) for (let i = 0; i < 10; i++) await qty(it.id, 20, 3 + i);
      const docs = await Promise.all(Array.from({ length: 100 }, () => w.doc()));
      const results = await Promise.allSettled(
        docs.map((d, i) =>
          h.tx(async () => {
            await h.engine.consumeQty({
              documentId: d.id,
              userId: w.userId,
              warehouseId: acc.id,
              itemId: first.id,
              qty: 1 + (i % 3),
              type: 'SALE',
            });
            await h.engine.consumeQty({
              documentId: d.id,
              userId: w.userId,
              warehouseId: acc.id,
              itemId: second.id,
              qty: 1 + (i % 2),
              type: 'SALE',
            });
          }),
        ),
      );
      const failures = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
      expect(failures.map((f) => String(f.reason))).toEqual([]);
      const layers = await raw.costLayer.findMany({
        where: { itemId: { in: [first.id, second.id] } },
      });
      expect(layers.every((l) => Number(l.qtyRemaining) >= 0)).toBe(true);
      const used1 = Array.from({ length: 100 }, (_, i) => 1 + (i % 3)).reduce((x, y) => x + y, 0);
      expect(await balance(first.id, acc.id)).toBe(200 - used1);
      expect(
        (await h.integrity.check(acc.id)).differences.filter((d) =>
          [first.id, second.id].includes(d.itemId),
        ),
      ).toEqual([]);
    }, 120_000);

    it('(0.7) roll codes from the sequence never block two receipts against each other', async () => {
      const item = await w.item('fabric');
      const docs = await Promise.all(Array.from({ length: 20 }, () => w.doc()));
      const start = Date.now();
      const results = await Promise.all(docs.map((d) => rolls(item.id, [10], { doc: d.id })));
      expect(Date.now() - start).toBeLessThan(10_000); // no row-lock contention between receipts
      const codes = results.flat().map((r) => r.code);
      expect(new Set(codes).size).toBe(codes.length); // unique, gaps allowed
    });

    it('parallel transits and receipts of the same item do not deadlock', async () => {
      const item = await w.item('accessory');
      const fin = await w.warehouse('ACCESSORY', new Date('2020-01-01'), 'B');
      await qty(item.id, 500, 2);
      const docs = await Promise.all(Array.from({ length: 20 }, () => w.doc('TRANSFER')));
      const res = await Promise.allSettled(
        docs.map((d) =>
          h.tx(async () => {
            await h.engine.startTransit({
              documentId: d.id,
              userId: w.userId,
              items: [{ itemId: item.id, warehouseId: acc.id, qty: 5 }],
            });
            await h.engine.endTransit({
              documentId: d.id,
              toWarehouseId: fin.id,
              userId: w.userId,
              received: { items: [{ itemId: item.id, qty: 5 }] },
            });
          }),
        ),
      );
      expect(res.filter((r) => r.status === 'rejected')).toHaveLength(0);
      expect(await balance(item.id, acc.id)).toBe(400);
      expect(await balance(item.id, fin.id)).toBe(100);
    }, 60_000);
  });

  describe('transit', () => {
    it('rolls: out of the source, IN_TRANSIT, then into the destination with cost; a short roll yields a difference', async () => {
      const item = await w.item('fabric');
      const dest = await w.warehouse('FABRIC', new Date('2020-01-01'), 'D');
      const [r1, r2, r3] = await rolls(item.id, [50, 40, 30], { cost: 12.5 });
      const d = await w.doc('TRANSFER');
      const out = await h.tx(() =>
        h.engine.startTransit({
          documentId: d.id,
          userId: w.userId,
          rollIds: [r1.id, r2.id, r3.id],
        }),
      );
      expect(out.movements).toHaveLength(3);
      expect(await balance(item.id, fab.id)).toBe(0);
      expect((await raw.roll.findUniqueOrThrow({ where: { id: r1.id } })).status).toBe(
        'IN_TRANSIT',
      );
      await expectRejected(
        h.tx(() =>
          h.engine.consumeRoll({ documentId: d.id, userId: w.userId, rollId: r1.id, type: 'SALE' }),
        ),
        'ROLL_NOT_AVAILABLE',
      );

      const end = await h.tx(() =>
        h.engine.endTransit({
          documentId: d.id,
          toWarehouseId: dest.id,
          userId: w.userId,
          received: { rolls: [{ rollId: r1.id }, { rollId: r2.id, receivedLength: 38 }] },
        }),
      );
      expect(end.arrivedRolls).toHaveLength(2);
      expect(end.missingRolls.map((m) => m.rollId)).toEqual([r3.id]);
      expect(end.differences).toEqual([
        expect.objectContaining({ rollId: r2.id, sent: '40', received: '38', difference: '2' }),
      ]);
      expect(await balance(item.id, dest.id)).toBe(88);
      const arrived = await raw.roll.findUniqueOrThrow({ where: { id: r1.id } });
      expect(arrived).toMatchObject({ warehouseId: dest.id, status: 'AVAILABLE' });
      expect(Number(arrived.unitCostEgp)).toBe(12.5);
      expect((await h.integrity.check()).differences.filter((x) => x.itemId === item.id)).toEqual(
        [],
      );
    });

    it('quantities carry their layer costs; leftovers stay in transit', async () => {
      const item = await w.item('accessory');
      const dest = await w.warehouse('ACCESSORY', new Date('2020-01-01'), 'E');
      await qty(item.id, 10, 5);
      await qty(item.id, 10, 7);
      const d = await w.doc('TRANSFER');
      await h.tx(() =>
        h.engine.startTransit({
          documentId: d.id,
          userId: w.userId,
          items: [{ itemId: item.id, warehouseId: acc.id, qty: 15 }],
        }),
      );
      expect(await balance(item.id, acc.id)).toBe(5);
      const end = await h.tx(() =>
        h.engine.endTransit({
          documentId: d.id,
          toWarehouseId: dest.id,
          userId: w.userId,
          received: { items: [{ itemId: item.id, qty: 12 }] },
        }),
      );
      expect(end.differences).toEqual([
        expect.objectContaining({ itemId: item.id, sent: '15', received: '12', difference: '3' }),
      ]);
      const layers = await raw.costLayer.findMany({
        where: { itemId: item.id, warehouseId: dest.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(layers.map((l) => [Number(l.qtyIn), Number(l.unitCostEgp)])).toEqual([
        [10, 5],
        [2, 7],
      ]);
      expect(
        (await raw.transitLot.findMany({ where: { documentId: d.id, itemId: item.id } })).reduce(
          (s, l) => s + Number(l.qtyRemaining),
          0,
        ),
      ).toBe(3);
      expect((await h.integrity.check()).differences.filter((x) => x.itemId === item.id)).toEqual(
        [],
      );
      await expectRejected(
        h.tx(() =>
          h.engine.endTransit({
            documentId: d.id,
            toWarehouseId: dest.id,
            userId: w.userId,
            received: { items: [{ itemId: item.id, qty: 4 }] },
          }),
        ),
        'RECEIVED_MORE_THAN_SENT',
      );
    });
  });

  describe('adjust', () => {
    it('sets a roll to the counted length, writes off lost rolls, and adjusts quantities', async () => {
      const fabricItem = await w.item('fabric');
      const accItem = await w.item('accessory');
      const [a, b] = await rolls(fabricItem.id, [40, 30]);
      await qty(accItem.id, 10, 4);
      await qty(accItem.id, 10, 6);
      const d = await w.doc('COUNT');
      const r1 = await h.tx(() =>
        h.engine.adjust({
          documentId: d.id,
          userId: w.userId,
          warehouseId: fab.id,
          rolls: [{ rollId: a.id, countedLength: 37.5 }],
          lostRollIds: [b.id],
        }),
      );
      expect(r1.differences.map((x) => [x.kind, x.difference])).toEqual(
        expect.arrayContaining([
          ['ROLL', '-2.5'],
          ['LOST', '-30'],
        ]),
      );
      expect(await balance(fabricItem.id, fab.id)).toBe(37.5);
      expect((await raw.roll.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('LOST');
      const d2 = await w.doc('COUNT');
      await h.tx(() =>
        h.engine.adjust({
          documentId: d2.id,
          userId: w.userId,
          warehouseId: acc.id,
          items: [{ itemId: accItem.id, countedQty: 14 }],
        }),
      );
      expect(await balance(accItem.id, acc.id)).toBe(14);
      const layers = await raw.costLayer.findMany({
        where: { itemId: accItem.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(layers.map((l) => Number(l.qtyRemaining))).toEqual([4, 10]); // FIFO: 6 came off the oldest layer
      await h.tx(() =>
        h.engine.adjust({
          documentId: d2.id,
          userId: w.userId,
          warehouseId: acc.id,
          items: [{ itemId: accItem.id, countedQty: 20 }],
        }),
      );
      expect(await balance(accItem.id, acc.id)).toBe(20);
      expect(
        (await h.integrity.check(acc.id)).differences.filter((x) => x.itemId === accItem.id),
      ).toEqual([]);
      expect(
        (await h.integrity.check(fab.id)).differences.filter((x) => x.itemId === fabricItem.id),
      ).toEqual([]);
    });
  });

  describe('reversal', () => {
    it('reversing a consumption puts balances, layers and rolls back exactly', async () => {
      const fabricItem = await w.item('fabric');
      const accItem = await w.item('accessory');
      const [roll] = await rolls(fabricItem.id, [60]);
      await qty(accItem.id, 10, 5);
      await qty(accItem.id, 10, 7);
      const before = await snapshot(raw, [fab.id, acc.id]);
      const sale = await w.doc('TRANSFER');
      await h.tx(async () => {
        await h.engine.consumeRoll({
          documentId: sale.id,
          userId: w.userId,
          rollId: roll.id,
          length: 25,
          type: 'SALE',
        });
        await h.engine.consumeQty({
          documentId: sale.id,
          userId: w.userId,
          warehouseId: acc.id,
          itemId: accItem.id,
          qty: 13,
          type: 'SALE',
        });
      });
      const afterSale = await snapshot(raw, [fab.id, acc.id]);
      expect(afterSale).not.toEqual(before);
      const rev = await w.doc('REVERSAL');
      const res = await h.tx(() =>
        h.engine.reverse({
          originalDocumentId: sale.id,
          reversalDocumentId: rev.id,
          userId: w.userId,
        }),
      );
      expect(res.movements).toHaveLength(3);
      const after = await snapshot(raw, [fab.id, acc.id]);
      expect({ ...after, movements: 0 }).toEqual({ ...before, movements: 0 });
      expect(after.movements).toBe(before.movements + 3 + 3);
      const links = await raw.stockMovement.findMany({ where: { documentId: rev.id } });
      expect(
        links.every((m) => m.reversesMovementId !== null && m.movementType === 'REVERSAL'),
      ).toBe(true);
      await expectRejected(
        h.tx(() =>
          h.engine.reverse({
            originalDocumentId: sale.id,
            reversalDocumentId: rev.id,
            userId: w.userId,
          }),
        ),
        'ALREADY_REVERSED',
      );
    });

    it('reversing a receipt works while untouched, and fails once a roll or layer was used', async () => {
      const fabricItem = await w.item('fabric');
      const accItem = await w.item('accessory');
      const rd = await w.doc('RECEIPT');
      const [roll] = await rolls(fabricItem.id, [40], { doc: rd.id });
      await qty(accItem.id, 10, 5, { doc: rd.id });
      const saleDoc = await w.doc('TRANSFER');
      await h.tx(() =>
        h.engine.consumeRoll({
          documentId: saleDoc.id,
          userId: w.userId,
          rollId: roll.id,
          type: 'SALE',
        }),
      );
      const snap = await snapshot(raw, [fab.id, acc.id]);
      const body = await expectRejected(
        h.tx(() =>
          w
            .doc('REVERSAL')
            .then((rev) =>
              h.engine.reverse({
                originalDocumentId: rd.id,
                reversalDocumentId: rev.id,
                userId: w.userId,
              }),
            ),
        ),
        'REVERSE_BLOCKED',
      );
      expect(body.message).toContain('اتباع');
      expect(await snapshot(raw, [fab.id, acc.id])).toEqual(snap);

      const fresh = await w.doc('RECEIPT');
      const [r2] = await rolls(fabricItem.id, [15], { doc: fresh.id });
      const accItem2 = await w.item('accessory');
      await qty(accItem2.id, 6, 5, { doc: fresh.id });
      await take(accItem2.id, 3); // the layer of this receipt is now partly used
      await expectRejected(
        h.tx(() =>
          w
            .doc('REVERSAL')
            .then((rev) =>
              h.engine.reverse({
                originalDocumentId: fresh.id,
                reversalDocumentId: rev.id,
                userId: w.userId,
              }),
            ),
        ),
        'REVERSE_BLOCKED',
      );

      const clean = await w.doc('RECEIPT');
      const [r3] = await rolls(fabricItem.id, [12], { doc: clean.id });
      const rev = await w.doc('REVERSAL');
      await h.tx(() =>
        h.engine.reverse({
          originalDocumentId: clean.id,
          reversalDocumentId: rev.id,
          userId: w.userId,
        }),
      );
      const gone = await raw.roll.findUniqueOrThrow({ where: { id: r3.id } });
      expect(Number(gone.remainingLength)).toBe(0);
      expect(gone.status).toBe('EMPTY');
      expect(r2.id).toBeTruthy();
      expect(
        (await h.integrity.check(fab.id)).differences.filter((x) => x.itemId === fabricItem.id),
      ).toEqual([]);
    });

    it('transfers cannot be reversed', async () => {
      const item = await w.item('accessory');
      await qty(item.id, 5, 1);
      const d = await w.doc('TRANSFER');
      await h.tx(() =>
        h.engine.startTransit({
          documentId: d.id,
          userId: w.userId,
          items: [{ itemId: item.id, warehouseId: acc.id, qty: 2 }],
        }),
      );
      await expectRejected(
        h.tx(() =>
          w
            .doc('REVERSAL')
            .then((rev) =>
              h.engine.reverse({
                originalDocumentId: d.id,
                reversalDocumentId: rev.id,
                userId: w.userId,
              }),
            ),
        ),
        'REVERSE_UNSUPPORTED',
      );
    });
  });

  describe('customer material', () => {
    it('stays separate from company stock in balances, layers and rolls', async () => {
      const cm = await w.warehouse('CUSTOMER_MATERIAL');
      const customer = await w.customer();
      const fabricItem = await w.item('fabric');
      const accItem = await w.item('accessory');
      await rolls(fabricItem.id, [30], { wh: cm.id, owner: customer.id });
      const [company] = await rolls(fabricItem.id, [30]);
      await qty(accItem.id, 10, 5);
      await qty(accItem.id, 4, null, { wh: cm.id, owner: customer.id });
      expect(await balance(fabricItem.id, cm.id, customer.id)).toBe(30);
      expect(await balance(fabricItem.id, fab.id)).toBe(30);
      // Company stock cannot be taken from the customer's balance or the other way round.
      await expectRejected(
        take(accItem.id, 6, { wh: cm.id, owner: customer.id }),
        'INSUFFICIENT_STOCK',
      );
      await expectRejected(take(accItem.id, 11), 'INSUFFICIENT_STOCK');
      const d = await w.doc();
      await expectRejected(
        h.tx(() =>
          h.engine.consumeRoll({
            documentId: d.id,
            userId: w.userId,
            rollId: company.id,
            type: 'SALE',
            expectOwnerCustomerId: customer.id,
          }),
        ),
        'OWNER_MISMATCH',
      );
      // Placement: company stock never goes into a customer-material warehouse, customer material never into a plain one.
      await expectRejected(rolls(fabricItem.id, [5], { wh: cm.id }), 'CUSTOMER_MATERIAL_PLACEMENT');
      await expectRejected(
        rolls(fabricItem.id, [5], { owner: customer.id }),
        'CUSTOMER_MATERIAL_PLACEMENT',
      );
      // Customer layers are their own layers.
      const layers = await raw.costLayer.findMany({ where: { itemId: accItem.id } });
      expect(layers.filter((l) => l.ownerCustomerId === customer.id)).toHaveLength(1);
      expect(
        (await h.integrity.check(cm.id)).differences.filter(
          (x) => x.itemId === accItem.id || x.itemId === fabricItem.id,
        ),
      ).toEqual([]);
    });
  });

  describe('warehouse kind and live date', () => {
    it('kind: fabric into a fabric warehouse passes, into an accessory warehouse fails', async () => {
      const item = await w.item('fabric');
      await rolls(item.id, [10]);
      await expectRejected(rolls(item.id, [10], { wh: acc.id }), 'WAREHOUSE_KIND_MISMATCH');
      const acItem = await w.item('accessory');
      await qty(acItem.id, 3, 1);
      await expectRejected(qty(acItem.id, 3, 1, { wh: fab.id }), 'WAREHOUSE_KIND_MISMATCH');
      const fin = await w.item('finished');
      const finWh = await w.warehouse('FINISHED');
      await qty(fin.id, 2, 100, { wh: finWh.id });
      await expectRejected(qty(fin.id, 2, 100, { wh: acc.id }), 'WAREHOUSE_KIND_MISMATCH');
    });

    it('live date: normal documents post only after liveFrom, opening balances only before it', async () => {
      const item = await w.item('accessory');
      const future = await w.warehouse('ACCESSORY', new Date(Date.now() + 86_400_000), 'F');
      const notLive = await w.warehouse('ACCESSORY', null, 'G');
      await expectRejected(qty(item.id, 1, 1, { wh: future.id }), 'WAREHOUSE_NOT_LIVE');
      await expectRejected(qty(item.id, 1, 1, { wh: notLive.id }), 'WAREHOUSE_NOT_LIVE');
      await qty(item.id, 1, 1); // live since 2020
      const opening = (wh: string, postedAt: Date | null) =>
        w.doc('OPENING_BALANCE', postedAt).then((d) => qty(item.id, 5, 1, { wh, doc: d.id }));
      await opening(future.id, null); // before liveFrom: fine
      await opening(notLive.id, null); // null liveFrom: fine
      await expectRejected(opening(acc.id, null), 'OPENING_AFTER_LIVE'); // acc went live in 2020
      // The posting instant is the document's postedAt: a normal document dated after liveFrom posts.
      const dated = await w.doc('RECEIPT', new Date(Date.now() + 2 * 86_400_000));
      await qty(item.id, 1, 1, { wh: future.id, doc: dated.id });
    });
  });

  it('setCost changes the cost of the rolls and layers of a receipt', async () => {
    const fabricItem = await w.item('fabric');
    const accItem = await w.item('accessory');
    const d = await w.doc();
    await rolls(fabricItem.id, [10, 20], { doc: d.id });
    await qty(accItem.id, 5, null, { doc: d.id });
    const res = await h.tx(() =>
      h.engine.setCost({
        receiptDocumentId: d.id,
        userId: w.userId,
        costs: [
          { itemId: fabricItem.id, unitCostEgp: 33.5 },
          { itemId: accItem.id, unitCostEgp: 2 },
        ],
      }),
    );
    expect(res).toEqual({ rollsUpdated: 2, layersUpdated: 1 });
    expect(
      (await raw.roll.findMany({ where: { receiptDocumentId: d.id } })).map((r) =>
        Number(r.unitCostEgp),
      ),
    ).toEqual([33.5, 33.5]);
    expect(
      Number((await raw.costLayer.findFirstOrThrow({ where: { itemId: accItem.id } })).unitCostEgp),
    ).toBe(2);
  });

  it('markRemnant sets and clears the flag and audits it', async () => {
    const item = await w.item('fabric');
    const [roll] = await rolls(item.id, [9]);
    const on = await h.tx(() =>
      h.engine.markRemnant({ rollId: roll.id, on: true, userId: w.userId }),
    );
    expect(on).toMatchObject({ isRemnant: true, remnantById: w.userId });
    expect(on.remnantAt).toBeTruthy();
    const audit = await raw.auditLog.findFirstOrThrow({
      where: { entityId: roll.id, action: 'stock.mark_remnant' },
    });
    expect(audit.after).toMatchObject({ isRemnant: true });
    const off = await h.tx(() =>
      h.engine.markRemnant({ rollId: roll.id, on: false, userId: w.userId }),
    );
    expect(off).toMatchObject({ isRemnant: false, remnantAt: null });
  });

  it('every engine call writes one audit row', async () => {
    const item = await w.item('accessory');
    const before = await raw.auditLog.count({ where: { result: 'SUCCESS' } });
    await qty(item.id, 5, 1);
    await take(item.id, 2);
    expect((await raw.auditLog.count({ where: { result: 'SUCCESS' } })) - before).toBe(2);
  });
});
