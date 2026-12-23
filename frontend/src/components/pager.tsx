import { formatNumber } from '../lib/format';
import { useUrlFilters } from './filter-toolbar';

/** Page buttons under a list, for the `page` in the URL; nothing when it all fits on one page. */
export function Pager({ total, pageSize = 50 }: { total: number; pageSize?: number }) {
  const f = useUrlFilters();
  const page = Number(f.get('page') || 1);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const go = (to: number) => f.set('page', String(to));
  return (
    <div className="ds-row" style={{ justifyContent: 'center', marginTop: 12 }}>
      <button
        type="button"
        className="ds-btn sm ghost"
        disabled={page <= 1}
        onClick={() => go(page - 1)}
      >
        ‹
      </button>
      <span className="ds-muted">
        {formatNumber(page)} / {formatNumber(pages)}
      </span>
      <button
        type="button"
        className="ds-btn sm ghost"
        disabled={page >= pages}
        onClick={() => go(page + 1)}
      >
        ›
      </button>
    </div>
  );
}
