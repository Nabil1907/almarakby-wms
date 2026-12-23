import { Button, Group, Stack, Text, Title } from '@mantine/core';
import { Can } from '../components/can';
import { HealthStatus } from '../components/health-status';
import { S } from '../i18n';

/** Quick actions are placeholders until the warehouse screens exist; each declares its permission. */
export function HomeRoute() {
  return (
    <Stack>
      <Title order={2}>{S.home.title}</Title>
      <Text c="dimmed">{S.home.subtitle}</Text>
      <Title order={5}>{S.home.quick}</Title>
      <Group>
        <Can perm="receipts.create">
          <Button disabled>{S.home.newReceipt}</Button>
        </Can>
        <Can perm="orders.create">
          <Button disabled>{S.home.newSale}</Button>
        </Can>
        <Can perm="transfers.create">
          <Button disabled>{S.home.newTransfer}</Button>
        </Can>
        <Can perm="counts.create">
          <Button disabled>{S.home.newCount}</Button>
        </Can>
      </Group>
      <HealthStatus />
    </Stack>
  );
}
