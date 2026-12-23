import { useState } from 'react';
import { S } from '../i18n';
import { nameErrors, type NamePair } from '../lib/name';
import { Field } from './form-fields';

/** Arabic and English name side by side (Arabic first). Errors show once a field was touched. */
export function NameFields({
  value,
  onChange,
  enRequired = true,
  disabled,
  inline,
}: {
  value: NamePair;
  onChange: (v: NamePair) => void;
  enRequired?: boolean;
  disabled?: boolean;
  /** One row of two inputs without labels (inline table editing). */
  inline?: boolean;
}) {
  const [touched, setTouched] = useState({ ar: false, en: false });
  const errors = nameErrors(value, { enRequired });
  if (inline)
    return (
      <div className="ds-row">
        <input className={`ds-input${errors.ar ? ' bad' : ''}`} dir="rtl" lang="ar" aria-label={S.md.nameArLabel} value={value.nameAr} disabled={disabled} onChange={(e) => onChange({ ...value, nameAr: e.target.value })} />
        <input className={`ds-input${errors.en ? ' bad' : ''}`} dir="ltr" lang="en" aria-label={S.md.nameEnLabel} value={value.nameEn} disabled={disabled} onChange={(e) => onChange({ ...value, nameEn: e.target.value })} />
      </div>
    );
  return (
    <div className="ds-two">
      <Field label={S.md.nameArLabel} hint={touched.ar && errors.ar ? S.validation[errors.ar] : undefined}>
        <input
          className={`ds-input${touched.ar && errors.ar ? ' bad' : ''}`}
          dir="rtl"
          lang="ar"
          value={value.nameAr}
          disabled={disabled}
          aria-invalid={touched.ar && !!errors.ar}
          onBlur={() => setTouched((t) => ({ ...t, ar: true }))}
          onChange={(e) => onChange({ ...value, nameAr: e.target.value })}
        />
      </Field>
      <Field label={S.md.nameEnLabel} hint={touched.en && errors.en ? S.validation[errors.en] : undefined}>
        <input
          className={`ds-input${touched.en && errors.en ? ' bad' : ''}`}
          dir="ltr"
          lang="en"
          value={value.nameEn}
          disabled={disabled}
          aria-invalid={touched.en && !!errors.en}
          onBlur={() => setTouched((t) => ({ ...t, en: true }))}
          onChange={(e) => onChange({ ...value, nameEn: e.target.value })}
        />
      </Field>
    </div>
  );
}
