import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ApprovalTaskProvider } from '../approvals/approval-task.provider';
import { CostingModule } from '../costing/costing.module';
import { PricingTaskProvider } from '../costing/pricing-task.provider';
import { FinishedModule } from '../finished/finished.module';
import { FinishedIssueTaskProvider } from '../finished/finished-issue-task.provider';
import { OrderIssueTaskProvider } from '../finished/order-issue-task.provider';
import { ProductionModule } from '../production/production.module';
import { StoreTaskProvider } from '../production/store-task.provider';
import { ReceiptsModule } from '../receipts/receipts.module';
import { ReceiptsTaskProvider } from '../receipts/receipts-task.provider';
import { TransferTaskProvider } from '../transfers/transfer-task.provider';
import { TransfersModule } from '../transfers/transfers.module';
import { TaskNotifier, TaskNotifierInterceptor } from './task-notifier';
import { TaskService } from './task.service';
import { TasksController } from './tasks.controller';
import { TASK_PROVIDERS } from './task.types';

/**
 * `GET /me/tasks`. Each module that has tasks exports its own TaskProvider and is listed here
 * (imported module + injected into the TASK_PROVIDERS factory below) — the only place that needs
 * to change when a later sprint adds its own provider. `ApprovalTaskProvider` is generic (reads the
 * shared `Approval` table) and covers every document type's pending approval, not just one module's.
 */
@Module({
  imports: [ReceiptsModule, FinishedModule, TransfersModule, CostingModule, ProductionModule],
  controllers: [TasksController],
  providers: [
    TaskService,
    TaskNotifier,
    { provide: APP_INTERCEPTOR, useClass: TaskNotifierInterceptor },
    {
      provide: TASK_PROVIDERS,
      useFactory: (
        receipts: ReceiptsTaskProvider,
        finishedIssue: FinishedIssueTaskProvider,
        transfers: TransferTaskProvider,
        approvals: ApprovalTaskProvider,
        pricing: PricingTaskProvider,
        orders: OrderIssueTaskProvider,
        store: StoreTaskProvider,
      ) => [receipts, finishedIssue, transfers, approvals, pricing, orders, store],
      inject: [
        ReceiptsTaskProvider,
        FinishedIssueTaskProvider,
        TransferTaskProvider,
        ApprovalTaskProvider,
        PricingTaskProvider,
        OrderIssueTaskProvider,
        StoreTaskProvider,
      ],
    },
  ],
})
export class TasksModule {}
