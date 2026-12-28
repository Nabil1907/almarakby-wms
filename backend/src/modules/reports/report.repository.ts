import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import type { ReportKey } from './report-catalog';

/** What a report may read (already narrowed to the caller's scope) and how it is filtered. */
export interface ReportScope {
  warehouseIds: string[];
  /** For records that belong to a factory and not to a warehouse: series and invoices. */
  factoryIds: string[];
  /** Days in Cairo, `2026-12-23`, both included. */
  from?: string;
  to?: string;
  /** Normalized for `search_text`. */
  search?: string;
  idleDays: number;
}

/** Built from the board itself, so that its days and lateness follow the same rules. */
export type StoredReport = Exclude<ReportKey, 'series-in-production'>;
type WarehouseReport = Exclude<StoredReport, 'series' | 'sales' | 'craftsmen-output'>;

export type RawRow = Record<string, unknown>;

/** Beyond this a report is for Excel's own filters, not for a page. */
export const MAX_ROWS = 10_000;

const ids = (list: string[]) =>
  list.length ? Prisma.sql`(${Prisma.join(list.map((x) => Prisma.sql`${x}::uuid`))})` : null;

const ITEM = Prisma.sql`i.code AS "code",
  b.name_ar || ' ' || i.variant_name_ar AS "itemAr", b.name_en || ' ' || i.variant_name_en AS "itemEn"`;
const STOCK_UNIT = Prisma.sql`u.name_ar AS "unitAr", u.name_en AS "unitEn"`;
const OWNER = Prisma.sql`COALESCE(c.name_ar, 'الشركة') AS "ownerAr", COALESCE(c.name_en, c.name_ar, 'Company') AS "ownerEn"`;
const WAREHOUSE = Prisma.sql`w.id AS "warehouseId", w.name_ar AS "warehouseAr", w.name_en AS "warehouseEn"`;
const ITEM_JOINS = Prisma.sql`JOIN item_bases b ON b.id = i.base_id JOIN units u ON u.id = b.stock_unit_id`;

/** A craftsman's name the way `normalizeSearch` writes it; workers have no `search_text`. */
const WORKER_SEARCH = Prisma.sql`lower(translate(p.name, 'أإآةى', 'اااهي'))`;

/** The company's goods with their cost: open rolls and what is left of the cost layers. */
const COMPANY_VALUE = Prisma.sql`
  SELECT item_id, warehouse_id, remaining_length AS qty, unit_cost_egp AS cost, 1 AS roll
    FROM rolls WHERE owner_customer_id IS NULL AND status = 'AVAILABLE' AND remaining_length > 0
  UNION ALL
  SELECT item_id, warehouse_id, qty_remaining, unit_cost_egp, 0
    FROM cost_layers WHERE owner_customer_id IS NULL AND qty_remaining > 0`;

/** The read-only queries behind the reports. Nothing here decides who may see what: the scope comes in ready. */
@Injectable()
export class ReportRepository extends BaseRepository {
  async run(key: StoredReport, s: ReportScope): Promise<RawRow[]> {
    const warehouses = ids(s.warehouseIds);
    const factories = ids(s.factoryIds);
    const sql =
      key === 'series'
        ? factories && this.series(s, factories)
        : key === 'sales'
          ? factories && this.sales(s, factories)
          : key === 'craftsmen-output'
            ? factories && this.craftsmenOutput(s, factories)
            : warehouses && this.ofWarehouses(key, s, warehouses);
    return sql ? this.db.$queryRaw<RawRow[]>`${sql} LIMIT ${MAX_ROWS + 1}` : [];
  }

  private ofWarehouses(key: WarehouseReport, s: ReportScope, w: Prisma.Sql): Prisma.Sql {
    switch (key) {
      case 'stock-value':
        return this.stockValue(w);
      case 'item-movement':
        return this.itemMovement(s, w);
      case 'customer-fabric':
        return this.customerFabric(s, w);
      case 'slow-stock':
        return this.slowStock(s, w);
      case 'shortages':
        return this.shortages(s, w);
      case 'losses':
        return this.losses(s, w);
    }
  }

