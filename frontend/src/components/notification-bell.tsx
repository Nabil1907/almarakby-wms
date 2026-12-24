import { IconBell } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { S } from '../i18n';
import { useLang } from '../lib/lang';
import { formatDateTime } from '../lib/format';
import { notificationRoute } from '../lib/open-doc';
import {
  markAllNotificationsRead,
  markNotificationRead,
  useMyNotifications,
  type MyNotification,
} from '../lib/receipts';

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

  // Something new on the bell is usually something new to do: the home and the menu numbers follow it.
  // The same goes for something somebody else has just finished.
  const newest = items[0] && `${items[0].id}:${items.filter((n) => n.doneAt).length}`;
  const seen = useRef(newest);
  useEffect(() => {
    if (seen.current && newest && newest !== seen.current)
      void qc.invalidateQueries({ queryKey: ['me', 'tasks'] });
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
        <div className="ds-notif-pop" role="menu">
          {unread > 0 && (
            <button type="button" className="ds-notif-all" onClick={() => void onReadAll()}>
              {S.ds.markAllRead}
            </button>
          )}
          {items.length === 0 ? (
            <p className="ds-muted" style={{ padding: 10 }}>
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
                <b>{lang === 'en' ? n.payload.titleEn : n.payload.titleAr}</b>
                <small>
                  {formatDateTime(n.createdAt)}
                  {n.doneAt && <span className="ds-notif-done">✓ {S.ds.taskDone}</span>}
                </small>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
