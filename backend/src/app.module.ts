import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ClsModule } from 'nestjs-cls';
import { RequestContextModule } from './common/request-context';
import {
  RequestIdMiddleware,
  ensureRequestId,
  type RequestWithId,
} from './common/request-id.middleware';
import { ConfigModule } from './config/config.module';
import { HealthModule } from './health/health.module';
import { MetaModule } from './meta/meta.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { CartelasModule } from './modules/cartelas/cartelas.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { CostingModule } from './modules/costing/costing.module';
import { GoodsNotesModule } from './modules/goods-notes/goods-notes.module';
import { CountsModule } from './modules/counts/counts.module';
import { LabelsModule } from './modules/labels/labels.module';
import { ImportsModule } from './modules/imports/imports.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { DesignsModule } from './modules/designs/designs.module';
import { ProductionModule } from './modules/production/production.module';
import { FabricModule } from './modules/fabric/fabric.module';
import { FinishedModule } from './modules/finished/finished.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OutworkModule } from './modules/outwork/outwork.module';
import { PartiesModule } from './modules/parties/parties.module';
import { RbacModule } from './modules/rbac/rbac.module';
import { ReclassificationModule } from './modules/stock/reclassification/reclassification.module';
import { ReceiptsModule } from './modules/receipts/receipts.module';
import { AccountsModule } from './modules/accounts/accounts.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SalesModule } from './modules/sales/sales.module';
import { SettingsModule } from './modules/settings/settings.module';
import { StockModule } from './modules/stock/stock.module';
import { StructureModule } from './modules/structure/structure.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { TransfersModule } from './modules/transfers/transfers.module';
import { UsageModule } from './modules/usage/usage.module';
import { UsersModule } from './modules/users/users.module';
import { WagesModule } from './modules/wages/wages.module';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';

@Module({
  imports: [
    ConfigModule,
    ClsModule.forRoot({
      global: true,
      middleware: {
        mount: true,
        setup: (cls, req: RequestWithId) => {
          cls.set('requestId', ensureRequestId(req, req.res));
          cls.set('ip', req.ip);
          cls.set('userAgent', req.header('user-agent'));
        },
      },
    }),
    RequestContextModule,
    PrismaModule,
    RedisModule,
    HealthModule,
    MetaModule,
    // business modules (empty shells in Sprint 0)
    AuthModule,
    RbacModule,
    AuditModule,
    UsersModule,
    UsageModule,
    StructureModule,
    CatalogModule,
    CartelasModule,
    ImportsModule,
    LabelsModule,
    PartiesModule,
    StockModule,
    ReclassificationModule,
    DocumentsModule,
    DesignsModule,
    ReceiptsModule,
    FinishedModule,
    ProductionModule,
    WagesModule,
    FabricModule,
    SalesModule,
    TransfersModule,
    CountsModule,
    GoodsNotesModule,
    CostingModule,
    OutworkModule,
    ApprovalsModule,
    AccountsModule,
    ReportsModule,
    NotificationsModule,
    SettingsModule,
    TasksModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
