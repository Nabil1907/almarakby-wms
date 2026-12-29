import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { S } from '../i18n';
import { ApiError } from '../lib/api';
import { authStore, useAuth } from '../lib/auth-store';
import { applyLang, getLang } from '../lib/lang';
import { applyThemeMode, readThemeMode } from '../lib/theme-mode';
import { AuthShell } from '../components/auth-shell';

export function LoginRoute() {
  const { status, user } = useAuth();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The page is always in Arabic; the person's own language comes back with signing in.
  useEffect(() => {
    if (status !== 'anonymous') return;
    applyLang('ar');
    applyThemeMode(readThemeMode());
  }, [status]);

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
    <AuthShell title={S.login.title} error={error} onSubmit={submit}>
      <label className="ds-lbl">
        {S.login.username}
        <input
          className="ds-input"
          autoFocus
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.currentTarget.value)}
          required
        />
      </label>
      <label className="ds-lbl">
        {S.login.password}
        <input
          className="ds-input"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
          required
        />
      </label>
      <button type="submit" className="ds-btn primary ds-lsubmit" disabled={busy}>
        {S.login.submit}
      </button>
    </AuthShell>
  );
}
