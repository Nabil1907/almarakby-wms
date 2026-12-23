import { Alert, Button, Card, Center, PasswordInput, Stack, Title } from '@mantine/core';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { S } from '../i18n';
import { api } from '../lib/api';
import { authStore, useAuth } from '../lib/auth-store';
import { notifyError, notifyOk } from '../lib/notify';

export function ChangePasswordRoute() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const mismatch = confirm.length > 0 && confirm !== next;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next !== confirm) return;
    setBusy(true);
    try {
      await api('/me/password', {
        method: 'POST',
        json: { currentPassword: current, newPassword: next },
      });
      notifyOk(S.changePassword.done);
      await authStore.loadUser();
      navigate('/', { replace: true });
    } catch (err) {
      notifyError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Center h="100%" p="md">
      <Card withBorder w={440} p="xl" component="form" onSubmit={submit}>
        <Stack gap="md">
          <Title order={3}>{S.changePassword.title}</Title>
          {user?.mustChangePassword && <Alert color="yellow">{S.changePassword.note}</Alert>}
          <PasswordInput
            label={S.changePassword.current}
            size="lg"
            value={current}
            onChange={(e) => setCurrent(e.currentTarget.value)}
            required
          />
          <PasswordInput
            label={S.changePassword.next}
            size="lg"
            minLength={8}
            value={next}
            onChange={(e) => setNext(e.currentTarget.value)}
            required
          />
          <PasswordInput
            label={S.changePassword.confirm}
            size="lg"
            value={confirm}
            error={mismatch ? S.changePassword.mismatch : undefined}
            onChange={(e) => setConfirm(e.currentTarget.value)}
            required
          />
          <Button type="submit" size="lg" loading={busy} disabled={mismatch || next.length < 8}>
            {S.changePassword.submit}
          </Button>
        </Stack>
      </Card>
    </Center>
  );
}
