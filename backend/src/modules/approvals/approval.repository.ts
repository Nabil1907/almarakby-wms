import { Injectable } from '@nestjs/common';
import type { DocumentType } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class ApprovalRepository extends BaseRepository {
  /** Active rules for the document type: the factory's own and the company-wide ones. */
  findActiveRules(docType: DocumentType, factoryId: string) {
    return this.db.approvalRule.findMany({
      where: { docType, isActive: true, OR: [{ factoryId }, { factoryId: null }] },
    });
  }

  /** The document types that need an approval now. */
  async findActiveDocTypes(): Promise<DocumentType[]> {
    const rows = await this.db.approvalRule.findMany({
      where: { isActive: true },
      distinct: ['docType'],
      orderBy: { docType: 'asc' },
      select: { docType: true },
    });
    return rows.map((r) => r.docType);
  }

  createPending(documentId: string, ruleId: string) {
    return this.db.approval.create({ data: { documentId, ruleId } });
  }

  findWithDocument(id: string) {
    return this.db.approval.findUnique({
      where: { id },
      include: { rule: true, document: { include: { factory: true } } },
    });
  }

  findPendingOfDocument(documentId: string) {
    return this.db.approval.findFirst({ where: { documentId, decision: 'PENDING' } });
  }

  /** Everything pending on documents `userId` did not create, oldest first. */
  findPendingNotCreatedBy(userId: string) {
    return this.db.approval.findMany({
      where: { decision: 'PENDING', document: { createdById: { not: userId } } },
      include: { document: { include: { factory: true } }, rule: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  findAllPending() {
    return this.db.approval.findMany({
      where: { decision: 'PENDING' },
      include: { rule: true, document: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Only while it is still pending: of two decisions at once the second gets null. */
  async saveDecision(
    id: string,
    d: {
      decision: 'APPROVED' | 'REJECTED';
      decidedById: string;
      viaDelegation: boolean;
      reason: string | null;
    },
  ) {
    const { count } = await this.db.approval.updateMany({
      where: { id, decision: 'PENDING' },
      data: { ...d, decidedAt: new Date() },
    });
    return count ? this.db.approval.findUniqueOrThrow({ where: { id } }) : null;
  }
}
