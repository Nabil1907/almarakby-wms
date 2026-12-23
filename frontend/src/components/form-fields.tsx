import type { InputHTMLAttributes, ReactNode } from 'react';

/** Label + input in the design system's style (min 44px tall, tape focus ring). */
export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="ds-lbl">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function TextField({
  label,
  hint,
  value,
  onChange,
  ltr,
  ...rest
}: {
  label: string;
  hint?: ReactNode;
  value: string;
  onChange: (v: string) => void;
  ltr?: boolean;
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <Field label={label} hint={hint}>
      <input
        className="ds-input"
        value={value}
        dir={ltr ? 'ltr' : undefined}
        style={ltr ? { textAlign: 'end' } : undefined}
        onChange={(e) => onChange(e.target.value)}
        {...rest}
      />
    </Field>
  );
}

export function SelectField({
  label,
  value,
  onChange,
  options,
  placeholder,
  disabled,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
  disabled?: boolean;
  hint?: ReactNode;
}) {
  return (
    <Field label={label} hint={hint}>
      <select className="ds-input" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}
