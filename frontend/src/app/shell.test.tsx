import { MantineProvider } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { S } from '../i18n';
import { PERMISSIONS_QUERY_KEY } from '../lib/permissions';
import { queryClient } from './providers';
import { Shell } from './shell';

vi.mock('../lib/auth-store', async (load) => ({
  ...(await load<object>()),
  useAuth: () => ({
    status: 'authenticated',
    user: { id: 'u1', username: 'keeper', fullNameAr: 'أمين', fullNameEn: 'Keeper' },
  }),
}));

afterEach(() => queryClient.clear());

it('everybody, even without a single permission, can reach the change password page', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => undefined)),
  );
  queryClient.setQueryData(PERMISSIONS_QUERY_KEY, []);
  render(
    <QueryClientProvider client={queryClient}>
      <MantineProvider>
        <MemoryRouter>
          <Shell nav={[]} />
        </MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>,
  );
  // Under the person's name, at the end of the top bar.
  fireEvent.click(screen.getByRole('button', { name: new RegExp(S.menu.account) }));
  const link = screen.getByRole('link', { name: S.changePassword.link });
  expect(link.getAttribute('href')).toBe('/change-password');
  expect(screen.getByRole('button', { name: S.ds.exit })).toBeTruthy();
});
