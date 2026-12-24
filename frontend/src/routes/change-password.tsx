import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { queryClient } from '../app/providers';
import { AuthShell } from '../components/auth-shell';
import { PasswordField } from '../components/password-field';
import { S } from '../i18n';
import { ApiError, api } from '../lib/api';
import { authStore, useAuth } from '../lib/auth-store';
import { getLang } from '../lib/lang';
import { notifyOk } from '../lib/notify';

const MIN_LENGTH = 8;

export function ChangePasswordRoute() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const short = next.length > 0 && next.length < MIN_LENGTH;
  const mismatch = confirm.length > 0 && confirm !== next;
  const ready = !!current && next.length >= MIN_LENGTH && confirm === next;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await api('/me/password', {
        method: 'POST',
        json: { currentPassword: current, newPassword: next },
      });
      notifyOk(S.changePassword.done);
      await authStore.loadUser();
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.localized(getLang()) : S.lang.unknownError);
    } finally {
      setBusy(false);
    }
  };
  const signOut = async () => {
    await authStore.signOut();
    queryClient.clear();
    navigate('/login', { replace: true });
  };

  return (
    <AuthShell title={S.changePassword.title} error={error} onSubmit={submit}>
      {user?.mustChangePassword && (
        <div className="ds-chip tape ds-lnote">{S.changePassword.note}</div>
      )}
      <PasswordField
        label={S.changePassword.current}
        autoComplete="current-password"
        autoFocus
        value={current}
        onChange={setCurrent}
      />
      <PasswordField
        label={S.changePassword.next}
        autoComplete="new-password"
        minLength={MIN_LENGTH}
        hint={S.changePassword.rule}
        error={short ? S.changePassword.rule : undefined}
        value={next}
        onChange={setNext}
      />
      <PasswordField
        label={S.changePassword.confirm}
        autoComplete="new-password"
        error={mismatch ? S.changePassword.mismatch : undefined}
        value={confirm}
        onChange={setConfirm}
      />
      <button type="submit" className="ds-btn primary ds-lsubmit" disabled={busy || !ready}>
        {S.changePassword.submit}
      </button>
      <div className="ds-llinks">
        {!user?.mustChangePassword && <Link to="/">{S.changePassword.back}</Link>}
        <button type="button" onClick={signOut}>
          {S.changePassword.signOut}
        </button>
      </div>
    </AuthShell>
  );
}
