import { IconX } from '@tabler/icons-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { S } from '../i18n';

/**
 * Opens from the inline-end side: header (title, status chip, close), scrolling body, footer
 * with the allowed actions. Esc closes it; under 600px it is full screen.
 */
export function SideDrawer({
  open,
  onClose,
  title,
  subtitle,
  chip,
  lead,
  wide,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  chip?: ReactNode;
  /** Before the title: the colour of what is open. */
  lead?: ReactNode;
  wide?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <>
      <div className="ds-dscrim" onClick={onClose} />
      <aside
        className={`ds-drawer${wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={String(title)}
      >
        <div className="ds-dh">
          {lead}
          <div className="ds-dt">
            <h2>{title}</h2>
            {chip && <div style={{ marginTop: 6 }}>{chip}</div>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button
            ref={closeRef}
            type="button"
            className="ds-x"
            onClick={onClose}
            aria-label={S.common.close}
          >
            <IconX size={18} />
          </button>
        </div>
        <div className="ds-db">{children}</div>
        {footer && <div className="ds-df">{footer}</div>}
      </aside>
    </>,
    document.body,
  );
}
