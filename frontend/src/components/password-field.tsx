import { IconEye, IconEyeOff } from '@tabler/icons-react';
import { useId, useState } from 'react';
import { S } from '../i18n';

/** A password with a button that shows it, and its rule or mistake right under it. */
export function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  hint,
  error,
  autoFocus,
  minLength,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
  hint?: string;
  error?: string;
  autoFocus?: boolean;
  minLength?: number;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const note = error ?? hint;
  const Eye = shown ? IconEyeOff : IconEye;
  return (
    <div className="ds-lbl">
      <label htmlFor={id}>{label}</label>
      <div className="ds-pass">
        <input
          id={id}
          className={`ds-input${error ? ' bad' : ''}`}
          type={shown ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          minLength={minLength}
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
          aria-invalid={!!error}
          aria-describedby={note ? `${id}-note` : undefined}
          required
        />
        <button
          type="button"
          aria-pressed={shown}
          aria-label={S.changePassword.show(label)}
          onClick={() => setShown((v) => !v)}
        >
          <Eye size={20} aria-hidden />
        </button>
      </div>
      {note && (
        <small id={`${id}-note`} className={error ? 'ds-neg' : undefined}>
          {note}
        </small>
      )}
    </div>
  );
}
