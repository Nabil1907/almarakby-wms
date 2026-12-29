import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

const PARAM = 'open';

/** The document whose drawer is open. A link with `?open=<id>` opens it, also when the page is already showing. */
export function useOpenDoc(initial: string | null = null) {
  const [params, setParams] = useSearchParams();
  const asked = params.get(PARAM);
  const [open, setOpen] = useState<string | null>(asked ?? initial);
  useEffect(() => {
    if (!asked) return;
    setOpen(asked);
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete(PARAM);
        return next;
      },
      { replace: true },
    );
  }, [asked, setParams]);
  return [open, useCallback((id: string | null) => setOpen(id), [])] as const;
}

const PAGES: Record<string, string> = {
  receipt: '/receipts',
  transfer: '/transfers',
  count: '/counts',
  order: '/orders',
  finished_receipt: '/finished/receipts',
  fabric_issue: '/fabric/issues',
  supplier_return: '/fabric/supplier-returns',
  reclassification: '/fabric/unclassified?tab=papers',
  customer_return: '/customer-returns',
  scrap: '/scrap',
  production: '/production',
};

/**
 * The page of a document a notification is about. Null when its kind has no page. Once its task is `done`, an
 * issue leads to its invoice and a receipt to its price, not to the lists they have left.
 */
export function notificationRoute(
  type: string,
  documentId: string | null,
  done = false,
): string | null {
  const [kind, what] = type.split('.');
  // `result.transfer` and `approval.transfer` are about a transfer, like `transfer.send`.
  const about = kind === 'result' || kind === 'approval' ? what : kind;
  if (type === 'finished_issue.invoice' && done)
    return documentId ? `/invoices?${PARAM}=of:${documentId}` : '/invoices';
  if (type === 'finished_issue.invoice')
    return documentId
      ? `/invoices?tab=waiting&${PARAM}=new:${documentId}`
      : '/invoices?tab=waiting';
  if (type === 'receipt.price')
    return documentId ? `/pricing?${done ? 'tab=priced&' : ''}${PARAM}=${documentId}` : '/pricing';
  // The storekeeper counts suits on the page of the receipts, which the count adds to.
  if (type === 'production.receive')
    return documentId && !done
      ? `/finished/receipts?${PARAM}=count:${documentId}`
      : '/finished/receipts';
  if (type === 'production.late') return '/production?late=1';
  const page = PAGES[about];
  if (!page) return null;
  if (!documentId) return page;
  return `${page}${page.includes('?') ? '&' : '?'}${PARAM}=${documentId}`;
}
