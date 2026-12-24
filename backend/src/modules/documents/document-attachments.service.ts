import { Injectable } from '@nestjs/common';
import type { DocumentType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { badRequest, notFound } from '../../common/errors';
import type { PermissionKey } from '../../common/permissions';
import { RequestContext } from '../../common/request-context';
import { uploadsDir } from '../../common/uploads';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../rbac/access.service';
import { AttachmentRepository } from './attachment.repository';
import { DocumentRepository } from './document.repository';
import type { PhotoKind } from './photo-kinds';

export interface UploadedDocumentFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];

/** The documents that carry files: who may add one and who may see them, in the document's own scope. */
const KEYS: Partial<
  Record<DocumentType, { folder: string; add: PermissionKey[]; read: PermissionKey[] }>
> = {
  RECEIPT: {
    folder: 'receipts',
    add: ['receipts.create'],
    read: ['receipts.create', 'receipts.confirm', 'stock.view'],
  },
  CUSTOMER_RETURN: {
    folder: 'customer-returns',
    add: ['customer_returns.create'],
    read: ['customer_returns.create', 'customer_returns.approve', 'customer_returns.view'],
  },
  SCRAP: {
    folder: 'scrap',
    add: ['scrap.create'],
    read: ['scrap.create', 'scrap.approve', 'scrap.view'],
  },
};

interface Place {
  entityType: string;
  folder: string;
  add: PermissionKey[];
  read: PermissionKey[];
}
/** عينة القماش on an item or a customer's order line, and the signed delivery note on its invoice. */
const PHOTOS: Record<PhotoKind, Place> = {
  items: {
    entityType: 'Item',
    folder: 'items',
    add: ['items.manage', 'fabric_orders.manage', 'receipts.create'],
    read: ['items.manage', 'fabric_orders.manage', 'receipts.create', 'stock.view'],
  },
  'fabric-order-lines': {
    entityType: 'CustomerFabricOrderLine',
    folder: 'fabric-orders',
    add: ['fabric_orders.manage'],
    read: ['fabric_orders.manage', 'receipts.create', 'fabric.issue'],
  },
  invoices: {
    entityType: 'SalesInvoice',
    folder: 'delivery-notes',
    add: ['delivery_note.print'],
    read: ['delivery_note.print', 'sales.invoice', 'invoices.view'],
  },
};
export type AttachmentOwner = PhotoKind | 'documents';

/** Photos and scans attached to a stock document, an item, an order line or an invoice. */
@Injectable()
export class DocumentAttachmentsService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly documents: DocumentRepository,
    private readonly attachments: AttachmentRepository,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  private async open(kind: AttachmentOwner, id: string, what: 'add' | 'read') {
    if (kind !== 'documents') {
      const place = await this.attachments.findPlace(kind, id);
      if (!place) throw notFound('السجل غير موجود', 'Record not found');
      const { entityType, folder, ...keys } = PHOTOS[kind];
      const { factoryId } = place;
      await this.access.requireAny(keys[what], factoryId ? { factoryId } : undefined);
      return { entityType, factoryId, dir: uploadsDir(folder) };
    }
    const doc = await this.documents.findById(id);
    const keys = doc && KEYS[doc.type];
    if (!doc || !keys) throw notFound('المستند غير موجود', 'Document not found');
    const { factoryId } = doc;
    await this.access.requireAny(keys[what], {
      factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    return { entityType: 'Document', factoryId, dir: uploadsDir(keys.folder) };
  }

  async add(kind: AttachmentOwner, id: string, file: UploadedDocumentFile) {
    const userId = this.ctx.requireUserId();
    const { entityType, factoryId, dir } = await this.open(kind, id, 'add');
    if (!ALLOWED_TYPES.includes(file.mimetype))
      throw badRequest(
        'INVALID_FILE_TYPE',
        'نوع الملف غير مسموح (JPEG أو PNG أو PDF فقط)',
        undefined,
        'File type not allowed (JPEG, PNG or PDF only)',
      );
    if (file.size > MAX_BYTES)
      throw badRequest(
        'FILE_TOO_LARGE',
        'حجم الملف أكبر من 10 ميجابايت',
        undefined,
        'The file is larger than 10 MB',
      );
    await mkdir(dir, { recursive: true });
    const key = `${randomUUID()}-${file.originalname}`.replace(/[^\w.-]/g, '_');
    await writeFile(join(dir, key), file.buffer);
    return this.tx.run(async () => {
      const attachment = await this.attachments.create({
        entityType,
        entityId: id,
        storageKey: key,
        // Multer reads the name as latin1; browsers send it in UTF-8.
        fileName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
        mimeType: file.mimetype,
        sizeBytes: file.size,
        uploadedById: userId,
      });
      await this.audit.record({
        action: 'documents.attach',
        entityType,
        entityId: id,
        factoryId,
        before: null,
        after: { attachmentId: attachment.id, fileName: attachment.fileName },
      });
      return attachment;
    });
  }

  async list(kind: AttachmentOwner, id: string) {
    const { entityType } = await this.open(kind, id, 'read');
    return this.attachments.findOfEntity(entityType, id);
  }

  count(documentId: string) {
    return this.attachments.countOfEntity('Document', documentId);
  }

  async read(kind: AttachmentOwner, id: string, attachmentId: string) {
    const { entityType, dir } = await this.open(kind, id, 'read');
    const a = await this.attachments.findById(attachmentId);
    if (!a || a.entityType !== entityType || a.entityId !== id)
      throw notFound('الملف غير موجود', 'File not found');
    return { mimeType: a.mimeType, content: await readFile(join(dir, a.storageKey)) };
  }
}
