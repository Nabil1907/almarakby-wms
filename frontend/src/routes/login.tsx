import { useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { S } from '../i18n';
import { ApiError } from '../lib/api';
import { authStore, useAuth } from '../lib/auth-store';
import { getLang } from '../lib/lang';
import { BrandLogo } from '../components/brand-logo';
import { LangSwitch } from '../components/lang-switch';

export function LoginRoute() {
  const { status, user } = useAuth();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (status === 'authenticated') {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={user?.mustChangePassword ? '/change-password' : (from ?? '/')} replace />;
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await authStore.signIn(username.trim(), password);
    } catch (err) {
      // the server's Arabic message, including the minutes left when the account is locked
      setError(err instanceof ApiError ? err.localized(getLang()) : S.lang.unknownError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ds-login">
      <div className="ds-lshell">
        <aside className="ds-lbrand">
          <div className="ds-lbrand-top">
            <BrandLogo width={150} on="dark-bg" />
            <h2 style={{ margin: '26px 0 8px', fontSize: '1.3rem', color: 'var(--side-strong)' }}>{S.login.heroTitle}</h2>
            <p style={{ margin: 0, lineHeight: 1.7 }}>{S.login.heroSubtitle}</p>
          </div>
          <div className="ds-lbrand-foot">{S.ds.brand}</div>
        </aside>
        <form className="ds-lform" onSubmit={submit}>
          <div style={{ display: 'flex' }}><LangSwitch /></div>
          <h1>{S.login.title}</h1>
          <p className="ds-muted">{S.ds.brand}</p>
          {error && (
            <div role="alert" className="ds-chip warn" style={{ display: 'block', padding: 10, marginBottom: 12, whiteSpace: 'normal' }}>
              {error}
            </div>
          )}
          <label className="ds-lbl">
            {S.login.username}
            <input className="ds-input" autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.currentTarget.value)} required />
          </label>
          <label className="ds-lbl">
            {S.login.password}
            <input className="ds-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.currentTarget.value)} required />
          </label>
          <button type="submit" className="ds-btn primary" style={{ width: '100%', justifyContent: 'center', marginTop: 22 }} disabled={busy}>
            {S.login.submit}
          </button>
        </form>
      </div>
    </div>
  );
}
