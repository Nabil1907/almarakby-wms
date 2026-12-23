import { Alert, Badge, Card, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { S } from '../i18n';
import { fetchHealth } from '../lib/api';
import { formatDateTime } from '../lib/format';

function StatusRow({ label, up }: { label: string; up: boolean }) {
  return (
    <Group justify="space-between">
      <Text>{label}</Text>
      <Badge color={up ? 'green' : 'red'} variant="light" data-testid={`status-${label}`}>
        {up ? S.health.up : S.health.down}
      </Badge>
    </Group>
  );
}

/** Calls GET /health to prove the frontend ↔ API ↔ DB wiring works. */
export function HealthStatus() {
  const { data, error, isLoading, dataUpdatedAt } = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    refetchInterval: 15_000,
    retry: false,
  });

  return (
    <Card withBorder maw={420}>
      <Stack>
        <Title order={4}>{S.health.title}</Title>
        {isLoading && (
          <Group>
            <Loader size="sm" />
            <Text>{S.health.checking}</Text>
          </Group>
        )}
        {error && (
          <Alert color="red">
            <StatusRow label={S.health.api} up={false} />
          </Alert>
        )}
        {data && (
          <>
            <StatusRow label={S.health.api} up />
            <StatusRow label={S.health.db} up={data.db === 'up'} />
            <StatusRow label={S.health.redis} up={data.redis === 'up'} />
            <Text size="xs" c="dimmed">
              {S.health.checkedAt}: {formatDateTime(dataUpdatedAt)}
            </Text>
          </>
        )}
      </Stack>
    </Card>
  );
}
