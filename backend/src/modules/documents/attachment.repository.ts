import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import type { PhotoKind } from './photo-kinds';

@Injectable()
export class AttachmentRepository extends BaseRepository {
  findById(id: string) {
    return this.db.attachment.findUnique({ where: { id } });
  }

  create(data: Prisma.AttachmentUncheckedCreateInput) {
    return this.db.attachment.create({ data });
  }

  countOfEntity(entityType: string, entityId: string) {
    return this.db.attachment.count({ where: { entityType, entityId } });
  }

  /** The factory a photo of this record belongs to (none for an item, which both share); null when there is no such record. */
  async findPlace(kind: PhotoKind, id: string): Promise<{ factoryId?: string } | null> {
    if (kind === 'items')
      return (await this.db.item.findUnique({ where: { id }, select: { id: true } })) && {};
    if (kind === 'fabric-order-lines') {
      const line = await this.db.customerFabricOrderLine.findUnique({
        where: { id },
        select: { order: { select: { factoryId: true } } },
      });
      return line && line.order;
    }
    const invoice = await this.db.salesInvoice.findUnique({
      where: { id },
      select: { issueDocument: { select: { factoryId: true } } },
    });
    return invoice && invoice.issueDocument;
  }

  /** Newest first. */
  findOfEntity(entityType: string, entityId: string) {
    return this.db.attachment.findMany({
      where: { entityType, entityId },
      orderBy: { createdAt: 'desc' },
    });
  }
}
