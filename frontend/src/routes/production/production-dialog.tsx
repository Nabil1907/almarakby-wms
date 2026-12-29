import { Modal } from '@mantine/core';
import type { ReactNode } from 'react';
import { Ltr } from '../../components/doc-no';
import { S } from '../../i18n';

/** The dialog of every change on the board: series and action on top, one big button that says what it will do. */
export function ProductionDialog({
  seriesNo,
  title,
  subtitle,
  confirm,
  tone = 'ok',
  ready,
  busy,
  onConfirm,
  onClose,
  children,
}: {
  seriesNo: string;
  title: string;
  subtitle?: ReactNode;
  confirm: string;
  tone?: 'ok' | 'danger';
  ready: boolean;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <Modal
      opened
      onClose={onClose}
      centered
      size={540}
      zIndex={500}
      closeButtonProps={{ 'aria-label': S.common.close, size: 44 }}
      title={
        <span className="pm-head">
          <b>
            <Ltr>{seriesNo}</Ltr> · {title}
          </b>
          {subtitle && <span>{subtitle}</span>}
        </span>
      }
    >
      <form
        className="pm-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy) onConfirm();
        }}
      >
        {children}
        <div className="pm-acts">
          <button type="submit" className={`ds-btn ${tone}`} disabled={!ready || busy}>
            {confirm}
          </button>
          <button type="button" className="ds-btn" onClick={onClose}>
            {S.common.cancel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Buttons of which one is chosen. */
export function Choice({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div role="group" aria-label={label} className="pm-field">
      <div className="pm-label">{label}</div>
      <div className="pm-choice">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.value === value}
            className={o.value === value ? 'on' : ''}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function NoteField({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="pm-field">
      <span className="pm-label">{label}</span>
      <input
        className="ds-input"
        value={value}
        maxLength={500}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