  private from(col: Prisma.Sql, s: ReportScope) {
    return s.from
      ? Prisma.sql`AND ${col} >= (${s.from}::date::timestamp AT TIME ZONE 'Africa/Cairo')`
      : Prisma.empty;
  }
  private to(col: Prisma.Sql, s: ReportScope) {
    return s.to
      ? Prisma.sql`AND ${col} < ((${s.to}::date + 1)::timestamp AT TIME ZONE 'Africa/Cairo')`
      : Prisma.empty;
  }
  private matches(s: ReportScope, extra: Prisma.Sql = Prisma.empty) {
    if (!s.search) return Prisma.empty;
    const like = `%${s.search}%`;
    return Prisma.sql`AND (i.search_text LIKE ${like} OR b.search_text LIKE ${like} OR lower(i.code) LIKE ${like} ${extra})`;
  }
  private orCustomer(s: ReportScope) {
    return s.search ? Prisma.sql`OR c.search_text LIKE ${`%${s.search}%`}` : Prisma.empty;
  }

  private stockValue(w: Prisma.Sql) {
    return Prisma.sql`
      WITH val AS (
        SELECT item_id, warehouse_id, SUM(qty * cost) AS value, SUM(roll) AS rolls,
               bool_or(cost IS NULL) AS uncosted
          FROM (${COMPANY_VALUE}) x GROUP BY 1, 2
      ), theirs AS (
        SELECT item_id, warehouse_id, owner_customer_id, COUNT(*) AS rolls FROM rolls
         WHERE owner_customer_id IS NOT NULL AND status = 'AVAILABLE' AND remaining_length > 0 GROUP BY 1, 2, 3
      )
      SELECT f.id AS "factoryId", f.name_ar AS "factoryAr", f.name_en AS "factoryEn", ${WAREHOUSE},
             cat.name_ar AS "categoryAr", cat.name_en AS "categoryEn",
             CASE WHEN s.owner_customer_id IS NULL THEN 'الشركة' ELSE 'عملاء' END AS "ownerAr",
             CASE WHEN s.owner_customer_id IS NULL THEN 'Company' ELSE 'Customers' END AS "ownerEn",
             COUNT(DISTINCT i.id) AS "items",
             COALESCE(SUM(CASE WHEN s.owner_customer_id IS NULL THEN val.rolls ELSE theirs.rolls END), 0) AS "rolls",
             SUM(s.qty) AS "qty", ${STOCK_UNIT},
             CASE WHEN s.owner_customer_id IS NULL THEN SUM(val.value) END AS "value",
             CASE WHEN s.owner_customer_id IS NULL THEN COUNT(*) FILTER (WHERE val.uncosted) ELSE 0 END AS "uncosted"
        FROM (SELECT *, (owner_customer_id IS NULL) AS ours FROM stock_balances WHERE qty <> 0) s
        JOIN warehouses w ON w.id = s.warehouse_id JOIN factories f ON f.id = w.factory_id
        JOIN items i ON i.id = s.item_id ${ITEM_JOINS} JOIN categories cat ON cat.id = b.category_id
        LEFT JOIN val ON s.ours AND val.item_id = s.item_id AND val.warehouse_id = s.warehouse_id
        LEFT JOIN theirs ON theirs.item_id = s.item_id AND theirs.warehouse_id = s.warehouse_id
             AND theirs.owner_customer_id = s.owner_customer_id
       WHERE s.warehouse_id IN ${w}
       GROUP BY f.id, w.id, cat.id, u.id, (s.owner_customer_id IS NULL)
       ORDER BY f.code, w.name_ar, cat.name_ar, (s.owner_customer_id IS NULL) DESC, u.id`;
  }

