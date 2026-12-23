import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { badRequest, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { DocumentPdfService } from '../documents/document-pdf.service';
import { formatGlobalDocNo } from '../documents/numbering/global-numbering.service';
import { parseCopies } from '../documents/print-copies';
import { AccessService } from '../rbac/access.service';
import { SettingsService } from '../settings/settings.service';

const INCLUDE = {
  customer: true,
  salesOrder: true,
  issueDocument: { include: { factory: true } },
  signedBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: { include: { item: { include: { base: true, color: true } } } },
} as const;

const ALLOWED_TYPES = ['image/jpeg', 'image/png'];
const MAX_BYTES = 10 * 1024 * 1024;

/** إذن تسليم بضاعة: printed from a posted invoice, no prices on it (just quantities and the
 *  trust clause in words), then marked signed once the customer actually signs the paper, with a
 *  photo of the signed copy attached as proof. */
@Injectable()
export class DeliveryNoteService {
  private readonly uploadsDir = join(process.cwd(), 'uploads', 'delivery-notes');

  constructor(
    private readonly tx: TransactionManager,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly documentPdf: DocumentPdfService,
    private readonly settings: SettingsService,
  ) {}

  private async load(invoiceId: string) {
    const inv = await this.tx.client.salesInvoice.findUnique({
      where: { id: invoiceId },
      include: INCLUDE,
    });
    if (!inv) throw notFound('الفاتورة غير موجودة', 'Invoice not found');
    if (inv.status !== 'POSTED')
      throw badRequest(
        'INVOICE_NOT_POSTED',
        'الفاتورة لازم تكون معتمدة عشان تطبع إذن التسليم',
        undefined,
        'The invoice must be posted to print a delivery note',
      );
    return inv;
  }

  async pdf(invoiceId: string): Promise<Buffer> {
    const inv = await this.load(invoiceId);
    await this.access.require('delivery_note.print');
    await this.audit.recordStandalone({
      action: 'delivery_note.print',
      entityType: 'SalesInvoice',
      entityId: invoiceId,
      before: null,
      after: { pdf: true },
    });
    const settings = await this.settings.getAll();
    const printer = await this.tx.client.user.findUnique({
      where: { id: this.ctx.requireUserId() },
      select: { fullNameAr: true },
    });
    return this.documentPdf.renderDeliveryNote({
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: inv.issueDocument.factory!.addressAr ?? inv.issueDocument.factory!.nameAr,
      },
      printedBy: printer?.fullNameAr ?? '',
      printedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      copies: parseCopies(settings['print.copies.DELIVERY_NOTE']),
      doc: {
        number: formatGlobalDocNo('I', inv.year, inv.number),
        date: inv.date.toISOString().slice(0, 10),
        customer: inv.customer.nameAr,
        invoiceNo: formatGlobalDocNo('I', inv.year, inv.number),
        issueNo: `${inv.issueDocument.year}/${inv.issueDocument.number}`,
      },
      lines: inv.lines.map((l) => ({
        code: l.item.code,
        itemName: `${l.item.base.nameAr} ${l.item.variantNameAr}`,
        colorName: l.item.color?.nameAr,
        pieces: l.pieces,
        unitPrice: Number(l.unitPrice),
      })),
    });
  }

  async markSigned(invoiceId: string) {
    const userId = this.ctx.requireUserId();
    const inv = await this.load(invoiceId);
    await this.access.require('delivery_note.print');
    if (inv.deliveryNoteSignedAt)
      throw badRequest(
        'ALREADY_SIGNED',
        'إذن التسليم موقع بالفعل',
        undefined,
        'The delivery note is already signed',
      );
    return this.tx.run(async () => {
      const after = await this.tx.client.salesInvoice.update({
        where: { id: invoiceId },
        data: { deliveryNoteSignedAt: new Date(), deliveryNoteSignedById: userId },
      });
      await this.audit.record({
        action: 'delivery_note.sign',
        entityType: 'SalesInvoice',
        entityId: invoiceId,
        before: { signed: false },
        after: { signed: true },
      });
      return after;
    });
  }

  async uploadPhoto(
    invoiceId: string,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
  ) {
    const userId = this.ctx.requireUserId();
    await this.load(invoiceId);
    await this.access.require('delivery_note.print');
    if (!ALLOWED_TYPES.includes(file.mimetype))
      throw badRequest(
        'INVALID_FILE_TYPE',
        'نوع الملف غير مسموح (JPEG أو PNG فقط)',
        undefined,
        'File type not allowed (JPEG or PNG only)',
      );
    if (file.size > MAX_BYTES)
      throw badRequest(
        'FILE_TOO_LARGE',
        'حجم الملف أكبر من 10 ميجابايت',
        undefined,
        'The file is larger than 10 MB',
      );
    await mkdir(this.uploadsDir, { recursive: true });
    const key = `${randomUUID()}-${file.originalname}`.replace(/[^\w.-]/g, '_');
    await writeFile(join(this.uploadsDir, key), file.buffer);
    return this.tx.run(async () => {
      const attachment = await this.tx.client.attachment.create({
        data: {
          entityType: 'SalesInvoice',
          entityId: invoiceId,
          storageKey: key,
          fileName: file.originalname,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          uploadedById: userId,
        },
      });
      await this.tx.client.salesInvoice.update({
        where: { id: invoiceId },
        data: { deliveryNotePhotoAttachmentId: attachment.id },
      });
      await this.audit.record({
        action: 'delivery_note.photo',
        entityType: 'SalesInvoice',
        entityId: invoiceId,
        before: null,
        after: { attachmentId: attachment.id },
      });
      return attachment;
    });
  }
}
