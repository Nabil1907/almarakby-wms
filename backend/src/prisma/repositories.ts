import { ApprovalRepository } from '../modules/approvals/approval.repository';
import { AttachmentRepository } from '../modules/documents/attachment.repository';
import { AuditRepository } from '../modules/audit/audit.repository';
import { BalanceRepository } from '../modules/stock/balance.repository';
import { CategoryRepository } from '../modules/catalog/category.repository';
import { ColorRepository } from '../modules/catalog/color.repository';
import { CostLayerRepository } from '../modules/stock/cost-layer.repository';
import { CurrencyRepository } from '../modules/settings/currency.repository';
import { DelegationRepository } from '../modules/rbac/delegation.repository';
import { DesignRepository } from '../modules/designs/design.repository';
import { DocSequenceRepository } from '../modules/documents/numbering/doc-sequence.repository';
import { DocumentLineRepository } from '../modules/documents/document-line.repository';
import { DocumentRepository } from '../modules/documents/document.repository';
import { FactoryRepository } from '../modules/structure/factory.repository';
import { HealthRepository } from '../health/health.repository';
import { ImportJobRepository } from '../modules/imports/import-job.repository';
import { ItemBaseRepository } from '../modules/catalog/item-base.repository';
import { ItemRepository } from '../modules/catalog/item.repository';
import { LocationRepository } from '../modules/structure/location.repository';
import { MovementRepository } from '../modules/stock/movement.repository';
import { NotificationRepository } from '../modules/notifications/notification.repository';
import { OpeningBalanceRepository } from '../modules/stock/opening-balance/opening-balance.repository';
import { OverrideRepository } from '../modules/rbac/override.repository';
import { PartyRepository } from '../modules/parties/party.repository';
import { PermissionRepository } from '../modules/rbac/permission.repository';
import { ReceiptRepository } from '../modules/receipts/receipt.repository';
import { ReclassificationRepository } from '../modules/stock/reclassification/reclassification.repository';
import { RoleRepository } from '../modules/rbac/role.repository';
import { RollRepository } from '../modules/stock/roll.repository';
import { SessionRepository } from '../modules/auth/session.repository';
import { SettingRepository } from '../modules/settings/setting.repository';
import { StockIntegrityRepository } from '../modules/stock/stock-integrity.repository';
import { TransitLotRepository } from '../modules/stock/transit-lot.repository';
import { UnitRepository } from '../modules/catalog/unit.repository';
import { UsageRepository } from '../modules/usage/usage.repository';
import { UserRepository } from '../modules/users/user.repository';
import { UserRoleRepository } from '../modules/users/user-role.repository';
import { WarehouseRepository } from '../modules/structure/warehouse.repository';

/** Every repository. PrismaModule provides them globally; they depend on nothing but the TransactionManager. */
export const REPOSITORIES = [
  ApprovalRepository,
  AttachmentRepository,
  AuditRepository,
  BalanceRepository,
  CategoryRepository,
  ColorRepository,
  CostLayerRepository,
  CurrencyRepository,
  DelegationRepository,
  DesignRepository,
  DocSequenceRepository,
  DocumentLineRepository,
  DocumentRepository,
  FactoryRepository,
  HealthRepository,
  ImportJobRepository,
  ItemBaseRepository,
  ItemRepository,
  LocationRepository,
  MovementRepository,
  NotificationRepository,
  OpeningBalanceRepository,
  OverrideRepository,
  PartyRepository,
  PermissionRepository,
  ReceiptRepository,
  ReclassificationRepository,
  RoleRepository,
  RollRepository,
  SessionRepository,
  SettingRepository,
  StockIntegrityRepository,
  TransitLotRepository,
  UnitRepository,
  UsageRepository,
  UserRepository,
  UserRoleRepository,
  WarehouseRepository,
];
