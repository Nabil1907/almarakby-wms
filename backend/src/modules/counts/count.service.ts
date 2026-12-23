import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { cairoDate, cairoDateTime } from '../../common/cairo-time';
import { badRequest, conflict, notFound } from '../../common/errors';
import type { PermissionKey } from '../../common/permissions';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { ApprovalService } from '../approvals/approval.service';
import { AuditService } from '../audit/audit.service';
import { ItemRepository } from '../catalog/item.repository';
import { DocumentPdfService } from '../documents/document-pdf.service';
import { DocumentRepository } from '../documents/document.repository';
import { NumberingService } from '../documents/numbering/numbering.service';
import { parseCopies } from '../documents/print-copies';
import { NotificationService } from '../notifications/notification.service';
import { AccessService } from '../rbac/access.service';
import { SettingsService } from '../settings/settings.service';
import { CostLayerRepository } from '../stock/cost-layer.repository';
import { StockEngine } from '../stock/stock.engine';
import { assertLive, assertPlacement, itemInfoOf } from '../stock/stock-support';
import { D, docNoOf, itemRef, money, qty3, userRef, warehouseRef } from '../stock/stock-view';
import { WarehouseRepository } from '../structure/warehouse.repository';
import { UserRepository } from '../users/user.repository';
import { CountLineDto, type CountListQuery, type CountRollRow } from './count.dto';
import type {
  AddCountItemDto,
  DecideCountDto,
  OpenCountDto,
  RecountDto,
  SaveCountDto,
} from './count.dto';
import { CountRepository, type CountDetail, type CountHead } from './count.repository';

const READ: PermissionKey[] = ['counts.create', 'counts.approve', 'counts.view_system_qty'];
const LONG = { timeout: 60_000, maxWait: 10_000 };
const ZERO = new Decimal(0);

type Line = CountDetail['lines'][number];
type RollRow = Line['rolls'][number];

/** A count has its number from the start: the sheet that is printed to count on carries it. */
const countNo = (d: Parameters<typeof docNoOf>[0]) => docNoOf({ ...d, status: 'OPEN' });
const isRollLine = (l: Line) => l.item.base.category.trackingMode === 'ROLL';
/** The roll was in the list and left the warehouse before its round was sent. */
const hasLeft = (r: RollRow) => !r.toCount && r.systemLength === null;

function rollDifference(r: RollRow): Decimal {
  if (hasLeft(r)) return ZERO;
  if (!r.found) return D(r.systemLength).neg();
  return r.measuredLength === null ? ZERO : D(r.measuredLength).minus(D(r.systemLength));
}
/** A missing roll differs even when its length is not known, so its metres are zero. */
const rollDiffers = (r: RollRow) => !hasLeft(r) && (!r.found || !rollDifference(r).isZero());
const lineDifference = (l: Line) => D(l.countedQty).minus(D(l.systemQty));
const lineDiffers = (l: Line) =>
  isRollLine(l) ? l.rolls.some(rollDiffers) : !lineDifference(l).isZero();

/**
 * الجرد: a blind count of a warehouse, or of one category in it, that the owner approves.
 *
 * DRAFT → PENDING_APPROVAL → POSTED | REJECTED, or CANCELLED before it is sent. Only the approval posts.
 *
 * Stock keeps moving during a count, so nothing is counted twice this way:
 *  - What the system has is read once, when the list is made (or a line is counted again), together with the
 *    newest ledger row of that stock.
 *  - When the count is sent, a line whose stock moved since then goes back to be counted again: nobody can tell
 *    whether the piece that left was counted. A roll that left the warehouse drops out of the count.
 *  - The approval moves the stock BY the difference (counted − system at that time), never TO the counted number,
 *    so what is received or issued between the count and the approval stays in the balance.
 *  - The same stock cannot be in two open counts.
 *
 * Lines that differ on the first try are counted a second time before the count goes to the owner. The person
 * counting is told which lines to repeat, never by how much they differ.
 */
