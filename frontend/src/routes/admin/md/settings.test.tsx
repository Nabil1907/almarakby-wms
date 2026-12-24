import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SettingsRoute } from './settings';

vi.mock('../../../lib/auth-store', async (load) => ({
  ...(await load<object>()),
  useAuth: () => ({ status: 'authenticated' }),
}));
afterEach(() => vi.unstubAllGlobals());

it('sends only the settings that were changed here', async () => {
  const sent: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') sent.push(JSON.parse(String(init.body)));
      const body = url.includes('/settings')
        ? {
            'numbering.resetYearly': true,
            'notifications.dailySummaryTime': '20:00',
            'approvals.escalateAfterHours': 24,
            'company.nameAr': '',
            'company.taxId': '',
            'company.commercialRegister': '',
            // The server refuses these two when they are sent back.
            'company.logoDark': 'default',
            'company.logoLight': 'default',
            'customerAccounts.enabled': false,
          }
        : url.includes('/tree')
          ? { factories: [] }
          : [];
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <SettingsRoute />
      </MantineProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('checkbox', { name: /حسابات العملاء/ }));
  fireEvent.click(screen.getByRole('button', { name: 'احفظ' }));
  await waitFor(() => expect(sent).toEqual([{ 'customerAccounts.enabled': true }]));
});
