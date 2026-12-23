import { AttachmentRepository } from '../modules/documents/attachment.repository';
import { AuditRepository } from '../modules/audit/audit.repository';
import { CategoryRepository } from '../modules/catalog/category.repository';
import { ColorRepository } from '../modules/catalog/color.repository';
import { CurrencyRepository } from '../modules/settings/currency.repository';
import { DelegationRepository } from '../modules/rbac/delegation.repository';
import { DesignRepository } from '../modules/designs/design.repository';
import { DocSequenceRepository } from '../modules/documents/numbering/doc-sequence.repository';
import { FactoryRepository } from '../modules/structure/factory.repository';
import { HealthRepository } from '../health/health.repository';
import { ImportJobRepository } from '../modules/imports/import-job.repository';
import { ItemBaseRepository } from '../modules/catalog/item-base.repository';
import { ItemRepository } from '../modules/catalog/item.repository';
import { LocationRepository } from '../modules/structure/location.repository';
import { NotificationRepository } from '../modules/notifications/notification.repository';
import { OverrideRepository } from '../modules/rbac/override.repository';
import { PartyRepository } from '../modules/parties/party.repository';
import { PermissionRepository } from '../modules/rbac/permission.repository';
import { RoleRepository } from '../modules/rbac/role.repository';
import { SessionRepository } from '../modules/auth/session.repository';
import { SettingRepository } from '../modules/settings/setting.repository';
import { UnitRepository } from '../modules/catalog/unit.repository';
import { UsageRepository } from '../modules/usage/usage.repository';
import { UserRepository } from '../modules/users/user.repository';
import { UserRoleRepository } from '../modules/users/user-role.repository';
import { WarehouseRepository } from '../modules/structure/warehouse.repository';

/** Every repository. PrismaModule provides them globally; they depend on nothing but the TransactionManager. */
export const REPOSITORIES = [
  AttachmentRepository,
  AuditRepository,
  CategoryRepository,
  ColorRepository,
  CurrencyRepository,
  DelegationRepository,
  DesignRepository,
  DocSequenceRepository,
  FactoryRepository,
  HealthRepository,
  ImportJobRepository,
  ItemBaseRepository,
  ItemRepository,
  LocationRepository,
  NotificationRepository,
  OverrideRepository,
  PartyRepository,
  PermissionRepository,
  RoleRepository,
  SessionRepository,
  SettingRepository,
  UnitRepository,
  UsageRepository,
  UserRepository,
  UserRoleRepository,
  WarehouseRepository,
];
