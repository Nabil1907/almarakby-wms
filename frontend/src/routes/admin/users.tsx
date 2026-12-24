import {
  Badge,
  Button,
  Drawer,
  Group,
  Modal,
  PasswordInput,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useDebouncedValue, useDisclosure } from '@mantine/hooks';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Avatar, PhotoEditor } from '../../components/avatar';
import { Can } from '../../components/can';
import { useRoleOptions } from '../../components/catalog';
import { useScopeLabel } from '../../components/scope-picker';
import { ConfirmButton, PageHeader } from '../../components/ui';
import { S } from '../../i18n';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { initNames, nameBody, namesOk, useName, type NamePair } from '../../lib/name';
import { NameFields } from '../../components/name-fields';
import { Ltr } from '../../components/doc-no';
import { notifyOk } from '../../lib/notify';
import { useScopes, usePermission } from '../../lib/permissions';
import { UserRolesPanel, type UserRoleRow } from './user-roles-panel';

interface UserRow {
  id: string;
  username: string;
  fullNameAr: string;
  fullNameEn: string;
  phone: string | null;
  photoId: string | null;
  isActive: boolean;
  isSuperAdmin: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  lockedUntil: string | null;
  userRoles: UserRoleRow[];
}
interface UsersPage {
  items: UserRow[];
  total: number;
}

export function UsersRoute() {
  const [search, setSearch] = useState('');
  const [debounced] = useDebouncedValue(search, 300);
  const [roleId, setRoleId] = useState<string | null>(null);
  const [factoryId, setFactoryId] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [createOpen, createCtl] = useDisclosure(false);
  const { data: roleOptions } = useRoleOptions();
  const { data: scopes } = useScopes();
  const scopeLabel = useScopeLabel();
  const name = useName();

  const params = new URLSearchParams();
  if (debounced) params.set('search', debounced);
  if (roleId) params.set('roleId', roleId);
  if (factoryId) params.set('factoryId', factoryId);
  if (active) params.set('active', active);
  const query = useQuery({
    queryKey: ['users', params.toString()],
    queryFn: () => api<UsersPage>(`/users?${params}`),
  });
  const selectedUser = query.data?.items.find((u) => u.id === selected) ?? null;

  return (
    <>
      <PageHeader
        title={S.users.title}
        actions={<Button onClick={createCtl.open}>{S.users.create}</Button>}
      />
      <Group mb="md" align="flex-end">
        <TextInput
          label={S.common.search}
          placeholder={S.users.search}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          w={280}
        />
        <Select
          label={S.users.role}
          clearable
          data={(roleOptions ?? []).map((r) => ({ value: r.id, label: name(r) }))}
          value={roleId}
          onChange={setRoleId}
        />
        <Select
          label={S.users.factory}
          clearable
          data={(scopes?.factories ?? []).map((f) => ({ value: f.id, label: name(f) }))}
          value={factoryId}
          onChange={setFactoryId}
        />
        <Select
          label={S.users.status}
          clearable
          data={[
            { value: 'true', label: S.users.active },
            { value: 'false', label: S.users.inactive },
          ]}
          value={active}
          onChange={setActive}
        />
      </Group>

      <Table.ScrollContainer minWidth={700}>
        <Table highlightOnHover withTableBorder>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{S.users.name}</Table.Th>
              <Table.Th>{S.users.username}</Table.Th>
              <Table.Th>{S.users.roles}</Table.Th>
              <Table.Th>{S.users.status}</Table.Th>
              <Table.Th>{S.users.lastLogin}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(query.data?.items ?? []).map((u) => (
              <Table.Tr key={u.id} onClick={() => setSelected(u.id)} style={{ cursor: 'pointer' }}>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    <Avatar person={u} size={32} /> {name(u)}
                  </Group>
                </Table.Td>
                <Table.Td>
                  <Ltr>{u.username}</Ltr>
                </Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    {u.userRoles.map((r) => (
                      <Badge key={r.id} variant="light">
                        {name(r.role)} · {scopeLabel(r)}
                      </Badge>
                    ))}
                  </Group>
                </Table.Td>
                <Table.Td>
                  <Badge color={u.isActive ? 'green' : 'gray'} variant="light">
                    {u.isActive ? S.users.active : S.users.inactive}
                  </Badge>
                </Table.Td>
                <Table.Td>{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : S.users.never}</Table.Td>
              </Table.Tr>
            ))}
            {query.data?.items.length === 0 && (
              <Table.Tr>
                <Table.Td colSpan={5} ta="center" c="dimmed">
                  {S.common.empty}
                </Table.Td>
              </Table.Tr>
            )}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>

      <Drawer
        opened={!!selectedUser}
        onClose={() => setSelected(null)}
        title={S.users.details}
        position="left"
        size="lg"
      >
        {selectedUser && <UserDetails user={selectedUser} onGone={() => setSelected(null)} />}
      </Drawer>
      <CreateUserModal opened={createOpen} onClose={createCtl.close} />
    </>
  );
}

