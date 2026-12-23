import { Injectable } from '@nestjs/common';
import type { DocumentType } from '@prisma/client';
import Decimal from 'decimal.js';
import { cairoDate, cairoDateTime } from '../../common/cairo-time';
import { badRequest, conflict, notFound } from '../../common/errors';
import { fabricOwnerLabel } from '../../common/fabric-code';
import type { PermissionKey } from '../../common/permissions';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { ApprovalService } from '../approvals/approval.service';
import { AuditService } from '../audit/audit.service';
import { DocumentAttachmentsService } from '../documents/document-attachments.service';
import { DocumentPdfService } from '../documents/document-pdf.service';
import { DocumentRepository } from '../documents/document.repository';
import { parseCopies } from '../documents/print-copies';
import { AccessService } from '../rbac/access.service';
import { SettingsService } from '../settings/settings.service';
import { make } from '../stock/stock-read.dto';
import { D, docNoOf, money } from '../stock/stock-view';
import { WarehouseRepository } from '../structure/warehouse.repository';
import { UserRepository } from '../users/user.repository';
import { GoodsNoteRepository, type GoodsNote } from './goods-note.repository';
import {
  GoodsNoteValueDto,
  type DecideGoodsNoteDto,
  type GoodsNoteListQuery,
} from './goods-notes.dto';

/** The reasons as they read on the paper. */
const REASON_AR: Record<string, string> = {
  DEFECT: 'عيب',
  WRONG_SIZE: 'مقاس غلط',
  WRONG_COLOR: 'لون غلط',
  NOT_ORDERED: 'مش اللي اتطلب',
  TORN: 'مقطوع',
  STAINED: 'متبقّع',
  WATER: 'ميّه أو رطوبة',
  LEFTOVER: 'بواقي متنفعش',
  OTHER: 'سبب تاني',
};

/** What a kind of note adds to the shared life of all of them. */
export interface GoodsNoteKind {
  type: Extract<DocumentType, 'CUSTOMER_RETURN' | 'SCRAP'>;
  prefix: 'customer_returns' | 'scrap';
  title: { ar: string; en: string };
  /** Runs before the approval counts, inside its transaction. */
  beforeApproval?(doc: GoodsNote): Promise<void>;
  post(doc: GoodsNote, userId: string): Promise<void>;
  /** The cost of a note that has not posted yet. */
  expectedCost(doc: GoodsNote): Promise<Decimal | null>;
  salesValue?(doc: GoodsNote): Promise<Decimal | null>;
}

const scopeOf = (d: { factoryId: string; warehouseId: string | null }) => ({
  factoryId: d.factoryId,
  warehouseId: d.warehouseId ?? undefined,
});
/** The length a roll row moves. */
export const rowLength = (r: GoodsNote['lines'][number]['rolls'][number]) =>
  D(r.actualLength ?? r.roll?.remainingLength);

/**
 * The life customer returns and scrap notes share: PENDING_APPROVAL → POSTED | REJECTED. A storekeeper
 * writes the note, the owner approves it, and only then does stock move. There is no way around the approval.
 */
