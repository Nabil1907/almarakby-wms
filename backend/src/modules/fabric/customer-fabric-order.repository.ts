import { Injectable } from '@nestjs/common';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class CustomerFabricOrderRepository extends BaseRepository {
  findById(id: string) {
    return this.db.customerFabricOrder.findUnique({ where: { id } });
  }
}
