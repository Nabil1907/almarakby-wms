import { Module } from '@nestjs/common';
import { ApprovalTaskProvider } from '../approvals/approval-task.provider';
import { FinishedModule } from '../finished/finished.module';
import { FinishedIssueTaskProvider } from '../finished/finished-issue-task.provider';
import { ReceiptsModule } from '../receipts/receipts.module';
import { ReceiptsTaskProvider } from '../receipts/receipts-task.provider';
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
  imports: [ReceiptsModule, FinishedModule],
  controllers: [TasksController],
  providers: [
    TaskService,
    {
      provide: TASK_PROVIDERS,
      useFactory: (receipts: ReceiptsTaskProvider, finishedIssue: FinishedIssueTaskProvider, approvals: ApprovalTaskProvider) => [receipts, finishedIssue, approvals],
      inject: [ReceiptsTaskProvider, FinishedIssueTaskProvider, ApprovalTaskProvider],
    },
  ],
})
export class TasksModule {}
