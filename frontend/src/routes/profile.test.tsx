import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { authStore } from '../lib/auth-store';
import { applyLang } from '../lib/lang';
import { ProfileRoute } from './profile';

const me = {
  id: 'u1',
  username: 'keeper1',
  fullNameAr: 'سيد أحمد',
  fullNameEn: 'Sayed Ahmed',
  phone: null,
  mustChangePassword: false,
};

beforeEach(() => applyLang('ar'));
afterEach(() => {
  authStore.clear();
  vi.unstubAllGlobals();
});

it('shows the first letter until there is a picture, and lets me add, change and remove it', async () => {
  let photoId: string | null = null;
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      const method = init?.method ?? 'GET';
      if (method !== 'GET') calls.push(`${method} ${path}`);
      if (path === '/me/photo') photoId = method === 'POST' ? 'p1' : null;
      if (path.startsWith('/user-photos/')) return new Response('x');
      return new Response(JSON.stringify(path === '/me' ? { ...me, photoId } : { photoId }));
    }),
  );
  URL.createObjectURL = vi.fn(() => 'blob:me');
  URL.revokeObjectURL = vi.fn();
  await authStore.loadUser();
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <MemoryRouter>
          <ProfileRoute />
        </MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>,
  );
  expect(container.querySelector('.ds-ava')).toHaveTextContent('س');
  expect(screen.queryByRole('button', { name: 'امسح الصورة' })).toBeNull();
  fireEvent.change(screen.getByLabelText('أضف صورة'), {
    target: { files: [new File(['x'], 'me.jpg', { type: 'image/jpeg' })] },
  });
  await waitFor(() => expect(container.querySelector('.ds-ava img')).not.toBeNull());
  expect(screen.getByLabelText('غيّر الصورة')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'امسح الصورة' }));
  await waitFor(() => expect(container.querySelector('.ds-ava')).toHaveTextContent('س'));
  expect(calls).toEqual(['POST /me/photo', 'DELETE /me/photo']);
});
