import type { DocumentType, PrismaClient } from '@prisma/client';
import type { PermissionKey } from '../../src/common/permissions';

const RULES: { docType: DocumentType; requiredPermission: PermissionKey }[] = [
  { docType: 'TRANSFER', requiredPermission: 'transfers.approve' }, // includes issues to WIP
  { docType: 'COUNT', requiredPermission: 'counts.approve' }, // count differences
  { docType: 'RECEIPT', requiredPermission: 'receipts.decide_shortage' }, // receipt shortages
  { docType: 'RECLASSIFICATION', requiredPermission: 'stock.opening_balance.post' }, // unknown-stock reclassification, Sprint 5 0b.5
  { docType: 'FABRIC_ISSUE', requiredPermission: 'fabric.issue.approve' }, // Sprint 6: all four kinds share one rule (see README#Assumptions)
  { docType: 'SUPPLIER_RETURN', requiredPermission: 'supplier_returns.approve' }, // Sprint 6
  { docType: 'CUSTOMER_RETURN', requiredPermission: 'customer_returns.approve' },
  { docType: 'SCRAP', requiredPermission: 'scrap.approve' },
];

/** Rules have no natural unique key: idempotent by (docType, factory = all, requiredPermission). */
export async function seedApprovalRules(prisma: PrismaClient): Promise<void> {
  for (const r of RULES) {
    const exists = await prisma.approvalRule.findFirst({
      where: { docType: r.docType, factoryId: null, requiredPermission: r.requiredPermission },
    });
    if (!exists) {
      await prisma.approvalRule.create({
        data: { ...r, factoryId: null, skipIfCreatorHasPermission: true },
      });
    }
  }
}