function UserDetails({ user }: { user: UserRow; onGone: () => void }) {
  const qc = useQueryClient();
  const canManage = usePermission('users.manage');
  const name = useName();
  const [names, setNames] = useState<NamePair>(initNames(user));
  const [phone, setPhone] = useState(user.phone ?? '');
  const [resetOpen, resetCtl] = useDisclosure(false);
  useEffect(() => {
    setNames(initNames(user));
    setPhone(user.phone ?? '');
  }, [user]);

  const done = () => {
    notifyOk(S.users.saved);
    void qc.invalidateQueries({ queryKey: ['users'] });
  };
  const save = useMutation({
    mutationFn: () =>
      api(`/users/${user.id}`, {
        method: 'PATCH',
        json: { ...nameBody(names, 'fullName'), phone },
      }),
    onSuccess: done,
  });
  const toggle = useMutation({
    mutationFn: () =>
      api(`/users/${user.id}/${user.isActive ? 'deactivate' : 'activate'}`, { method: 'POST' }),
    onSuccess: done,
  });
  const revoke = useMutation({
    mutationFn: () => api(`/users/${user.id}/revoke-sessions`, { method: 'POST' }),
    onSuccess: done,
  });

  return (
    <Stack>
      <Group justify="space-between">
        <Text fw={600} size="lg">
          {name(user)}
        </Text>
        <Group gap="xs">
          {!user.isActive && <Badge color="gray">{S.users.inactive}</Badge>}
          {user.mustChangePassword && <Badge color="yellow">{S.users.mustChange}</Badge>}
          {user.lockedUntil && new Date(user.lockedUntil) > new Date() && (
            <Badge color="red">{S.users.locked}</Badge>
          )}
        </Group>
      </Group>
      <Text c="dimmed" size="sm">
        <Ltr>{user.username}</Ltr>
      </Text>

      {canManage ? <PhotoEditor person={user} /> : <Avatar person={user} size={96} />}

      <NameFields value={names} onChange={setNames} disabled={!canManage} />
      <TextInput
        label={S.users.phone}
        type="tel"
        autoComplete="off"
        value={phone}
        onChange={(e) => setPhone(e.currentTarget.value)}
        disabled={!canManage}
      />
      <Group>
        <Button
          onClick={() => save.mutate()}
          loading={save.isPending}
          disabled={
            !canManage ||
            !namesOk(names) ||
            (JSON.stringify(names) === JSON.stringify(initNames(user)) &&
              phone === (user.phone ?? ''))
          }
        >
          {S.common.save}
        </Button>
      </Group>

      <Text fw={600} mt="sm">
        {S.users.roles}
      </Text>
      <UserRolesPanel
        userId={user.id}
        roles={user.userRoles}
        canEdit={canManage && !user.isSuperAdmin}
      />

      <Text fw={600} mt="sm">
        &nbsp;
      </Text>
      <Group>
        {!user.isSuperAdmin && (
          <ConfirmButton
            label={user.isActive ? S.users.deactivate : S.users.activate}
            message={user.isActive ? S.users.deactivateConfirm : S.users.activate}
            color={user.isActive ? 'red' : 'green'}
            onConfirm={() => toggle.mutateAsync()}
            loading={toggle.isPending}
          />
        )}
        <Button variant="light" onClick={resetCtl.open}>
          {S.users.resetPassword}
        </Button>
        <ConfirmButton
          label={S.users.revokeSessions}
          message={S.users.revokeConfirm}
          onConfirm={() => revoke.mutateAsync()}
          loading={revoke.isPending}
        />
        <Can perm="permissions.grant">
          <Button component={Link} to={`/admin/users/${user.id}/permissions`} variant="outline">
            {S.users.managePermissions}
          </Button>
        </Can>
      </Group>
      <ResetPasswordModal userId={user.id} opened={resetOpen} onClose={resetCtl.close} />
    </Stack>
  );
}

