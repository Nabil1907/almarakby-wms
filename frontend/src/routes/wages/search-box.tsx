import { IconSearch } from '@tabler/icons-react';
import { S } from '../../i18n';

/** Finds a craftsman by name or machine while typing. */
export const SearchBox = ({
  value,
  onChange,
}: {
  value: string;
  onChange: (q: string) => void;
}) => (
  <label className="ds-fsearch wg-search">
    <IconSearch size={18} aria-hidden />
    <input
      className="ds-input"
      type="search"
      value={value}
      placeholder={S.wages.search}
      aria-label={S.wages.search}
      onChange={(e) => onChange(e.target.value)}
    />
  </label>
);
