import { Injectable } from '@nestjs/common';
import { RoleRepository } from '../modules/rbac/role.repository';
import { FactoryRepository } from '../modules/structure/factory.repository';
import { WarehouseRepository } from '../modules/structure/warehouse.repository';

/** The lists every logged-in user needs for pickers. */
@Injectable()
export class MetaService {
  constructor(
    private readonly factories: FactoryRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly roles: RoleRepository,
  ) {}

  async scopes() {
    const [factories, warehouses] = await Promise.all([
      this.factories.findActiveNames(),
      this.warehouses.findActiveNames(),
    ]);
    return { factories, warehouses };
  }

  activeRoles() {
    return this.roles.findActiveNames();
  }
}