  private itemMovement(s: ReportScope, w: Prisma.Sql) {
    const at = Prisma.sql`m.occurred_at`;
    const inside = Prisma.sql`(TRUE ${this.from(at, s)})`;
    return Prisma.sql`
      SELECT ${ITEM}, f.name_ar AS "factoryAr", f.name_en AS "factoryEn", ${WAREHOUSE}, ${OWNER}, ${STOCK_UNIT},
             COALESCE(SUM(m.qty) FILTER (WHERE NOT ${inside}), 0) AS "opening",
             COALESCE(SUM(m.qty) FILTER (WHERE m.qty > 0 AND ${inside}), 0) AS "in",
             COALESCE(-SUM(m.qty) FILTER (WHERE m.qty < 0 AND ${inside}), 0) AS "out",
             SUM(m.qty) AS "closing"
        FROM stock_movements m
        JOIN items i ON i.id = m.item_id ${ITEM_JOINS}
        JOIN warehouses w ON w.id = m.warehouse_id JOIN factories f ON f.id = w.factory_id
        LEFT JOIN customers c ON c.id = m.owner_customer_id
       WHERE m.warehouse_id IN ${w} ${this.to(at, s)} ${this.matches(s, this.orCustomer(s))}
       GROUP BY i.id, b.id, u.id, w.id, f.id, c.id
      HAVING SUM(m.qty) <> 0 OR COUNT(*) FILTER (WHERE ${inside}) > 0
       ORDER BY i.code, f.code, w.name_ar, c.name_ar NULLS FIRST`;
  }

  /** A reversal counts where the movement it undoes was counted. */
  private customerFabric(s: ReportScope, w: Prisma.Sql) {
    return Prisma.sql`
      SELECT * FROM (SELECT c.name_ar AS "customerAr", COALESCE(c.name_en, c.name_ar) AS "customerEn", ${ITEM}, ${WAREHOUSE}, ${STOCK_UNIT},
             COALESCE(SUM(m.qty) FILTER (WHERE k.t IN ('RECEIPT', 'OPENING_BALANCE', 'RECLASSIFY_IN', 'RECLASSIFY_OUT') AND NOT k.cut), 0) AS "received",
             COALESCE(-SUM(m.qty) FILTER (WHERE k.t IN ('ISSUE_TO_WIP', 'SALE', 'RETURN_OUT')), 0) AS "issued",
             COALESCE(SUM(m.qty) FILTER (WHERE k.t = 'RETURN_IN' OR k.cut), 0) AS "back",
             COALESCE(SUM(m.qty) FILTER (WHERE k.t IN ('TRANSFER_IN', 'TRANSFER_OUT', 'COUNT_ADJUSTMENT', 'SCRAP', 'REVERSAL')), 0) AS "other",
             SUM(m.qty) AS "remaining"
        FROM stock_movements m
        LEFT JOIN stock_movements o ON o.id = m.reverses_movement_id
        JOIN documents d ON d.id = COALESCE(o.document_id, m.document_id)
        -- Fabric back from cutting enters stock like a receipt, but the customer gave it to us only once.
        CROSS JOIN LATERAL (SELECT COALESCE(o.movement_type, m.movement_type)::text AS t, d.type = 'CUTTING_RETURN' AS cut) k
        JOIN customers c ON c.id = m.owner_customer_id
        JOIN items i ON i.id = m.item_id ${ITEM_JOINS}
        JOIN warehouses w ON w.id = m.warehouse_id
       WHERE m.warehouse_id IN ${w} ${this.matches(s, this.orCustomer(s))}
       GROUP BY c.id, i.id, b.id, u.id, w.id
      ) t WHERE "received" <> 0 OR "issued" <> 0 OR "back" <> 0 OR "other" <> 0
       ORDER BY "customerAr", "code", "warehouseAr"`;
  }

