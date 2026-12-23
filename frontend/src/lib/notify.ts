import { notifications } from '@mantine/notifications';
import { S } from '../i18n';
import { ApiError } from './api';
import { getLang } from './lang';

/** Toast: the top corner away from the side menu (app/providers.tsx), --navy (or --warn for errors), 3 seconds. */
const base = {
  autoClose: 3000,
  withCloseButton: false,
  styles: {
    root: { borderRadius: 12, justifyContent: 'center', textAlign: 'center' as const },
    description: { fontWeight: 500 },
  },
};

export const notifyOk = (message: string) =>
  notifications.show({
    ...base,
    message,
    styles: {
      ...base.styles,
      root: { ...base.styles.root, background: 'var(--navy)' },
      description: { color: 'var(--on-navy)', fontWeight: 500 },
    },
  });

export function notifyError(error: unknown) {
  const message = error instanceof ApiError ? error.localized(getLang()) : S.lang.unknownError;
  notifications.show({
    ...base,
    message,
    styles: {
      ...base.styles,
      root: { ...base.styles.root, background: 'var(--warn)' },
      description: { color: 'var(--on-solid)', fontWeight: 500 },
    },
  });
}
