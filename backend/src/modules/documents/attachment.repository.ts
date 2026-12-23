import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class AttachmentRepository extends BaseRepository {
  findById(id: string) {
    return this.db.attachment.findUnique({ where: { id } });
  }

  create(data: Prisma.AttachmentUncheckedCreateInput) {
    return this.db.attachment.create({ data });
  }
}
