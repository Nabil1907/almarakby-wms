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

/** The page of a document a notification is about. Null when its kind has no page. */
export function notificationRoute(type: string, documentId: string | null): string | null {
  const page = { receipt: '/receipts', count: '/counts' }[type.split('.')[0]];
  if (!page) return null;
  return documentId ? `${page}?${PARAM}=${documentId}` : page;
}
