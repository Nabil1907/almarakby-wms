import {
  IconArrowsExchange,
  IconBell,
  IconChecks,
  IconClipboardList,
  IconFileInvoice,
  IconLayoutKanban,
  IconPackageImport,
  IconScissors,
  IconShoppingCart,
  IconTrash,
  IconTruckReturn,
} from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { S } from '../i18n';
import { useLang } from '../lib/lang';
import { formatAgo, formatDateTime, formatNumber } from '../lib/format';
import { notificationRoute } from '../lib/open-doc';
import {
  markAllNotificationsRead,
  markNotificationRead,
  useMyNotifications,
  type MyNotification,
} from '../lib/receipts';

const ICONS: Record<string, typeof IconBell> = {
  receipt: IconPackageImport,
  finished_receipt: IconPackageImport,
  transfer: IconArrowsExchange,
  count: IconClipboardList,
  order: IconShoppingCart,
  finished_issue: IconFileInvoice,
  fabric_issue: IconScissors,
  supplier_return: IconTruckReturn,
  customer_return: IconTruckReturn,
  scrap: IconTrash,
  production: IconLayoutKanban,
};
function KindIcon({ type }: { type: string }) {
  const [kind, what] = type.split('.');
  // `approval.transfer` and `result.transfer` are about a transfer.
  const Icon = ICONS[kind === 'approval' || kind === 'result' ? what : kind] ?? IconBell;
  return <Icon size={20} aria-hidden />;
}

/** The lists something new may belong to. Forms and open documents keep what they were given. */
const isList = (key: readonly unknown[]) =>
  key[1] === 'list' || key[1] === 'waiting' || key[0] === 'pricing' || key[0] === 'approvals';

/** Bell with an unread badge; opens a short list, marks a notification read and navigates to it on click. */
export function NotificationBell() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const lang = useLang();
  const { data } = useMyNotifications();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const items = data ?? [];
  const unread = items.filter((n) => !n.readAt).length;

  // Something new on the bell is usually something new to do: the home, the menu numbers and the open list follow it.
  // The same goes for something somebody else has just finished.
  const newest = items[0] && `${items[0].id}:${items.filter((n) => n.doneAt).length}`;
  const seen = useRef(newest);
  useEffect(() => {
    if (seen.current && newest && newest !== seen.current) {
      void qc.invalidateQueries({ queryKey: ['me', 'tasks'] });
      void qc.invalidateQueries({ predicate: (q) => isList(q.queryKey) });
    }
    seen.current = newest;
  }, [newest, qc]);

  const onReadAll = async () => {
    // Not worth an error message: what could not be marked stays unread.
    await markAllNotificationsRead().catch(() => undefined);
    await qc.invalidateQueries({ queryKey: ['me', 'notifications'] });
  };

  const onPick = async (n: MyNotification) => {
    setOpen(false);
    const to = notificationRoute(n.type, n.payload.documentId, !!n.doneAt);
    // Somebody else just changed it: nothing on that page may come from what was read before.
    void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
    if (to) navigate(to);
    if (n.readAt) return;
    await markNotificationRead(n.id).catch(() => undefined);
    await qc.invalidateQueries({ queryKey: ['me', 'notifications'] });
  };

  return (
    <div className="ds-notif" ref={box} style={{ position: 'relative' }}>
      <button
        type="button"
        className="ds-btn ghost sm"
        onClick={() => setOpen((v) => !v)}
        aria-label={S.ds.notifications}
      >
        <IconBell size={18} aria-hidden />
        {unread > 0 && <span className="ds-badge">{unread}</span>}
      </button>
      {open && (
        <div className="ds-notif-pop" role="dialog" aria-label={S.ds.notifications}>
          <div className="ds-notif-hd">
            <b>{S.ds.notifications}</b>
            {unread > 0 && (
              <>
                <span className="ds-badge soft">{S.ds.unreadCount(formatNumber(unread))}</span>
                <button type="button" className="ds-notif-all" onClick={() => void onReadAll()}>
                  <IconChecks size={16} aria-hidden />
                  {S.ds.markAllRead}
                </button>
              </>
            )}
          </div>
          <div className="ds-notif-list">
            {items.length === 0 ? (
              <p className="ds-muted" style={{ padding: 16, margin: 0 }}>
                {S.ds.noNotifications}
              </p>
            ) : (
              items.slice(0, 20).map((n) => (
                <button
                  type="button"
                  key={n.id}
                  className={`ds-notif-row${n.readAt ? '' : ' unread'}${n.doneAt ? ' done' : ''}`}
                  onClick={() => void onPick(n)}
                >
                  <span className="ico">
                    <KindIcon type={n.type} />
                  </span>
                  <span className="txt">
                    <span className="ttl">
                      {lang === 'en' ? n.payload.titleEn : n.payload.titleAr}
                    </span>
                    <small>
                      <time dateTime={n.createdAt} title={formatDateTime(n.createdAt)}>
                        {formatAgo(n.createdAt)}
                      </time>
                      {n.doneAt && <span className="ds-notif-done">✓ {S.ds.taskDone}</span>}
                    </small>
                  </span>
                  {!n.readAt && <span className="dot" role="img" aria-label={S.ds.unread} />}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
