import {
  Alert,
  Badge,
  Button,
  Group,
  Select,
  SegmentedControl,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { usePermissionCatalog } from '../../components/catalog';
import {
  ScopePicker,
  emptyScope,
  scopeComplete,
  useScopeLabel,
  type ScopeValue,
} from '../../components/scope-picker';
import { ConfirmButton, PageHeader, PageLoader } from '../../components/ui';
import { S } from '../../i18n';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useName, type Named } from '../../lib/name';
import { notifyOk } from '../../lib/notify';
import { usePermission } from '../../lib/permissions';
import { UserRolesPanel, type UserRoleRow } from './user-roles-panel';

interface Source {
  kind: 'superadmin' | 'role' | 'override' | 'delegation';
  roleNameAr?: string;
  roleNameEn?: string;
  validTo?: string | null;
  fromUserName?: string;
  fromUserNameEn?: string;
}
interface Effective {
  user: Named & { id: string; isSuperAdmin: boolean };
  permissions: {
    key: string;
    viaDelegation: boolean;
    scopes: {
      type: 'ALL' | 'FACTORY' | 'WAREHOUSE';
      factoryId?: string;
      warehouseId?: string;
      sources: Source[];
    }[];
    denies: {
      type: 'ALL' | 'FACTORY' | 'WAREHOUSE';
      factoryId?: string;
      warehouseId?: string;
      validTo: string | null;
      reason: string;
    }[];
  }[];
}
interface Override {
  id: string;
  permissionKey: string;
  effect: 'ALLOW' | 'DENY';
  scopeType: 'ALL' | 'FACTORY' | 'WAREHOUSE';
  factoryId: string | null;
  warehouseId: string | null;
  validFrom: string;
  validTo: string | null;
  reason: string;
  status: 'active' | 'upcoming' | 'expired' | 'revoked';
  delegationId: string | null;
  createdBy: Named;
}

const STATUS_COLOR = {
  active: 'green',
  upcoming: 'blue',
  expired: 'gray',
  revoked: 'red',
} as const;

export function UserPermissionsRoute() {
  const { id = '' } = useParams();
  const canManageRoles = usePermission('users.manage');
  const user = useQuery({
    queryKey: ['users', 'one', id],
    queryFn: () =>
      api<Named & { id: string; isSuperAdmin: boolean; userRoles: UserRoleRow[] }>(
        `/users/${id}`,
      ),
    enabled: canManageRoles,
  });
  const effective = useQuery({
    queryKey: ['effective', id],
    queryFn: () => api<Effective>(`/users/${id}/effective-permissions`),
  });

  const userName = useName();
  if (effective.isLoading) return <PageLoader />;
  const name = userName(effective.data?.user);

  return (
    <>
      <PageHeader title={`${S.perms.title} ${name}`} />
      <Tabs defaultValue="effective">
        <Tabs.List mb="md">
          <Tabs.Tab value="effective">{S.perms.tabEffective}</Tabs.Tab>
          <Tabs.Tab value="overrides">{S.perms.tabOverrides}</Tabs.Tab>
          <Tabs.Tab value="roles">{S.perms.tabRoles}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="effective">
          {effective.data && <EffectiveTab data={effective.data} />}
        </Tabs.Panel>
        <Tabs.Panel value="overrides">
          <OverridesTab userId={id} locked={!!effective.data?.user.isSuperAdmin} />
        </Tabs.Panel>
        <Tabs.Panel value="roles">
          {user.data ? (
            <UserRolesPanel
              userId={id}
              roles={user.data.userRoles}
              canEdit={canManageRoles && !user.data.isSuperAdmin}
            />
          ) : (
            <Text c="dimmed">{S.common.loading}</Text>
          )}
        </Tabs.Panel>
      </Tabs>
    </>
  );
}

