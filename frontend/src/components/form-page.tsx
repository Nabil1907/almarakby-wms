import type { ReactNode } from 'react';

/**
 * A full-page form: header panel with the main fields, then two columns (the lines, and the picker
 * panel, sticky), and a sticky bottom bar with a summary and the actions. One column under 1100px.
 */
export function FormPage({
  header,
  lines,
  picker,
  summary,
  actions,
}: {
  header?: ReactNode;
  lines: ReactNode;
  picker?: ReactNode;
  summary?: ReactNode;
  actions: ReactNode;
}) {
  return (
    <>
      {header && <div className="ds-panel">{header}</div>}
      {picker ? (
        <div className="ds-fgrid">
          <div className="ds-panel">{lines}</div>
          <div className="ds-panel">{picker}</div>
        </div>
      ) : (
        <div className="ds-panel">{lines}</div>
      )}
      <div className="ds-fbar">
        <div>{summary}</div>
        <div className="ds-row">{actions}</div>
      </div>
    </>
  );
}

/** A labelled field for form headers. */
export function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="ds-lbl">
      <span>
        {label}
        {required && (
          <span className="ds-req" aria-hidden>
            {' *'}
          </span>
        )}
      </span>
      {children}
    </label>
  );
}