@Injectable()
export class CountService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly counts: CountRepository,
    private readonly documents: DocumentRepository,
    private readonly items: ItemRepository,
    private readonly layers: CostLayerRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly users: UserRepository,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly stock: StockEngine,
    private readonly approvals: ApprovalService,
    private readonly notifications: NotificationService,
    private readonly documentPdf: DocumentPdfService,
    private readonly settings: SettingsService,
  ) {}

  // ───────────────────────────── reads ─────────────────────────────

  async list(q: CountListQuery) {
    const seen = await this.access.visible(READ, q.factoryId);
    const page = Number(q.page ?? 1);
    const { items, total } = await this.counts.findPage(q, seen, page);
    return { items: items.map(headOf), total, page, pageSize: 50 };
  }

  async get(id: string) {
    const doc = await this.load(id);
    await this.access.requireAny(READ, scopeOf(doc));
    return this.view(doc);
  }

  private async load(id: string) {
    const doc = await this.counts.findDetail(id);
    if (!doc) throw notFound('الجرد غير موجود', 'Count not found');
    return doc;
  }

  /** What the system has stays hidden from everyone until the count is sent, and from the storekeeper for good. */
  private async seesSystem(doc: CountDetail) {
    return (
      doc.status !== 'DRAFT' &&
      doc.status !== 'CANCELLED' &&
      ((await this.access.has('counts.approve', scopeOf(doc))) ||
        (await this.access.has('counts.view_system_qty', scopeOf(doc))))
    );
  }

  private async view(doc: CountDetail) {
    const seesSystem = await this.seesSystem(doc);
    const lines: CountLineDto[] = [];
    for (const l of doc.lines) lines.push(await this.lineView(doc, l, seesSystem));
    return { ...headOf(doc), seesSystem, lines };
  }

  private async lineView(doc: CountDetail, l: Line, seesSystem: boolean): Promise<CountLineDto> {
    const roll = isRollLine(l);
    const out: CountLineDto = Object.assign(new CountLineDto(), {
      id: l.id,
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId!,
      kind: roll ? ('ROLL' as const) : ('QUANTITY' as const),
      item: itemRef(l.item),
      owner: l.ownerCustomer,
      toCount: l.toCount,
      countedQty: l.countedQty === null ? null : qty3(l.countedQty),
      rolls: l.rolls.map((r): CountRollRow => ({
        id: r.id,
        rollId: r.rollId!,
        code: r.roll!.code,
        lot: r.roll!.lot,
        weightKg: r.roll!.weightKg ? qty3(r.roll!.weightKg) : null,
        location: r.roll!.location?.code ?? null,
        toCount: r.toCount,
        moved: hasLeft(r),
        found: r.found,
        measuredLength: r.measuredLength ? qty3(r.measuredLength) : null,
        ...(seesSystem && !hasLeft(r)
          ? { systemLength: qty3(r.systemLength!), difference: qty3(rollDifference(r)) }
          : {}),
      })),
    });
    if (!seesSystem) return out;
    const system = roll
      ? l.rolls.reduce((s, r) => s.plus(D(r.systemLength)), ZERO)
      : D(l.systemQty);
    const difference = roll
      ? l.rolls.reduce((s, r) => s.plus(rollDifference(r)), ZERO)
      : lineDifference(l);
    out.systemQty = qty3(system);
    out.difference = qty3(difference);
    out.differenceValueEgp = await this.valueOf(doc.warehouseId!, l, difference);
    return out;
  }

  /** Rolls at their own cost, quantities at the newest cost there is; customers' goods have no value to us. */
  private async valueOf(warehouseId: string, l: Line, difference: Decimal) {
    if (l.ownerCustomerId) return null;
    if (isRollLine(l)) {
      const rows = l.rolls.filter((r) => !rollDifference(r).isZero());
      if (rows.some((r) => r.roll!.unitCostEgp === null || r.roll!.ownerCustomerId)) return null;
      return money(
        rows.reduce((s, r) => s.plus(rollDifference(r).mul(D(r.roll!.unitCostEgp))), ZERO),
      );
    }
    if (difference.isZero()) return money(ZERO);
    const last = await this.layers.findNewest({
      itemId: l.itemId,
      warehouseId,
      ownerCustomerId: null,
    });
    return last?.unitCostEgp ? money(difference.mul(D(last.unitCostEgp))) : null;
  }

  // ───────────────────────────── open and count ─────────────────────────────

  async open(dto: OpenCountDto) {
    const userId = this.ctx.requireUserId();
    const wh = await this.warehouses.findById(dto.warehouseId);
    if (!wh) throw notFound('المخزن غير موجود', 'Warehouse not found');
    const scope = { factoryId: wh.factoryId, warehouseId: wh.id };
    await this.access.requireAny(['counts.create', 'counts.approve'], scope);
    return this.tx.run(async () => {
      assertLive(
        { id: '', type: 'COUNT', factoryId: wh.factoryId, postedAt: null },
        wh,
        false,
        new Date(),
      );
      await this.counts.lockStock(wh.id, { categoryId: dto.categoryId });
      const { balances, rolls } = await this.counts.findCountable(wh.id, dto.categoryId);
      const itemIds = [...new Set([...balances, ...rolls].map((x) => x.itemId))];
      if (itemIds.length === 0)
        throw badRequest(
          'NOTHING_TO_COUNT',
          'مفيش أصناف تتعد في المخزن ده',
          undefined,
          'There is nothing to count in this warehouse',
        );
      await this.refuseOverlap(wh.id, itemIds);

      const { number, year } = await this.numbering.next(wh.factoryId, 'COUNT');
      const doc = await this.documents.create({
        type: 'COUNT',
        factoryId: wh.factoryId,
        warehouseId: wh.id,
        countCategoryId: dto.categoryId ?? null,
        countRound: 1,
        notes: dto.notes ?? null,
        status: 'DRAFT',
        year,
        number,
        createdById: userId,
      });
      const [lastQty, lastRoll] = await Promise.all([
        this.counts.findLastMovements(wh.id, itemIds),
        this.counts.findLastRollMovements(rolls.map((r) => r.id)),
      ]);
      const codeOf = new Map([...balances, ...rolls].map((x) => [x.itemId, x.item.code]));
      const wanted = [
        ...balances.map((b) => ({ ...b, tracked: true })),
        ...[...new Set(rolls.map((r) => r.itemId))].map((itemId) => ({
          itemId,
          ownerCustomerId: null,
          qty: null,
          tracked: false,
        })),
      ].sort((a, b) => codeOf.get(a.itemId)!.localeCompare(codeOf.get(b.itemId)!));
      await this.counts.addLines(
        wanted.map((l, i) => ({
          documentId: doc.id,
          lineNo: i + 1,
          itemId: l.itemId,
          ownerCustomerId: l.ownerCustomerId,
          systemQty: l.qty,
          systemMovementId: l.tracked
            ? (lastQty.get(`${l.itemId}|${l.ownerCustomerId ?? ''}`) ?? null)
            : null,
          toCount: true,
        })),
      );
      const full = await this.counts.getDetail(doc.id);
      const lineOf = new Map(full.lines.filter(isRollLine).map((l) => [l.itemId, l.id]));
      await this.counts.addRolls(
        rolls.map((r) => ({
          lineId: lineOf.get(r.itemId)!,
          rollId: r.id,
          systemLength: r.remainingLength,
          systemMovementId: lastRoll.get(r.id) ?? null,
          toCount: true,
        })),
      );
      await this.record('counts.create', full, null, {
        docNo: countNo(full),
        lines: wanted.length,
        rolls: rolls.length,
      });
      return this.view(await this.counts.getDetail(doc.id));
    }, LONG);
  }

  private async refuseOverlap(warehouseId: string, itemIds: string[], exceptId?: string) {
    const other = await this.counts.findOverlap(warehouseId, itemIds, exceptId);
    if (other)
      throw conflict(
        'COUNT_OVERLAP',
        `فيه جرد مفتوح على نفس الأصناف (${countNo(other)})، خلّصه أو الغيه الأول`,
        { documentId: other.id },
        `Another open count already covers these items (${countNo(other)}): finish or cancel it first`,
      );
  }

  /** The count, locked and still open, for whoever counts it. */
  private async draft(id: string) {
    const locked = await this.documents.lockById(id);
    const doc = await this.load(id);
    await this.access.requireAny(['counts.create', 'counts.approve'], scopeOf(doc));
    if (locked?.status !== 'DRAFT')
      throw conflict(
        'COUNT_NOT_OPEN',
        'الجرد اتبعت أو اتقفل، مينفعش يتعدل',
        { status: locked?.status },
        'This count was sent or closed and cannot change',
      );
    return doc;
  }

  /** Keeps what was counted so far. Only the lines of the current round can change. */
  async save(id: string, dto: SaveCountDto) {
    return this.tx.run(async () => {
      const doc = await this.draft(id);
      await this.write(doc, dto);
      return this.view(await this.counts.getDetail(id));
    }, LONG);
  }

  private async write(doc: CountDetail, dto: SaveCountDto) {
    const lines = new Map(doc.lines.map((l) => [l.id, l]));
    const rolls = new Map(doc.lines.flatMap((l) => l.rolls.map((r) => [r.id, r] as const)));
    for (const e of dto.lines) {
      const line = lines.get(e.lineId);
      if (!line || isRollLine(line) || !line.toCount) throw notInRound();
      if (
        (line.countedQty === null ? null : qty3(line.countedQty)) ===
        (e.countedQty === null ? null : qty3(D(e.countedQty)))
      )
        continue;
      await this.counts.saveLine(line.id, { countedQty: e.countedQty });
    }
    for (const e of dto.rolls) {
      const row = rolls.get(e.rowId);
      if (!row?.toCount) throw notInRound();
      const measuredLength = e.found && e.measuredLength ? e.measuredLength : null;
      if (measuredLength && D(measuredLength).lte(0))
        throw badRequest(
          'INVALID_ROLL_LENGTH',
          'الطول المقاس يجب أن يكون أكبر من صفر',
          undefined,
          'Measured length must be greater than zero',
        );
      await this.counts.saveRoll(row.id, { found: e.found, measuredLength });
    }
    if (dto.notes !== undefined) await this.counts.saveHead(doc.id, { notes: dto.notes });
  }

  /** Goods on the shelf that are not in the list. Rolls are not added: one the system does not have needs a receipt. */
  async addItem(id: string, dto: AddCountItemDto) {
    return this.tx.run(async () => {
      const doc = await this.draft(id);
      const item = await this.items.findWithCategory(dto.itemId);
      if (!item) throw notFound('الصنف غير موجود', 'Item not found');
      if (item.base.category.trackingMode === 'ROLL')
        throw badRequest(
          'ROLL_ITEM',
          'التوب اللي مش في القايمة اكتبه في الملاحظات، ودخوله بإذن استلام',
          undefined,
          'Write a roll that is not in the list in the notes; it comes in with a receipt',
        );
      const owner = dto.ownerCustomerId ?? null;
      if (doc.lines.some((l) => l.itemId === item.id && l.ownerCustomerId === owner))
        throw conflict(
          'ALREADY_LISTED',
          'الصنف موجود في القايمة',
          undefined,
          'The item is already in the list',
        );
      assertPlacement(itemInfoOf(item), doc.warehouse!, owner);
      await this.counts.lockStock(doc.warehouseId!, { itemIds: [item.id] });
      await this.refuseOverlap(doc.warehouseId!, [item.id], doc.id);
      const now = await this.systemNow(doc.warehouseId!, [item.id]);
      const key = `${item.id}|${owner ?? ''}`;
      await this.counts.addLines([
        {
          documentId: doc.id,
          lineNo: Math.max(0, ...doc.lines.map((l) => l.lineNo)) + 1,
          itemId: item.id,
          ownerCustomerId: owner,
          systemQty: now.qty.get(key) ?? 0,
          systemMovementId: now.last.get(key) ?? null,
          toCount: true,
        },
      ]);
      return this.view(await this.counts.getDetail(id));
    });
  }

  private async systemNow(warehouseId: string, itemIds: string[]) {
    const [balances, last] = await Promise.all([
      this.counts.findBalances(warehouseId, itemIds),
      this.counts.findLastMovements(warehouseId, itemIds),
    ]);
    return {
      qty: new Map(balances.map((b) => [`${b.itemId}|${b.ownerCustomerId ?? ''}`, b.qty])),
      last,
    };
  }

  // ───────────────────────────── send ─────────────────────────────

  /**
   * Sends the round. Lines whose stock moved meanwhile, and on the first round lines that differ, come back to be
   * counted again; otherwise the count goes to the owner, or closes by itself when nothing differs.
   */
  async submit(id: string, dto: SaveCountDto) {
    const userId = this.ctx.requireUserId();
    return this.tx.run(async () => {
      await this.write(await this.draft(id), dto);
      let doc = await this.counts.getDetail(id);
      const blank = doc.lines.filter((l) => l.toCount && !isRollLine(l) && l.countedQty === null);
      if (blank.length)
        throw badRequest(
          'COUNT_INCOMPLETE',
          `فيه ${blank.length} صنف لسه من غير عدد. لو مش موجود اكتب صفر`,
          { lineIds: blank.map((l) => l.id) },
          `${blank.length} item(s) have no count yet. Write zero for what is not there`,
        );

      const moved = await this.refreshMoved(doc);
      doc = await this.counts.getDetail(id);
      const again = {
        lines: new Set(moved.lines),
        rolls: new Set(moved.rolls),
      };
      if (doc.countRound === 1)
        for (const l of doc.lines) {
          if (!isRollLine(l)) {
            if (!again.lines.has(l.id) && lineDiffers(l)) again.lines.add(l.id);
          } else for (const r of l.rolls) if (rollDiffers(r)) again.rolls.add(r.id);
        }
      if (again.lines.size + again.rolls.size > 0) {
        await this.startRound(doc, again);
        await this.record(
          'counts.recount',
          doc,
          { round: doc.countRound },
          {
            round: doc.countRound! + 1,
            lines: again.lines.size,
            rolls: again.rolls.size,
            moved: moved.lines.length + moved.rolls.length,
          },
        );
        return {
          again: {
            lines: again.lines.size + again.rolls.size,
            moved: moved.lines.length + moved.rolls.length,
          },
          count: await this.view(await this.counts.getDetail(id)),
        };
      }

      await this.counts.clearRound(id);
      if (!doc.lines.some(lineDiffers)) {
        await this.documents.markPosted(id, userId, new Date());
        await this.record(
          'counts.submit',
          doc,
          { status: 'DRAFT' },
          { status: 'POSTED', differences: 0 },
        );
      } else {
        await this.documents.setStatus(id, 'PENDING_APPROVAL');
        await this.approvals.requestAlways({
          documentId: id,
          docType: 'COUNT',
          factoryId: doc.factoryId,
        });
        await this.record(
          'counts.submit',
          doc,
          { status: 'DRAFT' },
          {
            status: 'PENDING_APPROVAL',
            differences: doc.lines.filter(lineDiffers).length,
          },
        );
      }
      return { again: null, count: await this.view(await this.counts.getDetail(id)) };
    }, LONG);
  }

  /**
   * Compares the round's lines with the ledger. Stock that moved since the system was read gets read again and
   * comes back in the answer; a roll that is no longer on this warehouse's shelves drops out.
   */
  private async refreshMoved(doc: CountDetail) {
    const wh = doc.warehouseId!;
    await this.counts.lockStock(wh, { itemIds: [...new Set(doc.lines.map((l) => l.itemId))] });
    const lines = doc.lines.filter((l) => l.toCount && !isRollLine(l));
    const rows = doc.lines.flatMap((l) => l.rolls).filter((r) => r.toCount);
    const [now, lastRoll] = await Promise.all([
      this.systemNow(wh, [...new Set(lines.map((l) => l.itemId))]),
      this.counts.findLastRollMovements(rows.map((r) => r.rollId!)),
    ]);
    const moved = { lines: [] as string[], rolls: [] as string[] };
    for (const l of lines) {
      const key = `${l.itemId}|${l.ownerCustomerId ?? ''}`;
      if ((now.last.get(key) ?? null) === l.systemMovementId) continue;
      await this.counts.saveLine(l.id, {
        systemQty: now.qty.get(key) ?? 0,
        systemMovementId: now.last.get(key) ?? null,
      });
      moved.lines.push(l.id);
    }
    // `doc` was read before the lock: ask for the rolls again.
    const fresh = new Map(
      (await this.counts.getDetail(doc.id)).lines.flatMap((l) =>
        l.rolls.map((r) => [r.id, r.roll!]),
      ),
    );
    for (const r of rows) {
      const roll = fresh.get(r.id)!;
      if (roll.warehouseId !== wh || roll.status !== 'AVAILABLE') {
        await this.counts.saveRoll(r.id, {
          toCount: false,
          found: null,
          measuredLength: null,
          systemLength: null,
        });
      } else if ((lastRoll.get(roll.id) ?? null) !== r.systemMovementId) {
        await this.counts.saveRoll(r.id, {
          systemLength: roll.remainingLength,
          systemMovementId: lastRoll.get(roll.id) ?? null,
        });
        moved.rolls.push(r.id);
      }
    }
    return moved;
  }

  /** Puts only these lines in the next round, with nothing filled in. */
  private async startRound(doc: CountDetail, again: { lines: Set<string>; rolls: Set<string> }) {
    await this.counts.clearRound(doc.id);
    for (const l of doc.lines) {
      const rolls = l.rolls.filter((r) => again.rolls.has(r.id));
      for (const r of rolls)
        await this.counts.saveRoll(r.id, { toCount: true, found: null, measuredLength: null });
      if (again.lines.has(l.id))
        await this.counts.saveLine(l.id, { toCount: true, countedQty: null });
      else if (rolls.length) await this.counts.saveLine(l.id, { toCount: true });
    }
    await this.counts.saveHead(doc.id, { status: 'DRAFT', countRound: doc.countRound! + 1 });
  }

  // ───────────────────────────── the owner's decision ─────────────────────────────

  private async pending(id: string) {
    const locked = await this.documents.lockById(id);
    const doc = await this.load(id);
    const approval = doc.approvals[0];
    if (locked?.status !== 'PENDING_APPROVAL' || approval?.decision !== 'PENDING')
      throw conflict(
        'NOT_PENDING',
        'الجرد ده مش مستني اعتماد',
        { status: locked?.status },
        'This count is not awaiting approval',
      );
    return { doc, approval };
  }

  async decide(id: string, dto: DecideCountDto) {
    const userId = this.ctx.requireUserId();
    return this.tx.run(async () => {
      const { doc, approval } = await this.pending(id);
      await this.approvals.decide({
        approvalId: approval.id,
        decision: dto.decision,
        reason: dto.reason ?? null,
      });
      if (dto.decision === 'REJECTED') {
        await this.documents.setStatus(id, 'REJECTED');
        await this.record(
          'counts.approve',
          doc,
          { status: doc.status },
          { status: 'REJECTED', reason: dto.reason ?? null },
        );
        return this.view(await this.counts.getDetail(id));
      }
      const skipped = await this.post(doc, userId);
      await this.documents.markPosted(id, userId, new Date());
      await this.record(
        'counts.approve',
        doc,
        { status: doc.status },
        { status: 'POSTED', skippedRolls: skipped },
      );
      return { ...(await this.view(await this.counts.getDetail(id))), skippedRolls: skipped };
    }, LONG);
  }

  /** Moves the stock by each difference. Returns the rolls that left the warehouse since they were counted. */
  private async post(doc: CountDetail, userId: string): Promise<string[]> {
    const warehouseId = doc.warehouseId!;
    await this.counts.lockStock(warehouseId, {
      itemIds: [...new Set(doc.lines.map((l) => l.itemId))],
    });
    const now = new Map(
      (await this.counts.getDetail(doc.id)).lines.flatMap((l) =>
        l.rolls.map((r) => [r.id, r.roll!]),
      ),
    );
    const last = await this.counts.findLastRollMovements([...now.values()].map((r) => r.id));
    const skipped: string[] = [];
    for (const l of doc.lines.filter(lineDiffers)) {
      const base = { documentId: doc.id, lineId: l.id, warehouseId, userId };
      if (!isRollLine(l)) {
        await this.stock.adjust({
          ...base,
          items: [
            { itemId: l.itemId, ownerCustomerId: l.ownerCustomerId, difference: lineDifference(l) },
          ],
        });
        continue;
      }
      const rolls: { rollId: string; difference: Decimal }[] = [];
      const lostRollIds: string[] = [];
      for (const r of l.rolls.filter(rollDiffers)) {
        const roll = now.get(r.id)!;
        const gone = roll.warehouseId !== warehouseId || roll.status !== 'AVAILABLE';
        // A "missing" roll that was cut or moved since then was there after all.
        const turnedUp = !r.found && (last.get(roll.id) ?? null) !== r.systemMovementId;
        if (gone || turnedUp) skipped.push(roll.code);
        else if (r.found) rolls.push({ rollId: roll.id, difference: rollDifference(r) });
        else lostRollIds.push(roll.id);
      }
      if (rolls.length + lostRollIds.length)
        await this.stock.adjust({ ...base, rolls, lostRollIds });
    }
    return skipped;
  }

  /** Sends the lines that differ back to be counted once more, against what the system has now. */
  async recount(id: string, dto: RecountDto) {
    return this.tx.run(async () => {
      const { doc, approval } = await this.pending(id);
      await this.approvals.decide({
        approvalId: approval.id,
        decision: 'REJECTED',
        reason: dto.reason,
        tellCreator: false,
      });
      const again = { lines: new Set<string>(), rolls: new Set<string>() };
      for (const l of doc.lines.filter(lineDiffers)) {
        if (!isRollLine(l)) again.lines.add(l.id);
        else for (const r of l.rolls.filter(rollDiffers)) again.rolls.add(r.id);
      }
      await this.startRound(doc, again);
      await this.refreshMoved(await this.counts.getDetail(id));
      await this.record(
        'counts.recount',
        doc,
        { status: doc.status, round: doc.countRound },
        {
          status: 'DRAFT',
          round: doc.countRound! + 1,
          reason: dto.reason,
        },
      );
      await this.notifications.notify([doc.createdById], {
        type: 'count.recount',
        documentId: id,
        titleAr: `الجرد ${countNo(doc)} محتاج يتعد تاني`,
        titleEn: `Count ${countNo(doc)} needs a recount`,
      });
      return this.view(await this.counts.getDetail(id));
    }, LONG);
  }

  async cancel(id: string) {
    return this.tx.run(async () => {
      const doc = await this.draft(id);
      await this.documents.setStatus(id, 'CANCELLED');
      await this.record('counts.cancel', doc, { status: doc.status }, { status: 'CANCELLED' });
      return this.view(await this.counts.getDetail(id));
    });
  }

  private record(action: string, doc: CountDetail, before: object | null, after: object) {
    return this.audit.record({
      action,
      entityType: 'Document',
      entityId: doc.id,
      factoryId: doc.factoryId,
      before,
      after,
    });
  }

  // ───────────────────────────── the paper ─────────────────────────────

  /** An open count prints as an empty sheet to write on; a sent one prints what was counted. */
  async pdf(id: string): Promise<Buffer> {
    const doc = await this.load(id);
    await this.access.requireAny(READ, scopeOf(doc));
    const blank = doc.status === 'DRAFT';
    const seesSystem = await this.seesSystem(doc);
    const settings = await this.settings.getAll();
    const printedBy = await this.users.findArabicName(this.ctx.requireUserId());
    await this.audit.recordStandalone({
      action: 'counts.print',
      entityType: 'Document',
      entityId: id,
      factoryId: doc.factoryId,
      before: null,
      after: { pdf: true },
    });
    const lines = doc.lines
      .filter((l) => !blank || l.toCount)
      .flatMap((l) => {
        const base = {
          itemName: `${l.item.base.nameAr} ${l.item.variantNameAr}`,
          owner: l.ownerCustomer?.nameAr,
          code: l.item.code,
          unit: l.item.base.stockUnit.nameAr,
        };
        if (!isRollLine(l))
          return [
            {
              ...base,
              counted: blank || l.countedQty === null ? null : D(l.countedQty).toNumber(),
              system: seesSystem ? D(l.systemQty).toString() : null,
              difference: seesSystem ? signed(lineDifference(l)) : null,
            },
          ];
        return l.rolls
          .filter((r) => (blank ? r.toCount : !hasLeft(r)))
          .map((r) => ({
            ...base,
            roll: r.roll!.code,
            lot: r.roll!.lot,
            location: r.roll!.location?.code,
            found: blank ? null : r.found ? 'موجود' : 'مش موجود',
            counted: blank || !r.measuredLength ? null : D(r.measuredLength).toNumber(),
            system: seesSystem ? D(r.systemLength).toString() : null,
            difference: seesSystem ? signed(rollDifference(r)) : null,
          }));
      });
    return this.documentPdf.renderCount({
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: doc.factory.addressAr ?? doc.factory.nameAr,
      },
      printedBy: printedBy ?? '',
      printedAt: cairoDateTime(new Date()),
      copies: parseCopies(settings['print.copies.FABRIC_ISSUE']).slice(0, 1),
      doc: {
        number: countNo(doc) ?? '—',
        date: cairoDate(doc.createdAt),
        warehouse: doc.warehouse!.nameAr,
        category: doc.countCategory?.nameAr ?? 'كل الأصناف',
        round: doc.countRound ?? 1,
        seesSystem,
        hasRolls: doc.lines.some(isRollLine),
        countedBy: doc.createdBy.fullNameAr,
        approvedBy:
          doc.approvals[0]?.decision === 'APPROVED' ? doc.approvals[0].decidedBy?.fullNameAr : null,
        notes: doc.notes,
      },
      lines,
    });
  }
}

