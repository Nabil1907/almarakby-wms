import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

export type AccountSide = 'suppliers' | 'customers';

export interface AccountEntry {
  partyId: string;
  /** The receipt, return, invoice or payment behind the line. */
  id: string;
  kind: 'RECEIPT' | 'SUPPLIER_RETURN' | 'INVOICE' | 'CUSTOMER_RETURN' | 'PAYMENT' | 'REFUND';
  at: Date;
  factoryId: string;
  factoryCode: string;
  factoryAr: string;
  factoryEn: string;
  year: number | null;
  number: number | null;
  reference: string | null;
  note: string | null;
  method: string | null;
  currencyCode: string;
  exchangeRate: Prisma.Decimal;
  /** Above zero makes the balance larger, below zero smaller; null while the goods have no price. */
  amount: Prisma.Decimal | null;
}

const FACTORY = Prisma.sql`f.id AS "factoryId", f.code AS "factoryCode", f.name_ar AS "factoryAr", f.name_en AS "factoryEn"`;

/** What is owed on each side: the company to its suppliers, the customers to the company. */
@Injectable()
export class AccountRepository extends BaseRepository {
  /**
   * Every line of these factories, of one party or of all, oldest first. A payment has a day and no hour, so
   * within a day the goods come first and the money after them.
   */
  findEntries(
    side: AccountSide,
    factoryIds: 'ALL' | string[],
    partyId?: string,
  ): Promise<AccountEntry[]> {
    if (factoryIds !== 'ALL' && factoryIds.length === 0) return Promise.resolve([]);
    const lines = side === 'suppliers' ? this.supplierLines() : this.customerLines();
    return this.db.$queryRaw<AccountEntry[]>`
      SELECT * FROM (${lines} UNION ALL ${this.payments(side)}) e
       WHERE TRUE
         ${partyId ? Prisma.sql`AND e."partyId" = ${partyId}::uuid` : Prisma.empty}
         ${factoryIds === 'ALL' ? Prisma.empty : Prisma.sql`AND e."factoryId"::text IN (${Prisma.join(factoryIds)})`}
       ORDER BY (e."at" AT TIME ZONE 'Africa/Cairo')::date, e."kind" IN ('PAYMENT', 'REFUND'), e."at", e."kind", e."id"`;
  }

  private payments(side: AccountSide) {
    const party = Prisma.raw(side === 'suppliers' ? 'p.supplier_id' : 'p.customer_id');
    return Prisma.sql`
      SELECT ${party} AS "partyId", p.id, p.kind, p.paid_on::timestamptz AS "at",
             ${FACTORY}, NULL::int AS "year", NULL::int AS "number",
             p.reference, p.note, p.method, p.currency_code AS "currencyCode", p.exchange_rate AS "exchangeRate",
             CASE p.kind WHEN 'PAYMENT' THEN -p.amount ELSE p.amount END AS "amount"
        FROM account_payments p JOIN factories f ON f.id = p.factory_id
       WHERE ${party} IS NOT NULL AND p.cancelled_at IS NULL`;
  }

  /**
   * A receipt is owed at its price for what really arrived, without shipping and customs (others are paid
   * those). A return takes off what its goods were bought for: by the roll's or layer's own receipt, or by the
   * receipt named on the return when the goods had been moved since.
   */
  private supplierLines() {
    return Prisma.sql`
      SELECT d.supplier_id AS "partyId", d.id, 'RECEIPT' AS "kind", COALESCE(d.confirmed_at, d.posted_at, d.created_at) AS "at",
             ${FACTORY}, d.year, d.number, d.supplier_invoice_no AS "reference", NULL::text AS "note", NULL::text AS "method",
             COALESCE(rp.currency_code, 'EGP') AS "currencyCode", COALESCE(rp.exchange_rate, 1) AS "exchangeRate",
             CASE WHEN rp.id IS NULL THEN NULL ELSE ROUND(COALESCE((
               SELECT SUM(pl.unit_price_purchase_unit * got.qty / b.purchase_factor)
                 FROM document_lines l
                 JOIN items i ON i.id = l.item_id JOIN item_bases b ON b.id = i.base_id
                 JOIN receipt_price_lines pl ON pl.receipt_price_id = rp.id AND pl.item_id = l.item_id
                 CROSS JOIN LATERAL (
                   SELECT COALESCE(SUM(COALESCE(r.original_length, lr.actual_length)), l.qty_actual, 0) AS qty
                     FROM document_line_rolls lr LEFT JOIN rolls r ON r.id = lr.roll_id WHERE lr.line_id = l.id
                 ) got
                WHERE l.document_id = d.id), 0), 2) END AS "amount"
        FROM documents d JOIN factories f ON f.id = d.factory_id LEFT JOIN receipt_prices rp ON rp.document_id = d.id
       WHERE d.type = 'RECEIPT' AND d.status IN ('POSTED', 'SHORTAGE_PENDING', 'CLOSED')
         AND d.supplier_id IS NOT NULL AND d.customer_id IS NULL
      UNION ALL
      SELECT d.supplier_id, d.id, 'SUPPLIER_RETURN', COALESCE(d.posted_at, d.created_at),
             ${FACTORY}, d.year, d.number, NULL, d.notes, NULL,
             COALESCE(rp.currency_code, 'EGP'), COALESCE(rp.exchange_rate, 1),
             -- One line without a price leaves its whole group without one.
             CASE WHEN BOOL_AND(pl.id IS NOT NULL) THEN ROUND(SUM(m.qty * pl.unit_price_purchase_unit / b.purchase_factor), 2) END
        FROM documents d JOIN factories f ON f.id = d.factory_id
        JOIN stock_movements m ON m.document_id = d.id
        JOIN items i ON i.id = m.item_id JOIN item_bases b ON b.id = i.base_id
        LEFT JOIN rolls r ON r.id = m.roll_id LEFT JOIN rolls o ON o.id = r.origin_roll_id
        LEFT JOIN cost_layers cl ON cl.id = m.cost_layer_id
        LEFT JOIN receipt_prices own ON own.document_id = COALESCE(r.receipt_document_id, o.receipt_document_id, cl.source_document_id)
        LEFT JOIN receipt_prices rp ON rp.id = COALESCE(own.id, (SELECT x.id FROM receipt_prices x WHERE x.document_id = d.related_document_id))
        LEFT JOIN receipt_price_lines pl ON pl.receipt_price_id = rp.id AND pl.item_id = m.item_id
       WHERE d.type = 'SUPPLIER_RETURN' AND d.status = 'POSTED' AND d.supplier_id IS NOT NULL AND d.customer_id IS NULL
       GROUP BY d.id, f.id, rp.currency_code, rp.exchange_rate`;
  }

