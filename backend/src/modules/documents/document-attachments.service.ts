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

/** Photos and scans attached to a stock document. */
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

  private async open(documentId: string, what: 'add' | 'read') {
    const doc = await this.documents.findById(documentId);
    const keys = doc && KEYS[doc.type];
    if (!doc || !keys) throw notFound('المستند غير موجود', 'Document not found');
    await this.access.requireAny(keys[what], {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    return { doc, dir: uploadsDir(keys.folder) };
  }

  async add(documentId: string, file: UploadedDocumentFile) {
    const userId = this.ctx.requireUserId();
    const { doc, dir } = await this.open(documentId, 'add');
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
        entityType: 'Document',
        entityId: documentId,
        storageKey: key,
        // Multer reads the name as latin1; browsers send it in UTF-8.
        fileName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
        mimeType: file.mimetype,
        sizeBytes: file.size,
        uploadedById: userId,
      });
      await this.audit.record({
        action: 'documents.attach',
        entityType: 'Document',
        entityId: documentId,
        factoryId: doc.factoryId,
        before: null,
        after: { attachmentId: attachment.id, fileName: attachment.fileName },
      });
      return attachment;
    });
  }

  async list(documentId: string) {
    await this.open(documentId, 'read');
    return this.attachments.findOfEntity('Document', documentId);
  }

  count(documentId: string) {
    return this.attachments.countOfEntity('Document', documentId);
  }

  async read(documentId: string, attachmentId: string) {
    const { dir } = await this.open(documentId, 'read');
    const a = await this.attachments.findById(attachmentId);
    if (!a || a.entityType !== 'Document' || a.entityId !== documentId)
      throw notFound('الملف غير موجود', 'File not found');
    return { mimeType: a.mimeType, content: await readFile(join(dir, a.storageKey)) };
  }
}
