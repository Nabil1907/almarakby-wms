import { Injectable } from '@nestjs/common';
import type { DocumentType, Prisma } from '@prisma/client';
import { normalizeSearch, searchWhere } from '../../common/arabic-search';
import { BaseRepository } from '../../prisma/base.repository';
import { documentsIn, type VisibleScope } from '../rbac/visible-scope';
import type { GoodsNoteListQuery } from './goods-notes.dto';

const person = { select: { id: true, fullNameAr: true, fullNameEn: true } } as const;
const party = { select: { id: true, nameAr: true, nameEn: true } } as const;
const itemInclude = {
  base: { include: { category: true, stockUnit: true } },
  color: true,
  customer: party,
  design: true,
} as const;
/** Costs are read on their own (see `value`), so a roll here never carries its cost. */
const roll = {
  select: {
    id: true,
    code: true,
    lot: true,
    originalLength: true,
    remainingLength: true,
    lengthPending: true,
    ownerCustomer: party,
  },
} as const;

const detailInclude = {
  factory: true,
  warehouse: true,
  customer: party,
  relatedDocument: { include: { factory: true } },
  createdBy: person,
  lines: {
    orderBy: { lineNo: 'asc' as const },
    include: {
      item: { include: itemInclude },
      ownerCustomer: party,
      rolls: { include: { roll, sourceRoll: roll } },
    },
  },
  approvals: { orderBy: { createdAt: 'desc' as const }, take: 1, include: { decidedBy: person } },
} as const;
export type GoodsNote = Prisma.DocumentGetPayload<{ include: typeof detailInclude }>;

/** What a customer can bring back: finished goods, and company fabric that was sold. */
const SOLD: Prisma.DocumentWhereInput = {
  status: 'POSTED',
  OR: [
    { type: 'FINISHED_ISSUE' },
    {
      type: 'FABRIC_ISSUE',
      fabricIssueKind: 'SOLD',
      warehouse: { kind: { not: 'CUSTOMER_MATERIAL' } },
    },
  ],
};
/** Returns that count against what was sold: one that was refused does not. */
const LIVE = { in: ['PENDING_APPROVAL', 'POSTED'] };

/** Customer returns and scrap notes: the same paper, one coming in and one going out. */
@Injectable()
export class GoodsNoteRepository extends BaseRepository {
  async findPage(type: DocumentType, f: GoodsNoteListQuery, seen: VisibleScope, page: number) {
    const where: Prisma.DocumentWhereInput = {
      type,
      ...documentsIn(seen),
      ...(f.status ? { status: f.status } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.document.findMany({
        where,
        include: detailInclude,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 50,
        take: 50,
      }),
      this.db.document.count({ where }),
    ]);
    return { items, total };
  }

  findDetail(type: DocumentType, id: string): Promise<GoodsNote | null> {
    return this.db.document.findFirst({ where: { id, type }, include: detailInclude });
  }

  // ───────────────────────────── what was sold ─────────────────────────────

  /** The newest issues a customer may return from. A number in `q` is the issue's own number. */
  findSoldIssues(q: string | undefined, seen: VisibleScope) {
    const no = Number(/(\d+)\s*$/.exec(normalizeSearch(q))?.[1]);
    const customer = searchWhere(q);
    const search: Prisma.DocumentWhereInput[] = customer
      ? [
          { customer },
          { salesOrder: { customer } },
          ...(no > 0 && no < 2 ** 31 ? [{ number: no }] : []),
        ]
      : [];
    return this.db.document.findMany({
      where: { AND: [SOLD, documentsIn(seen), ...(search.length ? [{ OR: search }] : [])] },
      include: {
        factory: true,
        customer: party,
        salesOrder: { include: { customer: party } },
        invoice: { select: { year: true, number: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
  }

  findSoldIssue(id: string) {
    return this.db.document.findFirst({
      where: { AND: [{ id }, SOLD] },
      include: {
        factory: true,
        customer: party,
        salesOrder: { include: { customer: party } },
        lines: {
          orderBy: { lineNo: 'asc' },
          include: { item: { include: itemInclude }, rolls: { include: { roll } } },
        },
      },
    });
  }

  /** What already came back, or waits to, per issue line and sold roll (`line|roll`). */
  async findReturned(sourceLineIds: string[]) {
    const lines = await this.db.documentLine.findMany({
      where: {
        sourceLineId: { in: sourceLineIds },
        document: { type: 'CUSTOMER_RETURN', status: LIVE },
      },
      select: {
        sourceLineId: true,
        qtyActual: true,
        rolls: { select: { sourceRollId: true, actualLength: true } },
      },
    });
    return lines.flatMap((l) =>
      l.rolls.length
        ? l.rolls.map((r) => ({ key: `${l.sourceLineId}|${r.sourceRollId}`, qty: r.actualLength }))
        : [{ key: `${l.sourceLineId}|`, qty: l.qtyActual }],
    );
  }

  /** The cost layers an issue line took its goods from, and how much of each came back already. */
  async findSoldLayers(sourceLineId: string) {
    const sold = await this.db.stockMovement.findMany({
      where: { documentLineId: sourceLineId, movementType: 'SALE', costLayerId: { not: null } },
      select: { qty: true, costLayer: { select: { id: true, unitCostEgp: true } } },
      orderBy: { id: 'asc' },
    });
    const back = await this.db.costLayer.groupBy({
      by: ['originLayerId'],
      where: {
        originLayerId: { in: sold.map((m) => m.costLayer!.id) },
        sourceMovement: { documentLine: { sourceLineId } },
      },
      _sum: { qtyIn: true },
    });
    const returned = new Map(back.map((b) => [b.originLayerId!, b._sum.qtyIn]));
    return sold.map((m) => ({
      ...m.costLayer!,
      sold: m.qty.abs(),
      returned: returned.get(m.costLayer!.id) ?? null,
    }));
  }

  findRollCosts(rollIds: string[]) {
    return this.db.roll.findMany({
      where: { id: { in: rollIds } },
      select: { id: true, unitCostEgp: true, ownerCustomerId: true },
    });
  }

  /** Prices on the live invoice of an issue, by the item that was billed. */
  async findBilledPrices(issueDocumentId: string) {
    const inv = await this.db.salesInvoice.findFirst({
      where: { issueDocumentId, status: { not: 'CANCELLED' } },
      select: { lines: { select: { itemId: true, unitPrice: true } } },
    });
    return new Map(inv?.lines.map((l) => [l.itemId, l.unitPrice]) ?? []);
  }

  /**
   * What a posted note moved, at the cost of its roll or layer now: a ledger row keeps the cost it was written
   * with, which misses one that was entered later.
   */
  async findMovementCosts(documentId: string) {
    const cost = { select: { unitCostEgp: true } } as const;
    const rows = await this.db.stockMovement.findMany({
      where: { documentId },
      select: {
        qty: true,
        ownerCustomerId: true,
        roll: cost,
        costLayer: cost,
        sourcedLayer: cost,
      },
    });
    return rows.map(({ roll, costLayer, sourcedLayer, ...m }) => ({
      ...m,
      unitCostEgp: (roll ?? costLayer ?? sourcedLayer)?.unitCostEgp ?? null,
    }));
  }

  /** Whether goods of this issue came back, or wait to: then the issue itself cannot be reversed. */
  async hasLiveReturn(issueDocumentId: string): Promise<boolean> {
    return !!(await this.db.document.findFirst({
      where: { type: 'CUSTOMER_RETURN', relatedDocumentId: issueDocumentId, status: LIVE },
      select: { id: true },
    }));
  }
}
