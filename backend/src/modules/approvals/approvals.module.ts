import { Global, Module } from '@nestjs/common';
import { ApprovalTaskProvider } from './approval-task.provider';
import { ApprovalService } from './approval.service';

/** Generic document approvals (ApprovalRule / Approval), reused by every module that needs a second sign-off. */
@Global()
@Module({ providers: [ApprovalService, ApprovalTaskProvider], exports: [ApprovalService, ApprovalTaskProvider] })
export class ApprovalsModule {}
