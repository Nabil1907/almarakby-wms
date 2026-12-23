import { S } from '../i18n';
import { useAuth } from '../lib/auth-store';
import { changeLanguage, useLang, type Lang } from '../lib/lang';

/** `عربي | English`: applies right away (dir, lang, strings) and saves the choice on the user. */
export function LangSwitch() {
  const lang = useLang();
  const { status } = useAuth();
  const pick = (l: Lang) => void changeLanguage(l, status === 'authenticated');
  return (
    <div className="ds-langsw" role="group" aria-label={S.lang.label}>
      {(['ar', 'en'] as const).map((l) => (
        <button key={l} type="button" lang={l} aria-pressed={lang === l} className={lang === l ? 'on' : ''} onClick={() => pick(l)}>
          {S.lang[l]}
        </button>
      ))}
    </div>
  );
}
