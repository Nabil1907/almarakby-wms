import {
  Alert,
  Badge,
  Button,
  Drawer,
  Group,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Avatar, type PersonRef } from '../../components/avatar';
import { Can } from '../../components/can';
import { usePermissionCatalog } from '../../components/catalog';
import { Ltr } from '../../components/doc-no';
import { PageHeader } from '../../components/ui';
import { S } from '../../i18n';
import { api, apiBlob } from '../../lib/api';
import { useAuth } from '../../lib/auth-store';
import { formatDateTime } from '../../lib/format';
import { useLang } from '../../lib/lang';
import { pickName, useName, type Named } from '../../lib/name';
import { notifyError } from '../../lib/notify';
import { useScopes } from '../../lib/permissions';

interface AuditRow {
  id: string;
  occurredAt: string;
  viaDelegation: boolean;
  action: string;
  entityType: string;
  entityId: string | null;
  factoryId: string | null;
  result: 'SUCCESS' | 'DENIED' | 'FAILED';
  reason: string | null;
  ip: string | null;
  requestId: string | null;
  hash?: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  user: (PersonRef & { username: string }) | null;
}

const RESULT_COLOR = { SUCCESS: 'green', DENIED: 'orange', FAILED: 'red' } as const;

interface Filters {
  userId: string | null;
  action: string | null;
  entityType: string;
  result: string | null;
  factoryId: string | null;
  from: string;
  to: string;
}
const emptyFilters: Filters = {
  userId: null,
  action: null,
  entityType: '',
  result: null,
  factoryId: null,
  from: '',
  to: '',
};

const entityLabel = (type: string) => (S.audit.entity_ as Record<string, string>)[type] ?? type;

function toQuery(f: Filters, cursor?: string) {
  const p = new URLSearchParams();
  if (f.userId) p.set('userId', f.userId);
  if (f.action) p.set('action', f.action);
  if (f.entityType) p.set('entityType', f.entityType);
  if (f.result) p.set('result', f.result);
  if (f.factoryId) p.set('factoryId', f.factoryId);
  if (f.from) p.set('from', new Date(f.from).toISOString());
  if (f.to) p.set('to', new Date(f.to).toISOString());
  if (cursor) p.set('cursor', cursor);
  return p;
}

/** Label of an action (in the UI language): an audit event, or the permission's name. */
function useActionLabel() {
  const lang = useLang();
  const { nameOf } = usePermissionCatalog();
  const events = useQuery({
    queryKey: ['meta', 'enums'],
    queryFn: () => api<{ auditEvents: (Named & { value: string })[] }>('/meta/enums'),
    staleTime: Infinity,
  });
  const map = Object.fromEntries(
    (events.data?.auditEvents ?? []).map((e) => [e.value, pickName(e, lang)]),
  );
  return { label: (a: string) => map[a] ?? nameOf(a), events: events.data?.auditEvents ?? [] };
}

