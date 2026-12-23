import type { ReactNode } from 'react';

/** Title, one muted line under it, actions at the end of the row (.phead). */
export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="ds-phead">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="ds-pacts">{actions}</div>}
    </div>
  );
}
