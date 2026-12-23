import { Injectable, Logger } from '@nestjs/common';
import Decimal from 'decimal.js';
import { AuditService } from '../audit/audit.service';
import { StockIntegrityRepository } from './stock-integrity.repository';
import { UserRepository } from '../users/user.repository';
import { NotificationRepository } from '../notifications/notification.repository';

export interface IntegrityDifference {
  kind: 'BALANCE' | 'ROLL' | 'LAYER' | 'TRANSIT';
  itemId: string;
  warehouseId: string | null;
  ownerCustomerId: string | null;
  rollId?: string;
  rollCode?: string;
  layerId?: string;
  documentId?: string;
  stored: string;
  expected: string;
}

export interface IntegrityResult {
  checkedAt: string;
  warehouseId: string | null;
  ok: boolean;
  differences: IntegrityDifference[];
}

const s = (v: unknown) => (v === null || v === undefined ? '0' : new Decimal(String(v)).toString());

/**
 * Recomputes everything from the ledger and compares with what is stored. There is no "fix": a
 * difference means a bug, so it is reported and investigated, never overwritten.
 *
 *  - balances: sum of movements per (item, warehouse, owner)
 *  - rolls: sum of the roll's movements; a transfer counts once the roll arrived, and then only by what it came short
 *  - layers: sum of the movements that point at the layer
 *  - transit (whole-company runs only): sent minus arrived per document and item equals the open transit lots
 */
@Injectable()
export class StockIntegrityService {
  private readonly logger = new Logger(StockIntegrityService.name);

  constructor(
    private readonly integrity: StockIntegrityRepository,
    private readonly users: UserRepository,
    private readonly notifications: NotificationRepository,
    private readonly audit: AuditService,
  ) {}

  async check(warehouseId?: string | null): Promise<IntegrityResult> {
    const wh = warehouseId ?? null;
    const diffs: IntegrityDifference[] = [];

    const balances = await this.integrity.findBalanceDifferences(wh);
    for (const r of balances)
      diffs.push({
        kind: 'BALANCE',
        itemId: r.item_id,
        warehouseId: r.warehouse_id,
        ownerCustomerId: r.owner_customer_id,
        stored: s(r.stored),
        expected: s(r.expected),
      });

    const rolls = await this.integrity.findRollDifferences(wh);
    for (const r of rolls)
      diffs.push({
        kind: 'ROLL',
        itemId: r.item_id,
        warehouseId: r.warehouse_id,
        ownerCustomerId: r.owner_customer_id,
        rollId: r.id,
        rollCode: r.code,
        stored: s(r.stored),
        expected: s(r.expected),
      });

    const layers = await this.integrity.findLayerDifferences(wh);
    for (const r of layers)
      diffs.push({
        kind: 'LAYER',
        itemId: r.item_id,
        warehouseId: r.warehouse_id,
        ownerCustomerId: r.owner_customer_id,
        layerId: r.id,
        stored: s(r.stored),
        expected: s(r.expected),
      });

    if (!wh) {
      const transit = await this.integrity.findTransitDifferences();
      for (const r of transit)
        diffs.push({
          kind: 'TRANSIT',
          itemId: r.item_id,
          warehouseId: null,
          ownerCustomerId: r.owner_customer_id,
          documentId: r.document_id,
          stored: s(r.stored),
          expected: s(r.expected),
        });
    }
    return {
      checkedAt: new Date().toISOString(),
      warehouseId: wh,
      ok: diffs.length === 0,
      differences: diffs,
    };
  }

  /**
   * The nightly job: check everything; on differences write an audit row and notify everyone who holds
   * `stock.integrity`. Callable directly (tests) or from the BullMQ worker.
   */
  async runNightly(): Promise<IntegrityResult> {
    const result = await this.check();
    if (result.ok) return result;
    this.logger.error(`Stock integrity: ${result.differences.length} difference(s)`);
    await this.audit.recordStandalone({
      action: 'stock.integrity_failed',
      entityType: 'StockIntegrity',
      entityId: result.checkedAt,
      result: 'FAILED',
      before: null,
      after: { count: result.differences.length, differences: result.differences.slice(0, 50) },
    });
    const userIds = await this.users.findIdsHoldingPermission('stock.integrity', new Date());
    await this.notifications.createInApp(userIds, 'stock.integrity_failed', {
      count: result.differences.length,
      checkedAt: result.checkedAt,
      sample: result.differences.slice(0, 5),
    });
    return result;
  }
}
