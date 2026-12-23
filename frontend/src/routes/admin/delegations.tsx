import {
  Badge,
  Button,
  Group,
  MultiSelect,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { usePermissionCatalog } from '../../components/catalog';
import { ConfirmButton, PageHeader } from '../../components/ui';
import { S } from '../../i18n';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useName, type Named } from '../../lib/name';
import { notifyOk } from '../../lib/notify';
import { allows, usePermissions } from '../../lib/permissions';

/** The approval keys: "كل صلاحيات الموافقة". */
export const APPROVAL_KEYS = [
  'series.reconcile',
  'transfers.approve',
  'counts.approve',
  'receipts.decide_shortage',
  'transfers.decide_diff',
];

interface DelegationRow {
  id: string;
  validFrom: string;
  validTo: string;
  reason: string;
  fromUser: Named & { id: string };
  toUser: Named & { id: string };
  overrides: { permissionKey: string }[];
}

const toLocalInput = (d: Date) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function DelegationsRoute() {
  const qc = useQueryClient();
  const name = useName();
  const { modules, nameOf } = usePermissionCatalog();
  const { data: mine } = usePermissions();
  const candidates = useQuery({
    queryKey: ['delegation-candidates'],
    queryFn: () =>
      api<(Named & { id: string; username: string })[]>('/delegations/candidates'),
  });
  const list = useQuery({
    queryKey: ['delegations'],
    queryFn: () => api<DelegationRow[]>('/delegations'),
  });

  const [toUserId, setToUserId] = useState<string | null>(null);
  const [keys, setKeys] = useState<string[]>([]);
  const [from, setFrom] = useState(toLocalInput(new Date()));
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');

  // You can only delegate what you hold.
  const heldGroups = modules
    .map((m) => ({
      group: name(m),
      items: m.permissions
        .filter((p) => allows(mine, p.key))
        .map((p) => ({ value: p.key, label: name(p) })),
    }))
    .filter((g) => g.items.length > 0);
  const heldKeys = new Set(heldGroups.flatMap((g) => g.items.map((i) => i.value)));

  const create = useMutation({
    mutationFn: () =>
      api('/delegations', {
        method: 'POST',
        json: {
          toUserId,
          permissionKeys: keys,
          reason,
          validFrom: new Date(from).toISOString(),
          validTo: new Date(to).toISOString(),
        },
      }),
    onSuccess: () => {
      notifyOk(S.delegations.created);
      setKeys([]);
      setReason('');
      setTo('');
      setToUserId(null);
      void qc.invalidateQueries({ queryKey: ['delegations'] });
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/delegations/${id}/revoke`, { method: 'POST' }),
    onSuccess: () => {
      notifyOk(S.users.saved);
      void qc.invalidateQueries({ queryKey: ['delegations'] });
    },
  });

  const valid =
    !!toUserId &&
    keys.length > 0 &&
    !!from &&
    !!to &&
    new Date(to) > new Date(from) &&
    reason.trim().length >= 3;

  return (
    <>
      <PageHeader title={S.delegations.title} />
      <Stack
        gap="xs"
        p="md"
        mb="lg"
        style={{ border: '1px solid var(--mantine-color-gray-3)', borderRadius: 8 }}
      >
        <Select
          label={S.delegations.person}
          searchable
          data={(candidates.data ?? []).map((u) => ({ value: u.id, label: name(u) }))}
          value={toUserId}
          onChange={setToUserId}
        />
        <MultiSelect
          label={S.delegations.keys}
          searchable
          data={heldGroups}
          value={keys}
          onChange={setKeys}
        />
        <Group>
          <Button
            variant="light"
            size="xs"
            onClick={() => setKeys(APPROVAL_KEYS.filter((k) => heldKeys.has(k)))}
          >
            {S.delegations.presetApprovals}
          </Button>
          <Text size="xs" c="dimmed">
            {S.delegations.onlyHeld}
          </Text>
        </Group>
        <Group grow>
          <TextInput
            type="datetime-local"
            label={S.delegations.from}
            value={from}
            onChange={(e) => setFrom(e.currentTarget.value)}
          />
          <TextInput
            type="datetime-local"
            label={S.delegations.to}
            value={to}
            onChange={(e) => setTo(e.currentTarget.value)}
          />
        </Group>
        <TextInput
          label={S.delegations.reason}
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
        />
        <Group>
          <Button onClick={() => create.mutate()} loading={create.isPending} disabled={!valid}>
            {S.delegations.submit}
          </Button>
        </Group>
      </Stack>

      <Text fw={600} mb="xs">
        {S.delegations.current}
      </Text>
      <Table withTableBorder>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{S.delegations.by}</Table.Th>
            <Table.Th>{S.delegations.toUser}</Table.Th>
            <Table.Th>{S.delegations.keys}</Table.Th>
            <Table.Th>
              {S.delegations.from} / {S.delegations.to}
            </Table.Th>
            <Table.Th>{S.delegations.reason}</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {(list.data ?? []).map((d) => (
            <Table.Tr key={d.id}>
              <Table.Td>{name(d.fromUser)}</Table.Td>
              <Table.Td>{name(d.toUser)}</Table.Td>
              <Table.Td>
                <Group gap={4}>
                  {[...new Set(d.overrides.map((o) => o.permissionKey))].map((k) => (
                    <Badge key={k} variant="light">
                      {nameOf(k)}
                    </Badge>
                  ))}
                </Group>
              </Table.Td>
              <Table.Td>
                {formatDateTime(d.validFrom)} → {formatDateTime(d.validTo)}
              </Table.Td>
              <Table.Td>{d.reason}</Table.Td>
              <Table.Td>
                <ConfirmButton
                  label={S.common.revoke}
                  message={S.delegations.revokeConfirm}
                  size="xs"
                  onConfirm={() => revoke.mutateAsync(d.id)}
                />
              </Table.Td>
            </Table.Tr>
          ))}
          {list.data?.length === 0 && (
            <Table.Tr>
              <Table.Td colSpan={6} ta="center" c="dimmed">
                {S.common.empty}
              </Table.Td>
            </Table.Tr>
          )}
        </Table.Tbody>
      </Table>
    </>
  );
}
