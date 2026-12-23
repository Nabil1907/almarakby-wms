import { Injectable } from '@nestjs/common';
import type { Approval, DocumentType } from '@prisma/client';
import { badRequest, conflict, notFound } from '../../common/errors';
import type { PermissionKey } from '../../common/permissions';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AccessService } from '../rbac/access.service';
import { PermissionService } from '../rbac/permission.service';

export interface RequestApprovalInput {
  documentId: string;
  docType: DocumentType;
  /** The document's factory, to prefer a factory-specific rule over a company-wide one. */
  factoryId: string;
}

export interface DecideApprovalInput {
  approvalId: string;
  decision: 'APPROVED' | 'REJECTED';
  reason?: string | null;
}

/**
 * Generic document approvals, reused by every module that needs a second person to sign off
 * (receipt shortages now; sales, transfers and counts reuse the same rule table and the same
 * service later). An `ApprovalRule` says which permission decides a document type (optionally
 * one factory only); `Approval` is the pending/decided row against one document.
 */
@Injectable()
export class ApprovalService {
  constructor(
    private readonly access: AccessService,
    private readonly ctx: RequestContext,
    private readonly tx: TransactionManager,
    private readonly perms: PermissionService,
  ) {}

  /**
   * Creates a PENDING approval from the rule that matches the document's type (a factory-specific
   * rule wins over a company-wide one). Returns null when no active rule applies: the caller then
   * has nothing to wait for.
   */
  async request(input: RequestApprovalInput): Promise<Approval | null> {
    const rules = await this.tx.client.approvalRule.findMany({
      where: {
        docType: input.docType,
        isActive: true,
        OR: [{ factoryId: input.factoryId }, { factoryId: null }],
      },
    });
    if (rules.length === 0) return null;
    const rule =
      rules.find((r) => r.factoryId === input.factoryId) ?? rules.find((r) => r.factoryId === null);
    if (!rule) return null;
    return this.tx.client.approval.create({
      data: { documentId: input.documentId, ruleId: rule.id },
    });
  }

  /**
   * Checks the decider holds the rule's permission in the document's scope, records whether it
   * was via delegation, and refuses if the decider created the document.
   */
  async decide(input: DecideApprovalInput): Promise<Approval> {
    const userId = this.ctx.requireUserId();
    const approval = await this.tx.client.approval.findUnique({
      where: { id: input.approvalId },
      include: { rule: true, document: true },
    });
    if (!approval) throw notFound('طلب الاعتماد غير موجود', 'Approval not found');
    if (approval.decision !== 'PENDING')
      throw conflict(
        'APPROVAL_ALREADY_DECIDED',
        'تم البت في هذا الطلب من قبل',
        undefined,
        'This approval was already decided',
      );
    if (approval.document.createdById === userId)
      throw badRequest(
        'CANNOT_APPROVE_OWN',
        'لا يمكنك البت في مستند أنشأته بنفسك',
        undefined,
        'You cannot decide on a document you created yourself',
      );
    await this.access.require(approval.rule.requiredPermission as PermissionKey, {
      factoryId: approval.document.factoryId,
      warehouseId: approval.document.warehouseId ?? undefined,
    });
    return this.tx.client.approval.update({
      where: { id: approval.id },
      data: {
        decision: input.decision,
        decidedById: userId,
        decidedAt: new Date(),
        viaDelegation: this.ctx.viaDelegation,
        reason: input.reason ?? null,
      },
    });
  }

  /** Every PENDING approval the user may decide (holds the rule's permission in the document's scope). */
  async listPendingFor(userId: string): Promise<Approval[]> {
    const pending = await this.tx.client.approval.findMany({
      where: { decision: 'PENDING' },
      include: { rule: true, document: true },
      orderBy: { createdAt: 'asc' },
    });
    const snap = await this.perms.snapshot(userId);
    const out: Approval[] = [];
    for (const a of pending) {
      if (a.document.createdById === userId) continue;
      const scopes = snap.permissions[a.rule.requiredPermission]?.scopes ?? [];
      const inScope = scopes.some(
        (s) =>
          s.type === 'ALL' ||
          (s.type === 'FACTORY' && s.factoryId === a.document.factoryId) ||
          (s.type === 'WAREHOUSE' &&
            a.document.warehouseId &&
            s.warehouseId === a.document.warehouseId),
      );
      if (inScope) out.push(a);
    }
    return out;
  }
}
