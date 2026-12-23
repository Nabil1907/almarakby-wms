import {
  ActionIcon,
  Badge,
  Button,
  Checkbox,
  Group,
  Menu,
  Modal,
  ScrollArea,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { usePermissionCatalog } from '../../components/catalog';
import { PageHeader, PageLoader } from '../../components/ui';
import { S } from '../../i18n';
import { api } from '../../lib/api';
import { NameFields } from '../../components/name-fields';
import {
  copyOfNames,
  initNames,
  nameBody,
  namesOk,
  useName,
  type Named,
  type NamePair,
} from '../../lib/name';
import { notifyOk } from '../../lib/notify';

interface RoleRow extends Named {
  id: string;
  code: string;
  description: string | null;
  isSystem: boolean;
  isActive: boolean;
  userCount: number;
  permissionKeys: string[];
}

type Draft = Record<string, Set<string>>;

export function RolesRoute() {
  const qc = useQueryClient();
  const name = useName();
  const { modules, nameOf } = usePermissionCatalog();
  const rolesQuery = useQuery({ queryKey: ['roles'], queryFn: () => api<RoleRow[]>('/roles') });
  const roles = useMemo(() => rolesQuery.data ?? [], [rolesQuery.data]);
  const [draft, setDraft] = useState<Draft>({});
  const [summaryOpen, summaryCtl] = useDisclosure(false);
  const [editing, setEditing] = useState<RoleRow | 'new' | null>(null);
  const [cloning, setCloning] = useState<RoleRow | null>(null);

  // Local edits are kept per role until "حفظ"; a fresh server answer resets them.
  useEffect(() => {
    setDraft(Object.fromEntries(roles.map((r) => [r.id, new Set(r.permissionKeys)])));
  }, [roles]);

  const changes = roles
    .map((r) => {
      const now = draft[r.id] ?? new Set(r.permissionKeys);
      const old = new Set(r.permissionKeys);
      return {
        role: r,
        added: [...now].filter((k) => !old.has(k)),
        removed: [...old].filter((k) => !now.has(k)),
      };
    })
    .filter((c) => c.added.length || c.removed.length);

  const toggle = (roleId: string, key: string) =>
    setDraft((d) => {
      const next = new Set(d[roleId]);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return { ...d, [roleId]: next };
    });

  const save = useMutation({
    mutationFn: async () => {
      for (const c of changes) {
        await api(`/roles/${c.role.id}/permissions`, {
          method: 'PUT',
          json: { keys: [...draft[c.role.id]] },
        });
      }
    },
    onSuccess: () => {
      notifyOk(S.roles.saved);
      summaryCtl.close();
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['roles'] });
      void qc.invalidateQueries({ queryKey: ['meta', 'roles'] });
    },
  });

  if (rolesQuery.isLoading) return <PageLoader />;

  return (
    <>
      <PageHeader
        title={S.roles.title}
        actions={
          <>
            <Button variant="default" onClick={() => setEditing('new')}>
              {S.roles.create}
            </Button>
            <Button
              variant="subtle"
              disabled={changes.length === 0}
              onClick={() =>
                setDraft(Object.fromEntries(roles.map((r) => [r.id, new Set(r.permissionKeys)])))
              }
            >
              {S.roles.discard}
            </Button>
            <Button disabled={changes.length === 0} onClick={summaryCtl.open}>
              {S.roles.save}
            </Button>
          </>
        }
      />
      <Text size="sm" c="dimmed" mb="xs">
        {S.roles.ownerReadOnly}
      </Text>
      <ScrollArea>
        <Table withTableBorder withColumnBorders stickyHeader>
          <Table.Thead>
            <Table.Tr>
              <Table.Th miw={240}>{S.perms.permission}</Table.Th>
              {roles.map((r) => (
                <Table.Th key={r.id} ta="center" miw={130}>
                  <Group gap={4} justify="center" wrap="nowrap">
                    <div>
                      <Text size="sm" fw={600}>
                        {name(r)}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {r.userCount} {S.roles.users}
                      </Text>
                      {!r.isActive && (
                        <Badge size="xs" color="gray">
                          {S.roles.inactive}
                        </Badge>
                      )}
                    </div>
                    <Menu position="bottom-end">
                      <Menu.Target>
                        <ActionIcon variant="subtle" aria-label="menu">
                          ⋮
                        </ActionIcon>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Item onClick={() => setEditing(r)}>{S.common.edit}</Menu.Item>
                        <Menu.Item onClick={() => setCloning(r)}>{S.roles.clone}</Menu.Item>
                      </Menu.Dropdown>
                    </Menu>
                  </Group>
                </Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {modules.map((m) => (
              <Fragment key={m.key}>
                <Table.Tr bg="var(--mantine-color-gray-0)">
                  <Table.Td colSpan={roles.length + 1} fw={600}>
                    {name(m)}
                  </Table.Td>
                </Table.Tr>
                {m.permissions.map((p) => (
                  <Table.Tr key={p.key}>
                    <Table.Td>{name(p)}</Table.Td>
                    {roles.map((r) => {
                      const checked = draft[r.id]?.has(p.key) ?? false;
                      const changed = checked !== r.permissionKeys.includes(p.key);
                      return (
                        <Table.Td
                          key={r.id}
                          ta="center"
                          bg={changed ? 'var(--mantine-color-yellow-1)' : undefined}
                        >
                          <Checkbox
                            checked={checked}
                            disabled={r.code === 'super_admin'}
                            onChange={() => toggle(r.id, p.key)}
                            aria-label={`${name(r)} - ${name(p)}`}
                            style={{ display: 'inline-flex' }}
                          />
                        </Table.Td>
                      );
                    })}
                  </Table.Tr>
                ))}
              </Fragment>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>

      <Modal
        opened={summaryOpen}
        onClose={summaryCtl.close}
        title={S.roles.saveSummary}
        size="lg"
        centered
      >
        <Stack>
          {changes.length === 0 && <Text c="dimmed">{S.roles.nothingChanged}</Text>}
          {changes.map((c) => (
            <div key={c.role.id}>
              <Text fw={600}>{name(c.role)}</Text>
              {c.added.length > 0 && (
                <Group gap={4} mt={4}>
                  <Badge color="green">{S.roles.added}</Badge>
                  {c.added.map((k) => (
                    <Badge key={k} color="green" variant="light">
                      {nameOf(k)}
                    </Badge>
                  ))}
                </Group>
              )}
              {c.removed.length > 0 && (
                <Group gap={4} mt={4}>
                  <Badge color="red">{S.roles.removed}</Badge>
                  {c.removed.map((k) => (
                    <Badge key={k} color="red" variant="light">
                      {nameOf(k)}
                    </Badge>
                  ))}
                </Group>
              )}
            </div>
          ))}
          <Group justify="flex-end">
            <Button variant="default" onClick={summaryCtl.close}>
              {S.common.cancel}
            </Button>
            <Button
              onClick={() => save.mutate()}
              loading={save.isPending}
              disabled={changes.length === 0}
            >
              {S.common.confirm}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <RoleEditModal target={editing} onClose={() => setEditing(null)} />
      <RoleCloneModal source={cloning} onClose={() => setCloning(null)} />
    </>
  );
}

function RoleEditModal({
  target,
  onClose,
}: {
  target: RoleRow | 'new' | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const role = target && target !== 'new' ? target : null;
  const [code, setCode] = useState('');
  const [names, setNames] = useState<NamePair>({ nameAr: '', nameEn: '' });
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => {
    setCode('');
    setNames(initNames(role));
    setDescription(role?.description ?? '');
    setIsActive(role?.isActive ?? true);
    setConfirmDelete(false);
  }, [target, role]);

  const done = () => {
    notifyOk(S.users.saved);
    void qc.invalidateQueries({ queryKey: ['roles'] });
    void qc.invalidateQueries({ queryKey: ['meta', 'roles'] });
    onClose();
  };
  const save = useMutation({
    mutationFn: () =>
      role
        ? api(`/roles/${role.id}`, {
            method: 'PATCH',
            json: { ...nameBody(names), description, isActive },
          })
        : api('/roles', {
            method: 'POST',
            json: { code, ...nameBody(names), description: description || undefined },
          }),
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: () => api(`/roles/${role!.id}`, { method: 'DELETE' }),
    onSuccess: done,
  });

  return (
    <Modal
      opened={!!target}
      onClose={onClose}
      title={role ? S.common.edit : S.roles.create}
      centered
    >
      <Stack>
        {!role && (
          <TextInput
            label={S.roles.code}
            value={code}
            onChange={(e) => setCode(e.currentTarget.value)}
            dir="ltr"
          />
        )}
        <NameFields value={names} onChange={setNames} />
        <Textarea
          label={S.roles.description}
          value={description}
          onChange={(e) => setDescription(e.currentTarget.value)}
        />
        {role && (
          <Switch
            label={S.roles.active}
            checked={isActive}
            disabled={role.code === 'super_admin'}
            onChange={(e) => setIsActive(e.currentTarget.checked)}
          />
        )}
        {role?.isSystem && (
          <Badge variant="light" w="fit-content">
            {S.roles.system}
          </Badge>
        )}
        <Group justify="space-between">
          {role && !role.isSystem ? (
            confirmDelete ? (
              <Group gap="xs">
                <Text size="sm">{S.roles.deleteConfirm}</Text>
                <Button
                  color="red"
                  size="xs"
                  onClick={() => remove.mutate()}
                  loading={remove.isPending}
                >
                  {S.common.confirm}
                </Button>
                <Button variant="default" size="xs" onClick={() => setConfirmDelete(false)}>
                  {S.common.cancel}
                </Button>
              </Group>
            ) : (
              <Button color="red" variant="light" onClick={() => setConfirmDelete(true)}>
                {S.common.delete}
              </Button>
            )
          ) : (
            <span />
          )}
          <Group>
            <Button variant="default" onClick={onClose}>
              {S.common.cancel}
            </Button>
            <Button
              onClick={() => save.mutate()}
              loading={save.isPending}
              disabled={!namesOk(names) || (!role && !/^[a-z][a-z0-9_]{2,40}$/.test(code))}
            >
              {S.common.save}
            </Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}

function RoleCloneModal({ source, onClose }: { source: RoleRow | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [names, setNames] = useState<NamePair>({ nameAr: '', nameEn: '' });
  useEffect(() => {
    setCode('');
    setNames(source ? copyOfNames(initNames(source)) : { nameAr: '', nameEn: '' });
  }, [source]);
  const clone = useMutation({
    mutationFn: () =>
      api(`/roles/${source!.id}/clone`, { method: 'POST', json: { code, ...nameBody(names) } }),
    onSuccess: () => {
      notifyOk(S.users.saved);
      void qc.invalidateQueries({ queryKey: ['roles'] });
      void qc.invalidateQueries({ queryKey: ['meta', 'roles'] });
      onClose();
    },
  });
  return (
    <Modal opened={!!source} onClose={onClose} title={S.roles.clone} centered>
      <Stack>
        <TextInput
          label={S.roles.code}
          value={code}
          onChange={(e) => setCode(e.currentTarget.value)}
          dir="ltr"
        />
        <NameFields value={names} onChange={setNames} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {S.common.cancel}
          </Button>
          <Button
            onClick={() => clone.mutate()}
            loading={clone.isPending}
            disabled={!/^[a-z][a-z0-9_]{2,40}$/.test(code) || !namesOk(names)}
          >
            {S.common.confirm}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
