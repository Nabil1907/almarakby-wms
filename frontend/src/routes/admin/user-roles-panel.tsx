import { Badge, Button, Group, Select, Stack, Table, Text } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useRoleOptions } from '../../components/catalog';
import {
  ScopePicker,
  emptyScope,
  scopeComplete,
  useScopeLabel,
  type ScopeValue,
} from '../../components/scope-picker';
import { ConfirmButton } from '../../components/ui';
import { S } from '../../i18n';
import { api } from '../../lib/api';
import { useName, type Named } from '../../lib/name';
import { notifyOk } from '../../lib/notify';

export interface UserRoleRow {
  id: string;
  scopeType: 'ALL' | 'FACTORY' | 'WAREHOUSE';
  factoryId: string | null;
  warehouseId: string | null;
  role: Named & { id: string; code: string };
}

/** A user's roles with their scopes; add one with a scope picker, remove one with confirmation. */
export function UserRolesPanel({
  userId,
  roles,
  canEdit,
}: {
  userId: string;
  roles: UserRoleRow[];
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const name = useName();
  const { data: roleOptions } = useRoleOptions();
  const scopeLabel = useScopeLabel();
  const [roleId, setRoleId] = useState<string | null>(null);
  const [scope, setScope] = useState<ScopeValue>(emptyScope);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['users'] });
  };
  const add = useMutation({
    mutationFn: () => api(`/users/${userId}/roles`, { method: 'POST', json: { roleId, ...scope } }),
    onSuccess: () => {
      notifyOk(S.users.saved);
      setRoleId(null);
      setScope(emptyScope);
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (userRoleId: string) =>
      api(`/users/${userId}/roles/${userRoleId}`, { method: 'DELETE' }),
    onSuccess: () => {
      notifyOk(S.users.saved);
      refresh();
    },
  });

  return (
    <Stack>
      <Table withTableBorder>
        <Table.Tbody>
          {roles.length === 0 && (
            <Table.Tr>
              <Table.Td c="dimmed">{S.common.empty}</Table.Td>
            </Table.Tr>
          )}
          {roles.map((r) => (
            <Table.Tr key={r.id}>
              <Table.Td>
                <Text fw={500}>{name(r.role)}</Text>
              </Table.Td>
              <Table.Td>
                <Badge variant="light">{scopeLabel(r)}</Badge>
              </Table.Td>
              {canEdit && (
                <Table.Td w={90}>
                  <ConfirmButton
                    label={S.common.remove}
                    message={S.users.removeRoleConfirm}
                    onConfirm={() => remove.mutateAsync(r.id)}
                    size="xs"
                  />
                </Table.Td>
              )}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {canEdit && (
        <Stack gap="xs">
          <Select
            label={S.users.addRole}
            placeholder={S.users.role}
            data={(roleOptions ?? []).map((r) => ({ value: r.id, label: name(r) }))}
            value={roleId}
            onChange={setRoleId}
          />
          <ScopePicker value={scope} onChange={setScope} />
          <Group>
            <Button
              onClick={() => add.mutate()}
              loading={add.isPending}
              disabled={!roleId || !scopeComplete(scope)}
            >
              {S.common.add}
            </Button>
          </Group>
        </Stack>
      )}
    </Stack>
  );
}
