import { ConflictException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { Harness, harness, stockWorld } from './stock-helpers';

/** Small seeded PRNG: a failing run prints its seed and can be replayed. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('stock integrity (e2e)', () => {
  let h: Harness;
  let w: Awaited<ReturnType<typeof stockWorld>>;
  const raw = new PrismaClient();

  beforeAll(async () => {
    h = await harness();
    w = await stockWorld(raw);
  });
  afterAll(async () => {
    await h.app.close();
    await raw.$disconnect();
  });

  it('500 random receives, consumes, transits, adjustments and reversals leave no differences', async () => {
    const seed = Number(process.env.STOCK_SEED ?? 20261207);
    const rnd = mulberry32(seed);
    const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
    const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];

    const [fa, fb, ca, cb, cm] = await Promise.all([
      w.warehouse('FABRIC', undefined, 'A'),
      w.warehouse('FABRIC', undefined, 'B'),
      w.warehouse('ACCESSORY', undefined, 'A'),
      w.warehouse('ACCESSORY', undefined, 'B'),
      w.warehouse('CUSTOMER_MATERIAL'),
    ]);
    const customer = await w.customer();
    const fabricItems = [await w.item('fabric'), await w.item('fabric'), await w.item('fabric')];
    const accItems = [
      await w.item('accessory'),
      await w.item('accessory'),
      await w.item('accessory'),
    ];
    const whIds = [fa.id, fb.id, ca.id, cb.id, cm.id];
    const myItems = new Set([...fabricItems, ...accItems].map((i) => i.id));

    const docs: string[] = [];
    const transits: { docId: string; kind: 'fabric' | 'acc'; itemId?: string }[] = [];
    const reversible: string[] = [];
    let ok = 0;
    let rejected = 0;

    const openRolls = () =>
      raw.roll.findMany({
        where: { warehouseId: { in: whIds }, status: 'AVAILABLE' },
        select: { id: true, remainingLength: true, ownerCustomerId: true, warehouseId: true },
      });
    const newDoc = async (type: 'RECEIPT' | 'COUNT' | 'TRANSFER' = 'RECEIPT') => {
      const d = await w.doc(type);
      docs.push(d.id);
      return d.id;
    };
    const money = (max: number) => Math.round(rnd() * max * 100) / 100;

    for (let step = 0; step < 500; step++) {
      const op = rnd();
      try {
        if (op < 0.14) {
          const toCm = rnd() < 0.2;
          const doc = await newDoc();
          await h.tx(() =>
            h.engine.receiveRolls({
              documentId: doc,
              userId: w.userId,
              warehouseId: toCm ? cm.id : pick([fa, fb]).id,
              itemId: pick(fabricItems).id,
              ownerCustomerId: toCm ? customer.id : null,
              rolls: Array.from({ length: int(1, 3) }, () => ({
                lot: `L${int(1, 5)}`,
                actualLength: int(5, 8000) / 100,
                unitCostEgp: rnd() < 0.7 ? money(90) : null,
              })),
            }),
          );
        } else if (op < 0.28) {
          const toCm = rnd() < 0.2;
          const doc = await newDoc();
          await h.tx(() =>
            h.engine.receiveQty({
              documentId: doc,
              userId: w.userId,
              warehouseId: toCm ? cm.id : pick([ca, cb]).id,
              itemId: pick(accItems).id,
              ownerCustomerId: toCm ? customer.id : null,
              qty: int(1, 100),
              unitCostEgp: rnd() < 0.7 ? money(40) : null,
            }),
          );
        } else if (op < 0.42) {
          const rolls = await openRolls();
          if (rolls.length === 0) continue;
          const r = pick(rolls);
          const doc = await newDoc('TRANSFER');
          const whole = rnd() < 0.5;
          await h.tx(() =>
            h.engine.consumeRoll({
              documentId: doc,
              userId: w.userId,
              rollId: r.id,
              length: whole
                ? undefined
                : Math.max(0.01, Math.round(Number(r.remainingLength) * rnd() * 100) / 100),
              type: pick(['SALE', 'ISSUE_TO_WIP', 'SCRAP'] as const),
            }),
          );
          reversible.push(doc);
        } else if (op < 0.56) {
          const doc = await newDoc('TRANSFER');
          const cmPick = rnd() < 0.2;
          await h.tx(() =>
            h.engine.consumeQty({
              documentId: doc,
              userId: w.userId,
              warehouseId: cmPick ? cm.id : pick([ca, cb]).id,
              itemId: pick(accItems).id,
              ownerCustomerId: cmPick ? customer.id : null,
              qty: int(1, 35),
              type: pick(['SALE', 'ISSUE_TO_WIP', 'SCRAP'] as const),
            }),
          );
          reversible.push(doc);
        } else if (op < 0.66) {
          const doc = await newDoc('TRANSFER');
          if (rnd() < 0.5) {
            const rolls = (await openRolls()).filter((r) => !r.ownerCustomerId);
            if (rolls.length === 0) continue;
            await h.tx(() =>
              h.engine.startTransit({
                documentId: doc,
                userId: w.userId,
                rollIds: [...new Set([pick(rolls).id, pick(rolls).id])],
              }),
            );
            transits.push({ docId: doc, kind: 'fabric' });
          } else {
            const itemId = pick(accItems).id;
            await h.tx(() =>
              h.engine.startTransit({
                documentId: doc,
                userId: w.userId,
                items: [{ itemId, warehouseId: pick([ca, cb]).id, qty: int(1, 25) }],
              }),
            );
            transits.push({ docId: doc, kind: 'acc', itemId });
          }
        } else if (op < 0.76) {
          if (transits.length === 0) continue;
          const t = transits.splice(int(0, transits.length - 1), 1)[0];
          if (t.kind === 'fabric') {
            const sent = await raw.stockMovement.findMany({
              where: { documentId: t.docId, movementType: 'TRANSFER_OUT' },
            });
            const ids = sent
              .map((m) => ({ rollId: m.rollId!, len: Math.abs(Number(m.qty)) }))
              .filter(() => rnd() < 0.85);
            await h.tx(() =>
              h.engine.endTransit({
                documentId: t.docId,
                toWarehouseId: pick([fa, fb]).id,
                userId: w.userId,
                received: {
                  rolls: ids.map((x) => ({
                    rollId: x.rollId,
                    receivedLength:
                      rnd() < 0.3 ? Math.max(0.01, Math.round(x.len * 0.9 * 100) / 100) : undefined,
                  })),
                },
              }),
            );
          } else {
            const lots = await raw.transitLot.findMany({ where: { documentId: t.docId } });
            const total = lots.reduce((s, l) => s + Number(l.qtyRemaining), 0);
            await h.tx(() =>
              h.engine.endTransit({
                documentId: t.docId,
                toWarehouseId: pick([ca, cb]).id,
                userId: w.userId,
                received: {
                  items: [
                    {
                      itemId: t.itemId!,
                      qty: Math.max(1, Math.floor(total * (rnd() < 0.7 ? 1 : 0.6))),
                    },
                  ],
                },
              }),
            );
          }
        } else if (op < 0.86) {
          const doc = await newDoc('COUNT');
          if (rnd() < 0.5) {
            const rolls = (await openRolls()).filter(
              (r) => r.warehouseId === fa.id || r.warehouseId === fb.id,
            );
            if (rolls.length === 0) continue;
            const r = pick(rolls);
            if (rnd() < 0.25)
              await h.tx(() =>
                h.engine.adjust({
                  documentId: doc,
                  userId: w.userId,
                  warehouseId: r.warehouseId,
                  lostRollIds: [r.id],
                }),
              );
            else
              await h.tx(() =>
                h.engine.adjust({
                  documentId: doc,
                  userId: w.userId,
                  warehouseId: r.warehouseId,
                  rolls: [
                    {
                      rollId: r.id,
                      countedLength:
                        Math.round(Number(r.remainingLength) * (0.5 + rnd()) * 100) / 100 || 1,
                    },
                  ],
                }),
              );
          } else {
            const wh = pick([ca, cb]);
            await h.tx(() =>
              h.engine.adjust({
                documentId: doc,
                userId: w.userId,
                warehouseId: wh.id,
                items: [{ itemId: pick(accItems).id, countedQty: int(0, 90) }],
              }),
            );
          }
        } else if (op < 0.92) {
          const rolls = await openRolls();
          if (rolls.length === 0) continue;
          await h.tx(() =>
            h.engine.markRemnant({ rollId: pick(rolls).id, on: rnd() < 0.7, userId: w.userId }),
          );
        } else {
          if (reversible.length === 0) continue;
          const original = reversible.splice(int(0, reversible.length - 1), 1)[0];
          const rev = await w.doc('REVERSAL');
          docs.push(rev.id);
          await h.tx(() =>
            h.engine.reverse({
              originalDocumentId: original,
              reversalDocumentId: rev.id,
              userId: w.userId,
            }),
          );
        }
        ok++;
      } catch (e) {
        if (!(e instanceof ConflictException))
          throw new Error(`seed ${seed}, step ${step}: ${String(e)}`);
        rejected++;
      }
    }
    // The run must have actually exercised the engine, not been all rejections.
    expect(ok).toBeGreaterThan(250);
    expect(rejected).toBeLessThan(250);

    for (const id of whIds) {
      const res = await h.integrity.check(id);
      expect({
        seed,
        warehouse: id,
        differences: res.differences.filter((d) => myItems.has(d.itemId)),
      }).toEqual({ seed, warehouse: id, differences: [] });
    }
    const global = await h.integrity.check();
    expect(
      global.differences.filter(
        (d) => d.kind === 'TRANSIT' && d.documentId && docs.includes(d.documentId),
      ),
    ).toEqual([]);
    const balances = await raw.stockBalance.findMany({ where: { warehouseId: { in: whIds } } });
    expect(balances.every((b) => Number(b.qty) >= 0)).toBe(true);
  }, 300_000);

  describe('detecting tampering', () => {
    it('a balance changed directly in the database is reported, exactly that item', async () => {
      const wh = await w.warehouse('ACCESSORY', undefined, 'T');
      const a = await w.item('accessory');
      const b = await w.item('accessory');
      const doc = await w.doc();
      await h.tx(async () => {
        await h.engine.receiveQty({
          documentId: doc.id,
          userId: w.userId,
          warehouseId: wh.id,
          itemId: a.id,
          qty: 10,
          unitCostEgp: 1,
        });
        await h.engine.receiveQty({
          documentId: doc.id,
          userId: w.userId,
          warehouseId: wh.id,
          itemId: b.id,
          qty: 10,
          unitCostEgp: 1,
        });
      });
      expect((await h.integrity.check(wh.id)).ok).toBe(true);
      await raw.$executeRaw`UPDATE stock_balances SET qty = qty + 1 WHERE item_id = ${a.id}::uuid AND warehouse_id = ${wh.id}::uuid`;
      const res = await h.integrity.check(wh.id);
      expect(res.ok).toBe(false);
      expect(res.differences).toEqual([
        expect.objectContaining({
          kind: 'BALANCE',
          itemId: a.id,
          warehouseId: wh.id,
          stored: '11',
          expected: '10',
        }),
      ]);
      await raw.$executeRaw`UPDATE stock_balances SET qty = qty - 1 WHERE item_id = ${a.id}::uuid AND warehouse_id = ${wh.id}::uuid`;
      expect((await h.integrity.check(wh.id)).ok).toBe(true);
    });

    it('a roll length and a layer quantity changed directly are reported too', async () => {
      const wh = await w.warehouse('FABRIC', undefined, 'U');
      const fab = await w.item('fabric');
      const acc = await w.item('accessory');
      const accWh = await w.warehouse('ACCESSORY', undefined, 'U');
      const doc = await w.doc();
      const [roll] = await h.tx(() =>
        h.engine.receiveRolls({
          documentId: doc.id,
          userId: w.userId,
          warehouseId: wh.id,
          itemId: fab.id,
          rolls: [{ actualLength: 20 }],
        }),
      );
      const { layer } = await h.tx(() =>
        h.engine.receiveQty({
          documentId: doc.id,
          userId: w.userId,
          warehouseId: accWh.id,
          itemId: acc.id,
          qty: 8,
          unitCostEgp: 2,
        }),
      );
      await raw.$executeRaw`UPDATE rolls SET remaining_length = 19 WHERE id = ${roll.id}::uuid`;
      await raw.$executeRaw`UPDATE cost_layers SET qty_remaining = 7 WHERE id = ${layer.id}::uuid`;
      expect((await h.integrity.check(wh.id)).differences).toEqual([
        expect.objectContaining({ kind: 'ROLL', rollId: roll.id, stored: '19', expected: '20' }),
      ]);
      expect((await h.integrity.check(accWh.id)).differences).toEqual([
        expect.objectContaining({ kind: 'LAYER', layerId: layer.id, stored: '7', expected: '8' }),
      ]);
      await raw.$executeRaw`UPDATE rolls SET remaining_length = 20 WHERE id = ${roll.id}::uuid`;
      await raw.$executeRaw`UPDATE cost_layers SET qty_remaining = 8 WHERE id = ${layer.id}::uuid`;
    });

    it('(0.4) a balance or layer row with no movement behind it is reported as a difference', async () => {
      const wh = await w.warehouse('ACCESSORY', undefined, 'W');
      const item = await w.item('accessory');
      const doc = await w.doc();

      // A balance row that was never produced by a movement (inserted directly, as a bug or a bad migration would).
      await raw.stockBalance.create({ data: { itemId: item.id, warehouseId: wh.id, qty: 5 } });
      let res = await h.integrity.check(wh.id);
      expect(res.differences).toContainEqual(
        expect.objectContaining({
          kind: 'BALANCE',
          itemId: item.id,
          warehouseId: wh.id,
          stored: '5',
          expected: '0',
        }),
      );
      await raw.stockBalance.deleteMany({ where: { itemId: item.id, warehouseId: wh.id } });
      expect((await h.integrity.check(wh.id)).ok).toBe(true);

      // A cost layer with no stock_movements pointing at it.
      const layer = await raw.costLayer.create({
        data: {
          itemId: item.id,
          warehouseId: wh.id,
          sourceDocumentId: doc.id,
          qtyIn: 3,
          qtyRemaining: 3,
          unitCostEgp: 1,
        },
      });
      res = await h.integrity.check(wh.id);
      expect(res.differences).toContainEqual(
        expect.objectContaining({ kind: 'LAYER', layerId: layer.id, stored: '3', expected: '0' }),
      );
      // cost_layers is append-only (no DELETE); qty_remaining is one of the few columns allowed to change.
      await raw.costLayer.update({ where: { id: layer.id }, data: { qtyRemaining: 0 } });
      expect((await h.integrity.check(wh.id)).ok).toBe(true);
    });

    it('the nightly processor writes an audit row and notifies everyone with stock.integrity', async () => {
      const wh = await w.warehouse('ACCESSORY', undefined, 'N');
      const item = await w.item('accessory');
      const doc = await w.doc();
      await h.tx(() =>
        h.engine.receiveQty({
          documentId: doc.id,
          userId: w.userId,
          warehouseId: wh.id,
          itemId: item.id,
          qty: 5,
          unitCostEgp: 1,
        }),
      );
      const admin = await raw.user.findUniqueOrThrow({ where: { username: 'admin' } });
      const notified = async () =>
        raw.notification.count({ where: { type: 'stock.integrity_failed', userId: admin.id } });
      const audits = async () =>
        raw.auditLog.count({ where: { action: 'stock.integrity_failed' } });
      const [n0, a0] = [await notified(), await audits()];

      expect(
        (await h.integrity.runNightly()).differences.filter((d) => d.itemId === item.id),
      ).toEqual([]);
      await raw.$executeRaw`UPDATE stock_balances SET qty = 99 WHERE item_id = ${item.id}::uuid AND warehouse_id = ${wh.id}::uuid`;
      const res = await h.integrity.runNightly();
      expect(res.differences.filter((d) => d.itemId === item.id)).toHaveLength(1);
      expect(await audits()).toBe(a0 + 1);
      expect(await notified()).toBe(n0 + 1);
      const note = await raw.notification.findFirstOrThrow({
        where: { type: 'stock.integrity_failed', userId: admin.id },
        orderBy: { createdAt: 'desc' },
      });
      expect(note).toMatchObject({ channel: 'IN_APP' });
      await raw.$executeRaw`UPDATE stock_balances SET qty = 5 WHERE item_id = ${item.id}::uuid AND warehouse_id = ${wh.id}::uuid`;
    });
  });

  describe('POST /stock/integrity/check', () => {
    it('needs stock.integrity and has no fix endpoint', async () => {
      const { http, login } = await import('./helpers');
      const admin = await login(h.app, 'admin');
      const gamal = await login(h.app, 'gamal');
      await http(h.app).post('/stock/integrity/check').set(gamal.auth).send({}).expect(403);
      const res = await http(h.app)
        .post('/stock/integrity/check')
        .set(admin.auth)
        .send({})
        .expect(200);
      expect(res.body).toMatchObject({ ok: expect.any(Boolean), differences: expect.any(Array) });
      await http(h.app).post('/stock/integrity/fix').set(admin.auth).send({}).expect(404);
    });
  });

  it('the database refuses what the engine would refuse: negative balances and deleting layers', async () => {
    const wh = await w.warehouse('ACCESSORY', undefined, 'V');
    const item = await w.item('accessory');
    const doc = await w.doc();
    const { layer } = await h.tx(() =>
      h.engine.receiveQty({
        documentId: doc.id,
        userId: w.userId,
        warehouseId: wh.id,
        itemId: item.id,
        qty: 3,
        unitCostEgp: 1,
      }),
    );
    await expect(
      raw.$executeRaw`UPDATE stock_balances SET qty = -1 WHERE item_id = ${item.id}::uuid`,
    ).rejects.toThrow();
    await expect(
      raw.$executeRaw`DELETE FROM cost_layers WHERE id = ${layer.id}::uuid`,
    ).rejects.toThrow();
    await expect(
      raw.$executeRaw`UPDATE cost_layers SET qty_in = 99 WHERE id = ${layer.id}::uuid`,
    ).rejects.toThrow();
    await expect(
      raw.$executeRaw`UPDATE stock_movements SET qty = 1 WHERE document_id = ${doc.id}::uuid`,
    ).rejects.toThrow();
  });
});