  private slowStock(s: ReportScope, w: Prisma.Sql) {
    return Prisma.sql`
      WITH stock AS (
        SELECT item_id, warehouse_id, SUM(qty) AS qty,
               SUM(qty * cost) AS value FROM (${COMPANY_VALUE}) x
         WHERE warehouse_id IN ${w} GROUP BY 1, 2
      ), moved AS (
        SELECT m.item_id, m.warehouse_id, MIN(m.occurred_at) AS first_in,
               MAX(m.occurred_at) FILTER (WHERE m.movement_type IN ('SALE', 'ISSUE_TO_WIP') AND r.id IS NULL) AS last_out
          FROM stock_movements m LEFT JOIN stock_movements r ON r.reverses_movement_id = m.id
         WHERE m.owner_customer_id IS NULL AND m.warehouse_id IN ${w} GROUP BY 1, 2
      )
      SELECT ${ITEM}, ${WAREHOUSE}, ${STOCK_UNIT}, v.last_out AS "date",
             floor(extract(epoch FROM now() - COALESCE(v.last_out, v.first_in)) / 86400)::int AS "days",
             t.qty AS "qty", t.value AS "value"
        FROM stock t JOIN moved v USING (item_id, warehouse_id)
        JOIN items i ON i.id = t.item_id ${ITEM_JOINS}
        JOIN warehouses w ON w.id = t.warehouse_id
       WHERE COALESCE(v.last_out, v.first_in) < now() - make_interval(days => ${s.idleDays}::int) ${this.matches(s)}
       ORDER BY "days" DESC, i.code`;
  }

  private shortages(s: ReportScope, w: Prisma.Sql) {
    const at = Prisma.sql`COALESCE(d.posted_at, d.created_at)`;
    return Prisma.sql`
      SELECT f.code AS "docFactory", d.type::text AS "docType", d.year AS "docYear", d.number AS "docNumber", d.status AS "docStatus",
             ${at} AS "date", ${ITEM}, w.id AS "warehouseId",
             COALESCE(sp.name_ar, c.name_ar, '—') AS "partyAr", COALESCE(sp.name_en, sp.name_ar, c.name_en, c.name_ar, '—') AS "partyEn",
             CASE WHEN r.missing IS NULL THEN pu.name_ar ELSE u.name_ar END AS "unitAr",
             CASE WHEN r.missing IS NULL THEN pu.name_en ELSE u.name_en END AS "unitEn",
             COALESCE(r.expected, l.qty_invoiced_purchase_unit) AS "expected", COALESCE(r.actual, l.qty_actual_purchase_unit) AS "actual",
             COALESCE(r.missing, l.qty_invoiced_purchase_unit - l.qty_actual_purchase_unit) AS "missing", sd.decision::text AS "decisionCode"
        FROM document_lines l JOIN documents d ON d.id = l.document_id JOIN factories f ON f.id = d.factory_id
        JOIN items i ON i.id = l.item_id ${ITEM_JOINS} JOIN units pu ON pu.id = b.purchase_unit_id
        JOIN warehouses w ON w.id = d.warehouse_id
        LEFT JOIN suppliers sp ON sp.id = d.supplier_id LEFT JOIN customers c ON c.id = d.customer_id
        LEFT JOIN shortage_decisions sd ON sd.document_id = d.id
        -- Fabric is short roll by roll, in stock units: only its short rolls are counted, as the receipt itself does.
        LEFT JOIN LATERAL (
          SELECT SUM(x.supplier_length) AS expected, SUM(x.actual_length) AS actual, SUM(x.supplier_length - x.actual_length) AS missing
            FROM document_line_rolls x WHERE x.line_id = l.id AND x.actual_length < x.supplier_length
        ) r ON TRUE
       WHERE d.type = 'RECEIPT' AND d.status IN ('POSTED', 'SHORTAGE_PENDING', 'CLOSED') AND d.warehouse_id IN ${w}
         AND (r.missing > 0 OR l.qty_actual_purchase_unit < l.qty_invoiced_purchase_unit)
         ${this.from(at, s)} ${this.to(at, s)} ${this.matches(s, this.orCustomer(s))}
       ORDER BY ${at} DESC, d.id, l.line_no`;
  }