  /**
   * An invoice is owed in full. What the customer brought back is credited at the price of the invoice of the
   * goods it was sold with; the invoice itself never changes. Goods that were not invoiced have no price yet.
   */
  private customerLines() {
    return Prisma.sql`
      SELECT inv.customer_id AS "partyId", inv.id, 'INVOICE' AS "kind", inv.date AS "at",
             ${FACTORY}, inv.year, inv.number, NULL::text AS "reference", NULL::text AS "note", NULL::text AS "method",
             'EGP' AS "currencyCode", 1::numeric AS "exchangeRate",
             (SELECT SUM(l.line_total) FROM sales_invoice_lines l WHERE l.sales_invoice_id = inv.id) AS "amount"
        FROM sales_invoices inv JOIN documents issue ON issue.id = inv.issue_document_id JOIN factories f ON f.id = issue.factory_id
       WHERE inv.status <> 'CANCELLED'
      UNION ALL
      SELECT d.customer_id, d.id, 'CUSTOMER_RETURN', COALESCE(d.posted_at, d.created_at),
             ${FACTORY}, d.year, d.number, NULL, d.notes, NULL, 'EGP', 1,
             CASE WHEN BOOL_AND(sold.price IS NOT NULL) THEN -ROUND(SUM(m.qty * sold.price), 2) END
        FROM documents d JOIN factories f ON f.id = d.factory_id
        JOIN stock_movements m ON m.document_id = d.id AND m.movement_type = 'RETURN_IN'
        JOIN items i ON i.id = m.item_id
        LEFT JOIN document_lines line ON line.id = m.document_line_id
        LEFT JOIN document_lines source ON source.id = line.source_line_id
        LEFT JOIN LATERAL (
          SELECT SUM(l.line_total) / NULLIF(SUM(COALESCE(l.pieces, l.qty)), 0) AS price
            FROM sales_invoices inv JOIN sales_invoice_lines l ON l.sales_invoice_id = inv.id
           WHERE inv.issue_document_id = source.document_id AND inv.status <> 'CANCELLED'
             AND l.item_id IN (i.id, i.parent_item_id)
        ) sold ON TRUE
       WHERE d.type = 'CUSTOMER_RETURN' AND d.status = 'POSTED' AND d.customer_id IS NOT NULL
       GROUP BY d.id, f.id`;
  }

  findParties(side: AccountSide) {
    const args = {
      select: { id: true, nameAr: true, nameEn: true, searchText: true },
      orderBy: { nameAr: 'asc' as const },
    };
    return side === 'suppliers'
      ? this.db.supplier.findMany(args)
      : this.db.customer.findMany({ ...args, where: { isSystemUnknownOwner: false } });
  }

  findPayment(id: string) {
    return this.db.accountPayment.findUnique({ where: { id } });
  }

  findCancelled(side: AccountSide, factoryIds: 'ALL' | string[], partyId: string) {
    return this.db.accountPayment.findMany({
      where: {
        ...(side === 'suppliers' ? { supplierId: partyId } : { customerId: partyId }),
        ...(factoryIds === 'ALL' ? {} : { factoryId: { in: factoryIds } }),
        cancelledAt: { not: null },
      },
      include: { cancelledBy: { select: { fullNameAr: true, fullNameEn: true } } },
      orderBy: { cancelledAt: 'desc' },
    });
  }

  createPayment(data: Prisma.AccountPaymentUncheckedCreateInput) {
    return this.db.accountPayment.create({ data });
  }

  /** False when somebody cancelled it first. */
  async cancelPayment(id: string, cancelledById: string, cancelReason: string): Promise<boolean> {
    const { count } = await this.db.accountPayment.updateMany({
      where: { id, cancelledAt: null },
      data: { cancelledAt: new Date(), cancelledById, cancelReason },
    });
    return count === 1;
  }
}