@Injectable()
export class GoodsNoteService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly notes: GoodsNoteRepository,
    private readonly documents: DocumentRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly users: UserRepository,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalService,
    private readonly attachments: DocumentAttachmentsService,
    private readonly documentPdf: DocumentPdfService,
    private readonly settings: SettingsService,
  ) {}

  private readers = (k: GoodsNoteKind): PermissionKey[] => [
    `${k.prefix}.create`,
    `${k.prefix}.approve`,
    `${k.prefix}.view`,
  ];

  async list(kind: GoodsNoteKind, q: GoodsNoteListQuery) {
    const seen = await this.access.visible(this.readers(kind), q.factoryId);
    const page = Number(q.page ?? 1);
    const { items, total } = await this.notes.findPage(kind.type, q, seen, page);
    return { items: items.map(headOf), total, page, pageSize: 50 };
  }

  async load(kind: GoodsNoteKind, id: string) {
    const doc = await this.notes.findDetail(kind.type, id);
    if (!doc) throw notFound('المستند غير موجود', 'Document not found');
    return doc;
  }

  async get(kind: GoodsNoteKind, id: string) {
    const doc = await this.load(kind, id);
    await this.access.requireAny(this.readers(kind), scopeOf(doc));
    return this.view(kind, doc);
  }

  private async view(kind: GoodsNoteKind, doc: GoodsNote) {
    const cost =
      doc.status === 'POSTED' ? await this.postedCost(doc.id) : await kind.expectedCost(doc);
    const sales = (await kind.salesValue?.(doc)) ?? null;
    return {
      ...headOf(doc),
      photos: await this.attachments.count(doc.id),
      value: make(GoodsNoteValueDto, {
        factoryId: doc.factoryId,
        warehouseId: doc.warehouseId!,
        costValueEgp: cost && money(cost),
        salesValueEgp: sales && money(sales),
      }),
    };
  }

  /** Customers' own goods have no value to us; ours without a cost make the whole value unknown. */
  private async postedCost(documentId: string) {
    const rows = (await this.notes.findMovementCosts(documentId)).filter((m) => !m.ownerCustomerId);
    if (rows.some((m) => m.unitCostEgp === null)) return null;
    return rows.reduce((s, m) => s.plus(D(m.qty).abs().mul(D(m.unitCostEgp))), new Decimal(0));
  }

  /** The warehouse a new note is for, once the caller may write one there. */
  async openWarehouse(kind: GoodsNoteKind, warehouseId: string) {
    const wh = await this.warehouses.findById(warehouseId);
    if (!wh || !wh.isActive) throw notFound('المخزن غير موجود', 'Warehouse not found');
    await this.access.require(`${kind.prefix}.create`, { factoryId: wh.factoryId, warehouseId });
    return wh;
  }

  /** A note was just written: asks for the approval it cannot do without. Call it in the same transaction. */
  async submit(kind: GoodsNoteKind, id: string) {
    const doc = await this.load(kind, id);
    await this.approvals.requestAlways({
      documentId: id,
      docType: kind.type,
      factoryId: doc.factoryId,
    });
    await this.record(`${kind.prefix}.create`, doc, null, {
      docNo: docNoOf(doc),
      status: doc.status,
    });
    return this.view(kind, await this.load(kind, id));
  }

  async decide(kind: GoodsNoteKind, id: string, dto: DecideGoodsNoteDto) {
    const userId = this.ctx.requireUserId();
    return this.tx.run(async () => {
      const locked = await this.documents.lockById(id);
      const doc = await this.load(kind, id);
      const approval = doc.approvals[0];
      if (locked?.status !== 'PENDING_APPROVAL' || approval?.decision !== 'PENDING')
        throw conflict(
          'NOT_PENDING',
          'المستند ليس في انتظار الاعتماد',
          { status: locked?.status },
          'The document is not awaiting approval',
        );
      await this.approvals.decide({
        approvalId: approval.id,
        decision: dto.decision,
        reason: dto.reason ?? null,
      });
      if (dto.decision === 'APPROVED') {
        await kind.beforeApproval?.(doc);
        await kind.post(doc, userId);
        await this.documents.markPosted(id, userId, new Date());
      } else await this.documents.setStatus(id, 'REJECTED');
      await this.record(
        `${kind.prefix}.approve`,
        doc,
        { status: doc.status },
        {
          status: dto.decision === 'APPROVED' ? 'POSTED' : 'REJECTED',
          reason: dto.reason ?? null,
        },
      );
      return this.view(kind, await this.load(kind, id));
    });
  }

  /** Nothing is approved on somebody's word alone. */
  async requirePhoto(id: string) {
    if ((await this.attachments.count(id)) === 0)
      throw badRequest(
        'PHOTO_REQUIRED',
        'لازم صورة واحدة على الأقل للهالك قبل الاعتماد',
        undefined,
        'At least one photo of the damage is needed before approval',
      );
  }

  private record(action: string, doc: GoodsNote, before: object | null, after: object) {
    return this.audit.record({
      action,
      entityType: 'Document',
      entityId: doc.id,
      factoryId: doc.factoryId,
      before,
      after,
    });
  }

  /** The paper carries quantities and reasons, never a value. */
  async pdf(kind: GoodsNoteKind, id: string): Promise<Buffer> {
    const doc = await this.load(kind, id);
    await this.access.requireAny(this.readers(kind), scopeOf(doc));
    const settings = await this.settings.getAll();
    const printedBy = await this.users.findArabicName(this.ctx.requireUserId());
    await this.audit.recordStandalone({
      action: `${kind.prefix}.print`,
      entityType: 'Document',
      entityId: id,
      factoryId: doc.factoryId,
      before: null,
      after: { pdf: true },
    });
    const scrap = kind.type === 'SCRAP';
    return this.documentPdf.renderGoodsNote({
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: doc.factory.addressAr ?? doc.factory.nameAr,
      },
      printedBy: printedBy ?? '',
      printedAt: cairoDateTime(new Date()),
      copies: parseCopies(settings['print.copies.FABRIC_ISSUE']),
      doc: {
        titleAr: kind.title.ar,
        titleEn: kind.title.en,
        number: docNoOf(doc) ?? '—',
        date: cairoDate(doc.createdAt),
        warehouse: doc.warehouse!.nameAr,
        customer: doc.customer?.nameAr ?? null,
        issueNo: doc.relatedDocument ? docNoOf(doc.relatedDocument) : null,
        waiting: doc.status === 'PENDING_APPROVAL',
        writtenBy: doc.createdBy.fullNameAr,
        otherParty: scrap ? 'لجنة الإعدام' : 'تسليم العميل',
        approvedBy: doc.status === 'POSTED' ? (doc.approvals[0]?.decidedBy?.fullNameAr ?? '') : '',
        notes: doc.notes,
      },
      lines: doc.lines.map((l) => ({
        itemName: `${l.item.base.nameAr} ${l.item.variantNameAr}`,
        owner: l.ownerCustomer?.nameAr ?? fabricOwnerLabel(l.item),
        code: l.item.code,
        color: l.item.color?.nameAr ?? undefined,
        rolls: l.rolls.map((r) => (r.roll ?? r.sourceRoll)?.code).filter((c): c is string => !!c),
        quantity: (l.rolls.length
          ? l.rolls.reduce((s, r) => s.plus(rowLength(r)), new Decimal(0))
          : D(l.qtyActual)
        ).toNumber(),
        unit: l.item.base.stockUnit,
        reason: l.reason ? (REASON_AR[l.reason] ?? l.reason) : null,
      })),
    });
  }
}

function headOf(doc: GoodsNote) {
  const { relatedDocument, ...rest } = doc;
  return {
    ...rest,
    docNo: docNoOf(doc),
    issue: relatedDocument && {
      id: relatedDocument.id,
      type: relatedDocument.type,
      docNo: docNoOf(relatedDocument),
    },
    // One shape for the screens: until a returned roll exists, the row shows the roll it was cut from.
    lines: doc.lines.map((l) => ({
      ...l,
      rolls: l.rolls.map(({ sourceRoll, ...r }) => ({ ...r, roll: r.roll ?? sourceRoll })),
    })),
  };
}
