import { Button, Center, Group, Loader, Modal, Stack, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { S } from '../i18n';
import { BrandLogo } from './brand-logo';

export { PageHeader } from './page-header';

export function PageLoader() {
  return (
    <Center h="60vh">
      <Stack align="center" gap="md">
        <BrandLogo width={140} />
        <Loader />
      </Stack>
    </Center>
  );
}

/** A destructive action always asks first; the confirm button can say what it will do. */
export function ConfirmButton({
  label,
  message,
  onConfirm,
  confirmLabel,
  color = 'red',
  variant = 'light',
  size = 'sm',
  loading,
  disabled,
}: {
  label: string;
  message: string;
  onConfirm: () => void | Promise<unknown>;
  confirmLabel?: string;
  color?: string;
  variant?: string;
  size?: string;
  loading?: boolean;
  disabled?: boolean;
}) {
  const [opened, { open, close }] = useDisclosure(false);
  return (
    <>
      <Button color={color} variant={variant} size={size} onClick={open} loading={loading} disabled={disabled}>
        {label}
      </Button>
      <Modal opened={opened} onClose={close} title={label} centered>
        <Stack>
          <Text>{message}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              {S.common.cancel}
            </Button>
            <Button
              color={color}
              onClick={async () => {
                close();
                await onConfirm();
              }}
            >
              {confirmLabel ?? S.common.confirm}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
