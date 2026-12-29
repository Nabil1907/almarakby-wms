import { getLang } from './lang';
import { notificationRoute } from './open-doc';
import type { MyTask } from './receipts';

/** Where "review" sends you for each task type — the real screen that can decide it. */
const ROUTE_FOR_TYPE: Record<string, string> = {
  'receipt.confirm': '/receipts',
  'receipt.returned': '/receipts',
  'receipt.shortage': '/receipts',
  'approval.transfer': '/transfers',
  'transfer.send': '/transfers',
  'transfer.receive': '/transfers',
  'transfer.difference': '/transfers',
  'receipt.price': '/pricing',
  'order.issue': '/orders',
  'finished_issue.invoice': '/invoices?tab=waiting',
  'production.receive': '/finished/receipts',
  'approval.finished_receipt': '/finished/receipts',
  'approval.finished_issue': '/orders',
  'approval.fabric_issue': '/fabric/issues?status=PENDING_APPROVAL',
  'approval.supplier_return': '/fabric/supplier-returns?status=PENDING_APPROVAL',
  'approval.reclassification': '/fabric/unclassified?tab=papers',
  'approval.count': '/counts?status=PENDING_APPROVAL',
  'count.recount': '/counts?status=DRAFT',
  'approval.customer_return': '/customer-returns?status=PENDING_APPROVAL',
  'approval.scrap': '/scrap?status=PENDING_APPROVAL',
};
export const taskRoute = (type: string) => ROUTE_FOR_TYPE[type] ?? '/approvals';
/** The document itself, opened on its page; the page alone when that kind cannot be opened by a link. */
export const taskLink = (t: MyTask) => notificationRoute(t.type, t.documentId) ?? taskRoute(t.type);
export const taskKey = (t: MyTask) => `${t.type}:${t.documentId}`;
export const taskTitle = (t: MyTask, lang = getLang()) => (lang === 'en' ? t.titleEn : t.titleAr);

const NAV_KEY: Record<string, string> = {
  '/receipts': 'receipts',
  '/transfers': 'transfers',
  '/pricing': 'pricing',
  '/invoices': 'invoices',
  '/finished/receipts': 'finishedReceipts',
  '/orders': 'orders',
  '/fabric/issues': 'fabricIssues',
  '/fabric/supplier-returns': 'supplierReturns',
  '/fabric/unclassified': 'unclassified',
  '/counts': 'counts',
  '/customer-returns': 'customerReturns',
  '/scrap': 'scrap',
};

/**
 * Sidebar numbers. The dashboard and the approvals page both show every task, so both carry the full
 * count; a section carries only its own.
 */
export function taskBadges(tasks: MyTask[] | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (!tasks?.length) return out;
  out.dash = out.approvals = tasks.length;
  for (const t of tasks) {
    const key = NAV_KEY[taskRoute(t.type).split('?')[0]];
    if (key) out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}