  private losses(s: ReportScope, w: Prisma.Sql) {
    const at = Prisma.sql`m.occurred_at`;
    return Prisma.sql`
      SELECT CASE WHEN m.movement_type = 'SCRAP' THEN 'SCRAP' ELSE d.type::text END AS "kindCode",
             f.code AS "docFactory", d.type::text AS "docType", d.year AS "docYear", d.number AS "docNumber", d.status AS "docStatus",
             MAX(m.occurred_at) AS "date", ${ITEM}, ${WAREHOUSE}, ${OWNER}, ${STOCK_UNIT},
             SUM(m.qty) AS "qty",
             CASE WHEN c.id IS NULL AND bool_and(m.unit_cost_egp IS NOT NULL) THEN SUM(m.qty * m.unit_cost_egp) END AS "value"
        FROM stock_movements m JOIN documents d ON d.id = m.document_id JOIN factories f ON f.id = d.factory_id
        JOIN items i ON i.id = m.item_id ${ITEM_JOINS}
        JOIN warehouses w ON w.id = m.warehouse_id
        LEFT JOIN customers c ON c.id = m.owner_customer_id
       WHERE m.movement_type IN ('SCRAP', 'COUNT_ADJUSTMENT') AND m.warehouse_id IN ${w}
         ${this.from(at, s)} ${this.to(at, s)} ${this.matches(s, this.orCustomer(s))}
       GROUP BY m.movement_type, d.id, f.id, i.id, b.id, u.id, w.id, c.id
       ORDER BY "date" DESC, i.code`;
  }

  private series(s: ReportScope, f: Prisma.Sql) {
    const at = Prisma.sql`s.created_at`;
    return Prisma.sql`
      WITH pieces AS (
        SELECT p.series_id, COALESCE(i.parent_item_id, i.id) AS item_id, SUM(p.planned_qty) AS planned, 0::numeric AS received
          FROM series_plan_lines p JOIN items i ON i.id = p.item_id GROUP BY 1, 2
        UNION ALL
        SELECT d.series_id, COALESCE(i.parent_item_id, i.id), 0, SUM(l.qty_actual)
          FROM documents d JOIN document_lines l ON l.document_id = d.id JOIN items i ON i.id = l.item_id
         WHERE d.type = 'FINISHED_RECEIPT' AND d.status = 'POSTED' GROUP BY 1, 2
      )
      SELECT f.series_prefix || s.no AS "series", f.id AS "factoryId", f.name_ar AS "factoryAr", f.name_en AS "factoryEn",
             s.created_at AS "date", COALESCE(c.name_ar, '—') AS "customerAr", COALESCE(c.name_en, c.name_ar, '—') AS "customerEn",
             ${ITEM}, SUM(p.planned) AS "planned", COALESCE(SUM(p.received), 0) AS "received",
             SUM(p.planned) - COALESCE(SUM(p.received), 0) AS "difference",
             CASE WHEN s.is_closed THEN 'مقفول' ELSE 'مفتوح' END AS "stateAr",
             CASE WHEN s.is_closed THEN 'Closed' ELSE 'Open' END AS "stateEn"
        FROM pieces p JOIN series s ON s.id = p.series_id JOIN factories f ON f.id = s.factory_id
        JOIN items i ON i.id = p.item_id ${ITEM_JOINS}
        LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.factory_id IN ${f} ${this.from(at, s)} ${this.to(at, s)} ${this.matches(s, this.orCustomer(s))}
       GROUP BY s.id, f.id, c.id, i.id, b.id
       ORDER BY s.created_at DESC, i.code`;
  }