export function AuditRoute() {
  const { user } = useAuth();
  const name = useName();
  const { label, events } = useActionLabel();
  const { modules } = usePermissionCatalog();
  const { data: scopes } = useScopes();
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [selected, setSelected] = useState<string | null>(null);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) =>
    setFilters((f) => ({ ...f, [k]: v }));

  const actors = useQuery({
    queryKey: ['audit', 'actors'],
    queryFn: () => api<(Named & { id: string })[]>('/audit/actors'),
    staleTime: 60_000,
  });
  const rows = useInfiniteQuery({
    queryKey: ['audit', 'list', filters],
    queryFn: ({ pageParam }) =>
      api<{ items: AuditRow[]; nextCursor: string | null }>(
        `/audit?${toQuery(filters, pageParam)}`,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = rows.data?.pages.flatMap((p) => p.items) ?? [];

  const verify = useMutation({
    mutationFn: () =>
      api<{ ok: boolean; checked: number; firstBrokenId?: string }>('/audit/verify', {
        method: 'POST',
      }),
  });
  const exportXlsx = useMutation({
    mutationFn: async () => {
      const blob = await apiBlob(`/audit/export?${toQuery(filters)}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'audit-log.xlsx';
      a.click();
      URL.revokeObjectURL(url);
    },
    onError: notifyError,
  });

  // Some actions are both an event and a permission; the Select throws on a repeated value.
  const eventKeys = new Set(events.map((e) => e.value));
  const actionOptions = [
    { group: S.audit.action, items: events.map((e) => ({ value: e.value, label: name(e) })) },
    ...modules.map((m) => ({
      group: name(m),
      items: m.permissions
        .filter((p) => !eventKeys.has(p.key))
        .map((p) => ({ value: p.key, label: name(p) })),
    })),
  ];

  return (
    <>
      <PageHeader
        title={S.audit.title}
        actions={
          <>
            <Can perm="export.excel">
              <Button
                variant="default"
                onClick={() => exportXlsx.mutate()}
                loading={exportXlsx.isPending}
              >
                {S.audit.export}
              </Button>
            </Can>
            {user?.isSuperAdmin && (
              <Button variant="light" onClick={() => verify.mutate()} loading={verify.isPending}>
                {S.audit.verify}
              </Button>
            )}
          </>
        }
      />
      {verify.data && (
        <Alert
          mb="md"
          color={verify.data.ok ? 'green' : 'red'}
          withCloseButton
          onClose={() => verify.reset()}
        >
          {verify.data.ok
            ? S.audit.verifyOk(verify.data.checked)
            : S.audit.verifyBroken(verify.data.firstBrokenId ?? '?')}
        </Alert>
      )}

      <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} mb="md">
        <Select
          label={S.audit.user}
          searchable
          clearable
          data={(actors.data ?? []).map((u) => ({ value: u.id, label: name(u) }))}
          value={filters.userId}
          onChange={(v) => set('userId', v)}
        />
        <Select
          label={S.audit.action}
          searchable
          clearable
          data={actionOptions}
          value={filters.action}
          onChange={(v) => set('action', v)}
        />
        <Select
          label={S.audit.entityType}
          searchable
          clearable
          data={Object.entries(S.audit.entity_).map(([value, label]) => ({ value, label }))}
          value={filters.entityType || null}
          onChange={(v) => set('entityType', v ?? '')}
        />
        <Select
          label={S.audit.result}
          clearable
          data={Object.entries(S.audit.result_).map(([value, label]) => ({ value, label }))}
          value={filters.result}
          onChange={(v) => set('result', v)}
        />
        <Select
          label={S.audit.factory}
          clearable
          data={(scopes?.factories ?? []).map((f) => ({ value: f.id, label: name(f) }))}
          value={filters.factoryId}
          onChange={(v) => set('factoryId', v)}
        />
        <TextInput
          type="datetime-local"
          label={S.common.from}
          value={filters.from}
          onChange={(e) => set('from', e.currentTarget.value)}
        />
        <TextInput
          type="datetime-local"
          label={S.common.to}
          value={filters.to}
          onChange={(e) => set('to', e.currentTarget.value)}
        />
        <Group align="flex-end">
          <Button variant="subtle" onClick={() => setFilters(emptyFilters)}>
            {S.common.all}
          </Button>
        </Group>
      </SimpleGrid>

      <Table.ScrollContainer minWidth={800}>
        <Table highlightOnHover withTableBorder>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{S.audit.time}</Table.Th>
              <Table.Th>{S.audit.user}</Table.Th>
              <Table.Th>{S.audit.action}</Table.Th>
              <Table.Th>{S.audit.entity}</Table.Th>
              <Table.Th>{S.audit.result}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {items.map((r) => (
              <Table.Tr key={r.id} onClick={() => setSelected(r.id)} style={{ cursor: 'pointer' }}>
                <Table.Td>{formatDateTime(r.occurredAt)}</Table.Td>
                <Table.Td>
                  {r.user ? (
                    <Group gap="xs" wrap="nowrap">
                      <Avatar person={r.user} size={28} /> {name(r.user)}
                    </Group>
                  ) : (
                    S.common.none
                  )}
                </Table.Td>
                <Table.Td>
                  {label(r.action)}{' '}
                  {r.viaDelegation && (
                    <Badge size="xs" color="orange">
                      {S.audit.delegation}
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{entityLabel(r.entityType)}</Text>
                  <Text size="xs" c="dimmed" dir="ltr" ta="right">
                    {r.entityId}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Badge color={RESULT_COLOR[r.result]} variant="light">
                    {S.audit.result_[r.result]}
                  </Badge>
                </Table.Td>
              </Table.Tr>
            ))}
            {!rows.isLoading && items.length === 0 && (
              <Table.Tr>
                <Table.Td colSpan={5} ta="center" c="dimmed">
                  {S.common.empty}
                </Table.Td>
              </Table.Tr>
            )}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      {rows.hasNextPage && (
        <Group justify="center" mt="md">
          <Button
            variant="default"
            onClick={() => void rows.fetchNextPage()}
            loading={rows.isFetchingNextPage}
          >
            {S.common.loadMore}
          </Button>
        </Group>
      )}

      <Drawer
        opened={!!selected}
        onClose={() => setSelected(null)}
        title={S.audit.details}
        position="left"
        size="xl"
      >
        {selected && <AuditDetails id={selected} label={label} />}
      </Drawer>
    </>
  );
}

function AuditDetails({ id, label }: { id: string; label: (a: string) => string }) {
  const name = useName();
  const q = useQuery({
    queryKey: ['audit', 'one', id],
    queryFn: () => api<AuditRow>(`/audit/${id}`),
  });
  const r = q.data;
  if (!r) return <Text c="dimmed">{S.common.loading}</Text>;
  return (
    <Stack>
      <Group justify="space-between">
        <Text fw={600}>{label(r.action)}</Text>
        <Badge color={RESULT_COLOR[r.result]}>{S.audit.result_[r.result]}</Badge>
      </Group>
      <Text size="sm">
        {formatDateTime(r.occurredAt)} · {name(r.user) || S.common.none}
        {r.viaDelegation ? ` · ${S.audit.delegation}` : ''}
      </Text>
      <Text size="sm" c="dimmed">
        {entityLabel(r.entityType)} <Ltr>{r.entityId}</Ltr>
      </Text>
      {r.reason && (
        <Text size="sm">
          {S.audit.reasonLabel}: {r.reason}
        </Text>
      )}
      <Text size="xs" c="dimmed">
        {S.audit.ip}: <Ltr>{r.ip ?? '-'}</Ltr> · {S.audit.request}: <Ltr>{r.requestId ?? '-'}</Ltr>
      </Text>
      <DiffView before={r.before} after={r.after} />
    </Stack>
  );
}

const show = (v: unknown) => (v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v));

/** Two columns, before and after; every field that differs is highlighted. */
export function DiffView({
  before,
  after,
}: {
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  if (keys.length === 0) return <Text c="dimmed">{S.audit.noChanges}</Text>;
  return (
    <Table withTableBorder withColumnBorders>
      <Table.Thead>
        <Table.Tr>
          <Table.Th />
          <Table.Th>{S.audit.before}</Table.Th>
          <Table.Th>{S.audit.after}</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {keys.map((k) => {
          const changed = JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k]);
          return (
            <Table.Tr key={k}>
              <Table.Td fw={500} dir="ltr" ta="right">
                {k}
              </Table.Td>
              <Table.Td
                bg={changed && k in (before ?? {}) ? 'var(--warn-soft)' : undefined}
                dir="ltr"
                ta="right"
              >
                <Text size="sm" style={{ wordBreak: 'break-all' }}>
                  {show(before?.[k])}
                </Text>
              </Table.Td>
              <Table.Td
                bg={changed && k in (after ?? {}) ? 'var(--ok-soft)' : undefined}
                dir="ltr"
                ta="right"
              >
                <Text size="sm" style={{ wordBreak: 'break-all' }}>
                  {show(after?.[k])}
                </Text>
              </Table.Td>
            </Table.Tr>
          );
        })}
      </Table.Tbody>
    </Table>
  );
}
