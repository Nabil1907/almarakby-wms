import { Injectable } from '@nestjs/common';
import type { Approval, DocumentType } from '@prisma/client';
import { badRequest, conflict, notFound } from '../../common/errors';
import type { PermissionKey } from '../../common/permissions';
import { RequestContext } from '../../common/request-context';
import { NotificationService } from '../notifications/notification.service';
import { AccessService } from '../rbac/access.service';
import { PermissionService } from '../rbac/permission.service';
import { docNoOf } from '../stock/stock-view';
import { ApprovalRepository } from './approval.repository';
import { docTypeLabel } from './doc-type-labels';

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
  /** False when the caller tells the creator itself, in better words. */
  tellCreator?: boolean;
}

/**
 * Generic document approvals, reused by every module that needs a second person to sign off
 * (receipt shortages now; sales, transfers and counts reuse the same rule table and the same
 * service later). An `ApprovalRule` says which permission decides a document type (optionally
 * one factory only); `Approval` is the pending/decided row against one document.
 */
const alreadyDecided = () =>
  conflict(
    'APPROVAL_ALREADY_DECIDED',
    'تم البت في هذا الطلب من قبل',
    undefined,
    'This approval was already decided',
  );

@Injectable()
export class ApprovalService {
  constructor(
    private readonly access: AccessService,
    private readonly ctx: RequestContext,

    private readonly approvals: ApprovalRepository,
    private readonly perms: PermissionService,
    private readonly notifications: NotificationService,
  ) {}

  /** The document types that wait for an approval under the current rules. */
  activeDocTypes() {
    return this.approvals.findActiveDocTypes();
  }

  /**
   * Creates a PENDING approval from the rule that matches the document's type (a factory-specific
   * rule wins over a company-wide one). Returns null when no active rule applies: the caller then
   * has nothing to wait for.
   */
  async request(input: RequestApprovalInput): Promise<Approval | null> {
    const rules = await this.approvals.findActiveRules(input.docType, input.factoryId);
    if (rules.length === 0) return null;
    const rule =
      rules.find((r) => r.factoryId === input.factoryId) ?? rules.find((r) => r.factoryId === null);
    if (!rule) return null;
    return this.approvals.createPending(input.documentId, rule.id);
  }

  /** The same for documents that never post without an approval: refuses instead of returning null. */
  async requestAlways(input: RequestApprovalInput): Promise<Approval> {
    const approval = await this.request(input);
    if (!approval)
      throw conflict(
        'NO_APPROVAL_RULE',
        'مفيش قاعدة اعتماد شغالة للمستند ده، كلّم مدير النظام',
        { docType: input.docType },
        'No active approval rule for this document type; ask the system admin',
      );
    return approval;
  }

  /**
   * Checks the decider holds the rule's permission in the document's scope, records whether it
   * was via delegation, and refuses if the decider created the document.
   */
  async decide(input: DecideApprovalInput): Promise<Approval> {
    const userId = this.ctx.requireUserId();
    const approval = await this.approvals.findWithDocument(input.approvalId);
    if (!approval) throw notFound('طلب الاعتماد غير موجود', 'Approval not found');
    if (approval.decision !== 'PENDING') throw alreadyDecided();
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
    const saved = await this.approvals.saveDecision(approval.id, {
      decision: input.decision,
      decidedById: userId,
      viaDelegation: this.ctx.viaDelegation,
      reason: input.reason ?? null,
    });
    if (!saved) throw alreadyDecided();
    if (input.tellCreator !== false) await this.tellCreator(approval.document, input);
    return saved;
  }

  /** The answer goes to whoever asked for it. */
  private async tellCreator(
    doc: NonNullable<Awaited<ReturnType<ApprovalRepository['findWithDocument']>>>['document'],
    { decision, reason }: DecideApprovalInput,
  ) {
    const label = docTypeLabel(doc.type);
    const no = docNoOf(doc) ?? '';
    const why = reason ? `: ${reason}` : '';
    const approved = decision === 'APPROVED';
    await this.notifications.notify([doc.createdById], {
      type: `result.${doc.type.toLowerCase()}`,
      documentId: doc.id,
      titleAr: approved ? `اتوافق على ${label.ar} ${no}` : `اترفض ${label.ar} ${no}${why}`,
      titleEn: approved ? `${label.en} ${no} was approved` : `${label.en} ${no} was refused${why}`,
    });
  }

  /** Every PENDING approval the user may decide (holds the rule's permission in the document's scope). */
  async listPendingFor(userId: string): Promise<Approval[]> {
    const pending = await this.approvals.findAllPending();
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