const signed = (d: Decimal) => (d.isPositive() && !d.isZero() ? `+${d.toString()}` : d.toString());
const scopeOf = (d: { factoryId: string; warehouseId: string | null }) => ({
  factoryId: d.factoryId,
  warehouseId: d.warehouseId ?? undefined,
});
const notInRound = () =>
  badRequest(
    'NOT_IN_ROUND',
    'السطر ده مش مطلوب يتعد دلوقتي',
    undefined,
    'This line is not in the current round',
  );

function headOf(doc: CountHead) {
  const a = doc.approvals[0];
  return {
    id: doc.id,
    docNo: countNo(doc),
    status: doc.status,
    round: doc.countRound ?? 1,
    factoryId: doc.factoryId,
    factory: {
      id: doc.factory.id,
      code: doc.factory.code,
      nameAr: doc.factory.nameAr,
      nameEn: doc.factory.nameEn,
    },
    warehouseId: doc.warehouseId!,
    warehouse: warehouseRef(doc.warehouse as never),
    category: doc.countCategory,
    notes: doc.notes,
    createdAt: doc.createdAt,
    postedAt: doc.postedAt,
    createdBy: userRef(doc.createdBy),
    approval: a
      ? {
          decision: a.decision,
          reason: a.reason,
          decidedAt: a.decidedAt,
          decidedBy: userRef(a.decidedBy),
        }
      : null,
  };
}
