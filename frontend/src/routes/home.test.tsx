import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RequireAuth } from '../app/guards';
import { S } from '../i18n';
import { HomeRoute } from './home';
import { HOME } from './home-content';

const auth = vi.hoisted(() => ({ status: 'anonymous', hint: false }));
vi.mock('../lib/auth-store', async (load) => ({
  ...(await load<object>()),
  useAuth: () => ({ status: auth.status, user: null }),
  mayHaveSession: () => auth.hint,
}));

beforeEach(() => Object.assign(auth, { status: 'anonymous', hint: false }));
afterEach(() => vi.unstubAllGlobals());

function open(path: string) {
  const router = createMemoryRouter(
    [
      { path: '/login', element: <p>login page</p> },
      { path: '/home', element: <HomeRoute /> },
      {
        element: <RequireAuth />,
        children: [
          { path: '/', element: <p>dashboard</p> },
          { path: '/stock', element: <p>stock page</p> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  return render(
    <MantineProvider>
      <RouterProvider router={router} />
    </MantineProvider>,
  );
}

it('shows a visitor the home page, with the founder, the shop and a way in for staff', () => {
  const fetched = vi.fn();
  vi.stubGlobal('fetch', fetched);
  open('/');
  expect(screen.getByRole('heading', { level: 1, name: S.publicHome.hero.title })).toBeTruthy();
  expect(screen.getByRole('heading', { name: HOME.founder.name.ar })).toBeTruthy();
  expect(screen.getByRole('link', { name: S.publicHome.hero.shop }).getAttribute('href')).toBe(
    HOME.shop.facebook,
  );
  expect(screen.getByRole('link', { name: S.publicHome.staffLogin }).getAttribute('href')).toBe(
    '/login',
  );
  for (const n of HOME.phones)
    expect(screen.getByRole('link', { name: new RegExp(n) })).toBeTruthy();
  for (const a of HOME.addresses)
    expect(
      screen
        .getByRole('link', { name: `${S.publicHome.contact.map}: ${a.label.ar}` })
        .getAttribute('href'),
    ).toBe(a.map);
  for (const a of screen.getAllByRole('link', { name: /واتساب/ }))
    expect(a.getAttribute('href')).toBe(`https://wa.me/${HOME.whatsapp}`);
  expect(document.title).toBe(S.publicHome.pageTitle);
  expect(fetched).not.toHaveBeenCalled();
});

it('still asks a visitor to log in on every other page', () => {
  open('/stock');
  expect(screen.getByText('login page')).toBeTruthy();
});

it('opens the system at / for signed-in staff, and the public page at /home', () => {
  auth.status = 'authenticated';
  const { unmount } = open('/');
  expect(screen.getByText('dashboard')).toBeTruthy();
  unmount();
  open('/home');
  expect(screen.getByRole('link', { name: S.publicHome.openSystem }).getAttribute('href')).toBe(
    '/',
  );
});

it('does not make visitors wait for the session check, nor flash the page at staff', () => {
  auth.status = 'loading';
  const { unmount } = open('/');
  expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
  unmount();
  auth.hint = true;
  open('/');
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
});

it('shows every suit photo, or only those of the suit that is picked', () => {
  open('/home');
  const photos = () =>
    within(screen.getByRole('list', { name: S.publicHome.suits.title })).getAllByRole('img');
  expect(photos()).toHaveLength(HOME.suits.flatMap((s) => s.photos).length);
  const [, navy] = HOME.suits;
  fireEvent.click(screen.getByRole('button', { name: navy!.name.ar }));
  expect(photos()).toHaveLength(navy!.photos.length);
});
