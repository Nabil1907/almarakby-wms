import { IconDownload, IconSearch } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { S } from '../i18n';

export interface FilterDef {
  key: string;
  label: string;
  options: { value: string; label: string }[];
  /** Label of the "no filter" option (default: الكل) */
  allLabel?: string;
  /** Other filters that go when this one changes. */
  clears?: string[];
  disabled?: boolean;
  /** Shown when the URL has none, e.g. the factory of the store in it. */
  implied?: string;
}

/** Filters live in the URL query, so a filtered page can be shared. */
export function useUrlFilters() {
  const [params, setParams] = useSearchParams();
  const get = (key: string) => params.get(key) ?? '';
  const set = (key: string, value: string, clears: string[] = []) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        clears.forEach((k) => next.delete(k));
        return next;
      },
      { replace: true },
    );
  return { get, set };
}

/** Search box with an icon, labelled selects, and the export button pushed to the end. */
export function FilterToolbar({
  filters = [],
  searchPlaceholder = S.ds.searchPh,
  searchKey = 'q',
  onExport,
  children,
}: {
  filters?: FilterDef[];
  searchPlaceholder?: string;
  searchKey?: string | null;
  onExport?: () => void;
  children?: ReactNode;
}) {
  const { get, set } = useUrlFilters();
  return (
    <div className="ds-toolbar">
      {searchKey && (
        <label className="ds-fsearch">
          <IconSearch size={16} aria-hidden />
          <input
            className="ds-input"
            type="search"
            value={get(searchKey)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            onChange={(e) => set(searchKey, e.target.value)}
          />
        </label>
      )}
      {filters.map((f) => (
        <label key={f.key} className="ds-fsel">
          <span>{f.label}</span>
          <select
            className="ds-input"
            value={get(f.key) || (f.implied ?? '')}
            disabled={f.disabled}
            onChange={(e) => set(f.key, e.target.value, f.clears)}
          >
            <option value="">{f.allLabel ?? S.ds.all}</option>
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      {children}
      {onExport && (
        <button type="button" className="ds-btn ghost ds-export" onClick={onExport}>
          <IconDownload size={16} aria-hidden /> {S.ds.exportXlsx}
        </button>
      )}
    </div>
  );
}