function ResetPasswordModal({
  userId,
  opened,
  onClose,
}: {
  userId: string;
  opened: boolean;
  onClose: () => void;
}) {
  const [pw, setPw] = useState('');
  const reset = useMutation({
    mutationFn: () =>
      api(`/users/${userId}/reset-password`, { method: 'POST', json: { temporaryPassword: pw } }),
    onSuccess: () => {
      notifyOk(S.users.saved);
      setPw('');
      onClose();
    },
  });
  return (
    <Modal opened={opened} onClose={onClose} title={S.users.resetPassword} centered>
      <Stack>
        <Text size="sm" c="dimmed">
          {S.users.resetHint}
        </Text>
        <PasswordInput
          label={S.users.tempPassword}
          value={pw}
          onChange={(e) => setPw(e.currentTarget.value)}
          minLength={8}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {S.common.cancel}
          </Button>
          <Button onClick={() => reset.mutate()} loading={reset.isPending} disabled={pw.length < 8}>
            {S.common.confirm}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function CreateUserModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({
    username: '',
    phone: '',
    temporaryPassword: '',
  });
  const [names, setNames] = useState<NamePair>({ nameAr: '', nameEn: '' });
  const [asActive] = useState(true);
  const create = useMutation({
    mutationFn: () =>
      api('/users', {
        method: 'POST',
        json: { ...form, ...nameBody(names, 'fullName'), phone: form.phone || undefined },
      }),
    onSuccess: () => {
      notifyOk(S.users.saved);
      setForm({ username: '', phone: '', temporaryPassword: '' });
      setNames({ nameAr: '', nameEn: '' });
      void qc.invalidateQueries({ queryKey: ['users'] });
      onClose();
    },
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [k]: e.currentTarget.value });
  const valid = form.username.length >= 3 && namesOk(names) && form.temporaryPassword.length >= 8;
  return (
    <Modal opened={opened} onClose={onClose} title={S.users.create} centered>
      <Stack>
        <TextInput
          label={S.users.username}
          value={form.username}
          onChange={set('username')}
          dir="ltr"
          autoComplete="off"
        />
        <NameFields value={names} onChange={setNames} />
        {/* Chrome puts the signed-in user's own name in the field above a password unless told this is a new account. */}
        <TextInput
          label={S.users.phone}
          type="tel"
          autoComplete="off"
          value={form.phone}
          onChange={set('phone')}
        />
        <PasswordInput
          label={S.users.tempPassword}
          autoComplete="new-password"
          value={form.temporaryPassword}
          onChange={set('temporaryPassword')}
        />
        <Text size="xs" c="dimmed">
          {S.users.resetHint}
        </Text>
        <Switch checked={asActive} disabled label={S.users.active} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {S.common.cancel}
          </Button>
          <Button onClick={() => create.mutate()} loading={create.isPending} disabled={!valid}>
            {S.common.add}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
