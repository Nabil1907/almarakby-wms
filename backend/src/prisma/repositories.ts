import { AccountRepository } from '../modules/accounts/account.repository';
import { ApprovalRepository } from '../modules/approvals/approval.repository';
import { AttachmentRepository } from '../modules/documents/attachment.repository';
import { AuditRepository } from '../modules/audit/audit.repository';
import { BalanceRepository } from '../modules/stock/balance.repository';
import { CartelaRepository } from '../modules/cartelas/cartela.repository';
import { CategoryRepository } from '../modules/catalog/category.repository';
import { ColorRepository } from '../modules/catalog/color.repository';
import { CostLayerRepository } from '../modules/stock/cost-layer.repository';
import { CountRepository } from '../modules/counts/count.repository';
import { GoodsNoteRepository } from '../modules/goods-notes/goods-note.repository';
import { CurrencyRepository } from '../modules/settings/currency.repository';
import { CustomerFabricOrderRepository } from '../modules/fabric/customer-fabric-order.repository';
import { CuttingReturnRepository } from '../modules/fabric/cutting-return.repository';
import { DelegationRepository } from '../modules/rbac/delegation.repository';
import { DesignRepository } from '../modules/designs/design.repository';
import { DocSequenceRepository } from '../modules/documents/numbering/doc-sequence.repository';
import { DocumentLineRepository } from '../modules/documents/document-line.repository';
import { DocumentRepository } from '../modules/documents/document.repository';
import { FabricIssueRepository } from '../modules/fabric/fabric-issue.repository';
import { FactoryRepository } from '../modules/structure/factory.repository';
import { FinishedIssueRepository } from '../modules/finished/finished-issue.repository';
import { FinishedReceiptRepository } from '../modules/finished/finished-receipt.repository';
import { HealthRepository } from '../health/health.repository';
import { ImportJobRepository } from '../modules/imports/import-job.repository';
import { InvoiceRepository } from '../modules/sales/invoice.repository';
import { ItemBaseRepository } from '../modules/catalog/item-base.repository';
import { ItemRepository } from '../modules/catalog/item.repository';
import { LocationRepository } from '../modules/structure/location.repository';
import { MovementRepository } from '../modules/stock/movement.repository';
import { NotificationRepository } from '../modules/notifications/notification.repository';
import { OpeningBalanceRepository } from '../modules/stock/opening-balance/opening-balance.repository';
import { OverrideRepository } from '../modules/rbac/override.repository';
import { PartyRepository } from '../modules/parties/party.repository';
import { PermissionRepository } from '../modules/rbac/permission.repository';
import { PriceListRepository } from '../modules/sales/price-list.repository';
import { ProductionHandoverRepository } from '../modules/production/production-handover.repository';
import { ProductionMoveRepository } from '../modules/production/production-move.repository';
import { ProductionOutputRepository } from '../modules/production/production-output.repository';
import { ProductionTagRepository } from '../modules/production/production-tag.repository';
import { ProductionStageRepository } from '../modules/production/production-stage.repository';
import { ReceiptPriceRepository } from '../modules/costing/receipt-price.repository';
import { ReceiptRepository } from '../modules/receipts/receipt.repository';
import { ReclassificationRepository } from '../modules/stock/reclassification/reclassification.repository';
import { ReportRepository } from '../modules/reports/report.repository';
import { RoleRepository } from '../modules/rbac/role.repository';
import { RollRepository } from '../modules/stock/roll.repository';
import { SalesOrderRepository } from '../modules/sales/sales-order.repository';
import { SeriesRepository } from '../modules/finished/series.repository';
import { StageSupervisorRepository } from '../modules/production/stage-supervisor.repository';
import { SessionRepository } from '../modules/auth/session.repository';
import { SettingRepository } from '../modules/settings/setting.repository';
import { StockIntegrityRepository } from '../modules/stock/stock-integrity.repository';
import { SupplierReturnRepository } from '../modules/fabric/supplier-return.repository';
import { TransferRepository } from '../modules/transfers/transfer.repository';
import { TransitLotRepository } from '../modules/stock/transit-lot.repository';
import { UnitRepository } from '../modules/catalog/unit.repository';
import { UsageRepository } from '../modules/usage/usage.repository';
import { UserRepository } from '../modules/users/user.repository';
import { UserRoleRepository } from '../modules/users/user-role.repository';
import { WageAccountRepository } from '../modules/wages/wage-account.repository';
import { WageAdvanceRepository } from '../modules/wages/wage-advance.repository';
import { WagePriceRepository } from '../modules/wages/wage-price.repository';
import { WageSettlementRepository } from '../modules/wages/wage-settlement.repository';
import { WorkerRepository } from '../modules/production/worker.repository';
import { WorkstationRepository } from '../modules/production/workstation.repository';
import { WarehouseRepository } from '../modules/structure/warehouse.repository';

/** Every repository. PrismaModule provides them globally; they depend on nothing but the TransactionManager. */
export const REPOSITORIES = [
  AccountRepository,
  ApprovalRepository,
  AttachmentRepository,
  AuditRepository,
  BalanceRepository,
  CartelaRepository,
  CategoryRepository,
  ColorRepository,
  CostLayerRepository,
  CountRepository,
  GoodsNoteRepository,
  CurrencyRepository,
  CustomerFabricOrderRepository,
  CuttingReturnRepository,
  DelegationRepository,
  DesignRepository,
  DocSequenceRepository,
  DocumentLineRepository,
  DocumentRepository,
  FabricIssueRepository,
  FactoryRepository,
  FinishedIssueRepository,
  FinishedReceiptRepository,
  HealthRepository,
  ImportJobRepository,
  InvoiceRepository,
  ItemBaseRepository,
  ItemRepository,
  LocationRepository,
  MovementRepository,
  NotificationRepository,
  OpeningBalanceRepository,
  OverrideRepository,
  PartyRepository,
  PermissionRepository,
  PriceListRepository,
  ProductionHandoverRepository,
  ProductionMoveRepository,
  ProductionOutputRepository,
  ProductionStageRepository,
  ProductionTagRepository,
  ReceiptPriceRepository,
  ReceiptRepository,
  ReclassificationRepository,
  ReportRepository,
  RoleRepository,
  RollRepository,
  SalesOrderRepository,
  SeriesRepository,
  SessionRepository,
  SettingRepository,
  StageSupervisorRepository,
  StockIntegrityRepository,
  SupplierReturnRepository,
  TransferRepository,
  TransitLotRepository,
  UnitRepository,
  UsageRepository,
  UserRepository,
  UserRoleRepository,
  WageAccountRepository,
  WageAdvanceRepository,
  WagePriceRepository,
  WageSettlementRepository,
  WarehouseRepository,
  WorkerRepository,
  WorkstationRepository,
];