  private craftsmenOutput(s: ReportScope, f: Prisma.Sql) {
    const like = `%${s.search}%`;
    // The day of the work is a date of its own, not a moment.
    return Prisma.sql`
      SELECT p.name AS "workerAr", p.name AS "workerEn", f.name_ar AS "factoryAr", f.name_en AS "factoryEn",
             (CASE m.kind WHEN 'MACHINE' THEN 'مكنة ' WHEN 'TABLE' THEN 'ترابيزة ' ELSE 'مكواة ' END) || m.code AS "machineAr",
             (CASE m.kind WHEN 'MACHINE' THEN 'Machine ' WHEN 'TABLE' THEN 'Table ' ELSE 'Iron ' END) || m.code AS "machineEn",
             t.name_ar AS "stepAr", t.name_en AS "stepEn",
             CASE t.part WHEN 'JACKET' THEN 'جاكت' ELSE 'بنطلون' END AS "partAr",
             CASE t.part WHEN 'JACKET' THEN 'Jacket' ELSE 'Trousers' END AS "partEn",
             f.series_prefix || s.no AS "series", SUM(o.qty) AS "count"
        FROM production_outputs o
        JOIN workers p ON p.id = o.worker_id JOIN workstations m ON m.id = o.workstation_id
        JOIN production_steps t ON t.id = o.step_id JOIN production_stages g ON g.id = t.stage_id
        JOIN series s ON s.id = o.series_id JOIN factories f ON f.id = s.factory_id
       WHERE s.factory_id IN ${f}
             ${s.from ? Prisma.sql`AND o.work_date >= ${s.from}::date` : Prisma.empty}
             ${s.to ? Prisma.sql`AND o.work_date <= ${s.to}::date` : Prisma.empty}
             ${s.search ? Prisma.sql`AND (${WORKER_SEARCH} LIKE ${like} OR lower(f.series_prefix || s.no) LIKE ${like})` : Prisma.empty}
       GROUP BY p.id, m.id, t.id, g.no, s.id, f.id
      HAVING SUM(o.qty) <> 0
       ORDER BY p.name, p.id, g.no, t.part, t.sort_order, m.code, s.no`;
  }

  private sales(s: ReportScope, f: Prisma.Sql) {
    return Prisma.sql`
      WITH sold AS (
        SELECT inv.customer_id, l.item_id, inv.id AS invoice_id, COALESCE(l.pieces, l.qty) AS qty, 0::numeric AS returned, l.line_total AS amount
          FROM sales_invoices inv JOIN sales_invoice_lines l ON l.sales_invoice_id = inv.id
          JOIN documents d ON d.id = inv.issue_document_id
         WHERE inv.status <> 'CANCELLED' AND d.factory_id IN ${f}
           ${this.from(Prisma.sql`inv.date`, s)} ${this.to(Prisma.sql`inv.date`, s)}
        UNION ALL
        SELECT d.customer_id, COALESCE(i.parent_item_id, i.id), NULL, 0, m.qty, 0
          FROM stock_movements m JOIN documents d ON d.id = m.document_id JOIN items i ON i.id = m.item_id
         WHERE d.type = 'CUSTOMER_RETURN' AND m.movement_type = 'RETURN_IN' AND d.factory_id IN ${f}
           ${this.from(Prisma.sql`m.occurred_at`, s)} ${this.to(Prisma.sql`m.occurred_at`, s)}
      )
      SELECT c.name_ar AS "customerAr", COALESCE(c.name_en, c.name_ar) AS "customerEn", ${ITEM}, ${STOCK_UNIT},
             COUNT(DISTINCT x.invoice_id) AS "invoices", SUM(x.qty) AS "qty", SUM(x.returned) AS "returned", SUM(x.amount) AS "amount"
        FROM sold x JOIN customers c ON c.id = x.customer_id
        JOIN items i ON i.id = x.item_id ${ITEM_JOINS}
       WHERE TRUE ${this.matches(s, this.orCustomer(s))}
       GROUP BY c.id, i.id, b.id, u.id
       ORDER BY c.name_ar, SUM(x.amount) DESC, i.code`;
  }
}