function EffectiveTab({ data }: { data: Effective }) {
  const pick = useName();
  const { modules } = usePermissionCatalog();
  const scopeLabel = useScopeLabel();
  const byKey = Object.fromEntries(data.permissions.map((p) => [p.key, p]));

  const chip = (s: Source, i: number) => {
    const text =
      s.kind === 'role'
        ? S.perms.sourceRole(pick({ nameAr: s.roleNameAr, nameEn: s.roleNameEn }))
        : s.kind === 'delegation'
          ? S.perms.sourceDelegation(pick({ fullNameAr: s.fromUserName, fullNameEn: s.fromUserNameEn }))
          : s.kind === 'override'
            ? S.perms.sourceOverride(s.validTo ? formatDateTime(s.validTo) : null)
            : S.perms.sourceSuper;
    return (
      <Badge
        key={i}
        variant="light"
        color={
          s.kind === 'delegation'
            ? 'orange'
            : s.kind === 'override'
              ? 'violet'
              : s.kind === 'superadmin'
                ? 'grape'
                : 'blue'
        }
      >
        {text}
      </Badge>
    );
  };

  return (
    <Stack>
      {modules.map((m) => {
        const rows = m.permissions.filter((p) => byKey[p.key]);
        if (rows.length === 0) return null;
        return (
          <div key={m.key}>
            <Text fw={600} mb={4}>
              {pick(m)}
            </Text>
            <Table withTableBorder>
              <Table.Tbody>
                {rows.map((p) => {
                  const r = byKey[p.key];
                  return (
                    <Table.Tr key={p.key}>
                      <Table.Td w="30%">{pick(p)}</Table.Td>
                      <Table.Td>
                        <Stack gap={4}>
                          {r.scopes.map((s, i) => (
                            <Group key={i} gap={6}>
                              <Badge variant="outline">{scopeLabel(s)}</Badge>
                              {s.sources.map(chip)}
                            </Group>
                          ))}
                          {r.denies.map((d, i) => (
                            <Group key={`d${i}`} gap={6}>
                              <Badge color="red" variant="filled">
                                {S.perms.deniedIn} {scopeLabel(d)}
                              </Badge>
                              <Text size="xs" c="dimmed">
                                {d.reason}
                                {d.validTo ? ` — ${formatDateTime(d.validTo)}` : ''}
                              </Text>
                            </Group>
                          ))}
                        </Stack>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </div>
        );
      })}
      {data.permissions.length === 0 && <Alert>{S.perms.noPermissions}</Alert>}
    </Stack>
  );
}

function OverridesTab({ userId, locked }: { userId: string; locked: boolean }) {
  const qc = useQueryClient();
  const pick = useName();
  const { modules, nameOf } = usePermissionCatalog();
  const scopeLabel = useScopeLabel();
  const list = useQuery({
    queryKey: ['overrides', userId],
    queryFn: () => api<Override[]>(`/users/${userId}/overrides`),
  });
  const [key, setKey] = useState<string | null>(null);
  const [effect, setEffect] = useState<'ALLOW' | 'DENY'>('DENY');
  const [scope, setScope] = useState<ScopeValue>(emptyScope);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['overrides', userId] });
    void qc.invalidateQueries({ queryKey: ['effective', userId] });
  };
  const add = useMutation({
    mutationFn: () =>
      api('/users/' + userId + '/overrides', {
        method: 'POST',
        json: {
          permissionKey: key,
          effect,
          ...scope,
          reason,
          validFrom: from ? new Date(from).toISOString() : undefined,
          validTo: to ? new Date(to).toISOString() : undefined,
        },
      }),
    onSuccess: () => {
      notifyOk(S.users.saved);
      setKey(null);
      setReason('');
      setFrom('');
      setTo('');
      setScope(emptyScope);
      refresh();
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/overrides/${id}/revoke`, { method: 'POST' }),
    onSuccess: () => {
      notifyOk(S.users.saved);
      refresh();
    },
  });

  return (
    <Stack>
      {!locked && (
        <Stack
          gap="xs"
          p="md"
          style={{ border: '1px solid var(--mantine-color-gray-3)', borderRadius: 8 }}
        >
          <Group grow align="flex-start">
            <Select
              label={S.perms.permission}
              searchable
              data={modules.map((m) => ({
                group: pick(m),
                items: m.permissions.map((p) => ({ value: p.key, label: pick(p) })),
              }))}
              value={key}
              onChange={setKey}
            />
            <div>
              <Text size="sm" fw={500} mb={4}>
                {S.perms.effect}
              </Text>
              <SegmentedControl
                fullWidth
                value={effect}
                onChange={(v) => setEffect(v as 'ALLOW' | 'DENY')}
                data={[
                  { value: 'ALLOW', label: S.perms.allow },
                  { value: 'DENY', label: S.perms.deny },
                ]}
              />
            </div>
          </Group>
          <ScopePicker value={scope} onChange={setScope} />
          <Group grow>
            <TextInput
              type="datetime-local"
              label={S.perms.validFrom}
              value={from}
              onChange={(e) => setFrom(e.currentTarget.value)}
            />
            <TextInput
              type="datetime-local"
              label={S.perms.validTo}
              placeholder={S.perms.noEnd}
              value={to}
              onChange={(e) => setTo(e.currentTarget.value)}
            />
          </Group>
          <TextInput
            label={S.perms.reason}
            value={reason}
            onChange={(e) => setReason(e.currentTarget.value)}
          />
          <Group>
            <Button
              onClick={() => add.mutate()}
              loading={add.isPending}
              disabled={!key || reason.trim().length < 3 || !scopeComplete(scope)}
            >
              {S.perms.addOverride}
            </Button>
          </Group>
        </Stack>
      )}

      <Table withTableBorder>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{S.perms.permission}</Table.Th>
            <Table.Th>{S.perms.effect}</Table.Th>
            <Table.Th>{S.scope.type}</Table.Th>
            <Table.Th>
              {S.perms.validFrom} / {S.perms.validTo}
            </Table.Th>
            <Table.Th>{S.perms.reason}</Table.Th>
            <Table.Th>{S.users.status}</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {(list.data ?? []).map((o) => (
            <Table.Tr key={o.id}>
              <Table.Td>{nameOf(o.permissionKey)}</Table.Td>
              <Table.Td>
                <Badge color={o.effect === 'DENY' ? 'red' : 'green'} variant="light">
                  {o.effect === 'DENY' ? S.perms.deny : S.perms.allow}
                </Badge>
              </Table.Td>
              <Table.Td>{scopeLabel(o)}</Table.Td>
              <Table.Td>
                {formatDateTime(o.validFrom)} →{' '}
                {o.validTo ? formatDateTime(o.validTo) : S.perms.noEnd}
              </Table.Td>
              <Table.Td>
                {o.reason}
                {o.delegationId ? ` (${S.perms.viaDelegation})` : ''}
              </Table.Td>
              <Table.Td>
                <Badge color={STATUS_COLOR[o.status]} variant="light">
                  {S.perms.status[o.status]}
                </Badge>
              </Table.Td>
              <Table.Td>
                {(o.status === 'active' || o.status === 'upcoming') && !o.delegationId && (
                  <ConfirmButton
                    label={S.common.revoke}
                    message={S.perms.revokeConfirm}
                    size="xs"
                    onConfirm={() => revoke.mutateAsync(o.id)}
                  />
                )}
              </Table.Td>
            </Table.Tr>
          ))}
          {list.data?.length === 0 && (
            <Table.Tr>
              <Table.Td colSpan={7} ta="center" c="dimmed">
                {S.common.empty}
              </Table.Td>
            </Table.Tr>
          )}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}
