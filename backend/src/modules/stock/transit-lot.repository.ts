import { Injectable } from '@nestjs/common';
import type { Prisma, TransitLot } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class TransitLotRepository extends BaseRepository {
  create(data: Prisma.TransitLotUncheckedCreateInput) {
    return this.db.transitLot.create({ data });
  }

  /** What a transfer still has on the road, oldest first per item, locked. */
  async lockOpenOfDocument(documentId: string): Promise<TransitLot[]> {
    const rows = await this.db.$queryRaw<{ id: string }[]>`
      SELECT id FROM transit_lots WHERE document_id = ${documentId}::uuid AND qty_remaining > 0
      ORDER BY item_id, owner_customer_id NULLS FIRST, created_at, id FOR UPDATE`;
    if (rows.length === 0) return [];
    return this.db.transitLot.findMany({
      where: { id: { in: rows.map((l) => l.id) } },
      orderBy: [{ itemId: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  async saveRemaining(id: string, qtyRemaining: string): Promise<void> {
    await this.db.transitLot.update({ where: { id }, data: { qtyRemaining } });
  }
}
