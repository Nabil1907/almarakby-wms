import '@mantine/notifications/styles.css';
import { DirectionProvider, MantineProvider, useDirection } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Fragment, useEffect, type ReactNode } from 'react';
import { dirOf, useLang } from '../lib/lang';
import { notifyError } from '../lib/notify';
import { cssVariablesResolver, theme } from './theme';

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: false } },
  // Every failed action shows the server's Arabic message.
  // A mutation that handles its own error (e.g. the duplicate question) sets meta.silent.
  mutationCache: new MutationCache({
    onError: (e, _v, _c, m) => !m.meta?.silent && notifyError(e),
  }),
});

/** Keeps Mantine's direction in step with the UI language (`<html dir>` is set by lib/lang.ts). */
function DirectionSync() {
  const lang = useLang();
  const { setDirection } = useDirection();
  useEffect(() => setDirection(dirOf(lang)), [lang, setDirection]);
  return null;
}

/**
 * Switching language remounts the tree below, so every component re-reads its strings; the
 * router and the auth store live outside it and keep their state (URL, session).
 */
function LangBoundary({ children }: { children: ReactNode }) {
  const lang = useLang();
  return <Fragment key={lang}>{children}</Fragment>;
}

/** Messages show in the top corner away from the side menu, and swap sides with the language. */
function Toasts() {
  return (
    <Notifications
      className="ds-toasts"
      position={dirOf(useLang()) === 'rtl' ? 'top-left' : 'top-right'}
      containerWidth={380}
      limit={3}
      autoClose={3000}
    />
  );
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <DirectionProvider initialDirection={dirOf(useLang())} detectDirection={false}>
      <DirectionSync />
      <MantineProvider
        theme={theme}
        cssVariablesResolver={cssVariablesResolver}
        defaultColorScheme="auto"
      >
        <Toasts />
        <QueryClientProvider client={queryClient}>
          <LangBoundary>{children}</LangBoundary>
        </QueryClientProvider>
      </MantineProvider>
    </DirectionProvider>
  );
}
