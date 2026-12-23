import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { formatDateTime } from '../lib/format';

export interface TimelineEvent {
  at: Date | string | number;
  text: ReactNode;
  /** The event text links to its document. */
  to?: string;
}

export function Timeline({ events }: { events: TimelineEvent[] }) {
  return (
    <div className="ds-timeline">
      {events.map((e, i) => (
        <div key={i}>
          <small>{formatDateTime(e.at)}</small>
          {e.to ? <Link to={e.to}>{e.text}</Link> : <span>{e.text}</span>}
        </div>
      ))}
    </div>
  );
}
