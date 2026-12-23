import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

export type KpiTone = 'hot' | 'warn';

export function KpiRow({ children }: { children: ReactNode }) {
  return <div className="ds-kpis">{children}</div>;
}

/** Clickable when `to` or `onClick` is given: it gets the tape border on hover and goes to its page. */
export function KpiCard({
  label,
  value,
  note,
  tone,
  to,
  onClick,
}: {
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
  tone?: KpiTone;
  to?: string;
  onClick?: () => void;
}) {
  const navigate = useNavigate();
  const click = onClick ?? (to ? () => navigate(to) : undefined);
  const cls = `ds-kpi${tone === 'hot' ? ' hot' : tone === 'warn' ? ' warnk' : ''}`;
  return (
    <div
      className={cls}
      role={click ? 'button' : undefined}
      tabIndex={click ? 0 : undefined}
      onClick={click}
      onKeyDown={click ? (e) => (e.key === 'Enter' || e.key === ' ') && click() : undefined}
    >
      <span>{label}</span>
      <b>{value}</b>
      {note && <small>{note}</small>}
    </div>
  );
}
