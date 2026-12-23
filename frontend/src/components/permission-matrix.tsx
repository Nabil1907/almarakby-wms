import { S } from '../i18n';

export interface MatrixRole {
  key: string;
  label: string;
  sub?: string;
  /** A read-only column (the owner always holds everything). */
  readOnly?: boolean;
}
export interface MatrixGroup {
  label: string;
  rows: { key: string; label: string }[];
}

/** Roles across the top, rows grouped by module, checkbox cells, read-only columns for `owner`. */
export function PermissionMatrix({
  roles,
  groups,
  value,
  onToggle,
}: {
  roles: MatrixRole[];
  groups: MatrixGroup[];
  value: Record<string, string[]>;
  onToggle: (roleKey: string, permKey: string, next: boolean) => void;
}) {
  return (
    <div className="ds-tbl">
      <table>
        <thead>
          <tr>
            <th>{S.ds.perms}</th>
            {roles.map((r) => (
              <th key={r.key} className="num">
                {r.label}
                {r.sub && (
                  <>
                    <br />
                    <small>{r.sub}</small>
                  </>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <GroupRows key={g.label} g={g} roles={roles} value={value} onToggle={onToggle} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function GroupRows({
  g,
  roles,
  value,
  onToggle,
}: {
  g: MatrixGroup;
  roles: MatrixRole[];
  value: Record<string, string[]>;
  onToggle: (roleKey: string, permKey: string, next: boolean) => void;
}) {
  return (
    <>
      <tr className="grp">
        <td colSpan={roles.length + 1}>
          <b>{g.label}</b>
        </td>
      </tr>
      {g.rows.map((row) => (
        <tr key={row.key}>
          <td>{row.label}</td>
          {roles.map((r) => {
            const on = r.readOnly || (value[r.key] ?? []).includes(row.key);
            return (
              <td key={r.key} className="num">
                <input
                  type="checkbox"
                  className="ds-check"
                  checked={on}
                  disabled={r.readOnly}
                  aria-label={`${row.label} · ${r.label}`}
                  onChange={(e) => onToggle(r.key, row.key, e.target.checked)}
                />
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}
