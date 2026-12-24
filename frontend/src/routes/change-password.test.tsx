import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { S } from '../i18n';
import { ApiError, api } from '../lib/api';
import { authStore, useAuth } from '../lib/auth-store';
import { ChangePasswordRoute } from './change-password';
import { LoginRoute } from './login';

vi.mock('../lib/api', async (load) => ({ ...(await load<object>()), api: vi.fn() }));
vi.mock('../lib/auth-store', () => ({
  useAuth: vi.fn(),
  authStore: { signIn: vi.fn(), signOut: vi.fn(), loadUser: vi.fn() },
}));

const T = S.changePassword;
const signedIn = (mustChangePassword: boolean) =>
  vi.mocked(useAuth).mockReturnValue({
    status: 'authenticated',
    user: { id: 'u1', username: 'tester', mustChangePassword },
  } as unknown as ReturnType<typeof useAuth>);

const show = () =>
  render(
    <MantineProvider>
      <MemoryRouter initialEntries={['/change-password']}>
        <Routes>
          <Route path="/change-password" element={<ChangePasswordRoute />} />
          <Route path="/login" element={<p>login page</p>} />
          <Route path="/" element={<p>home page</p>} />
        </Routes>
      </MemoryRouter>
    </MantineProvider>,
  );
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const save = () => screen.getByRole<HTMLButtonElement>('button', { name: T.submit });
const fill = (current: string, next: string, confirm = next) => {
  type(T.current, current);
  type(T.next, next);
  type(T.confirm, confirm);
};

describe('change password', () => {
  beforeEach(() => signedIn(true));
  afterEach(() => vi.clearAllMocks());

  it('uses the same card as the login page', () => {
    const { container, unmount } = show();
    const parts = ['.ds-login', '.ds-lshell', '.ds-lbrand', '.ds-langsw', 'form.ds-lform'];
    for (const p of parts) expect(container.querySelector(p), p).not.toBeNull();
    expect(container.querySelector('[class*="mantine-"]')).toBeNull();
    expect(save().className).toContain('ds-btn primary');
    unmount();

    vi.mocked(useAuth).mockReturnValue({ status: 'anonymous', user: null } as never);
    const login = render(
      <MemoryRouter>
        <LoginRoute />
      </MemoryRouter>,
    ).container;
    for (const p of parts) expect(login.querySelector(p), p).not.toBeNull();
  });

  it('tells the browser which password is which', () => {
    show();
    expect(field(T.current).autocomplete).toBe('current-password');
    expect(field(T.next).autocomplete).toBe('new-password');
    expect(field(T.confirm).autocomplete).toBe('new-password');
  });

  it('shows and hides each password on its own', () => {
    show();
    const eye = screen.getByRole('button', { name: T.show(T.next) });
    fireEvent.click(eye);
    expect(field(T.next).type).toBe('text');
    expect(eye.getAttribute('aria-pressed')).toBe('true');
    expect(field(T.current).type).toBe('password');
    fireEvent.click(eye);
    expect(field(T.next).type).toBe('password');
  });

  it('keeps the button off until the new password is long enough and typed twice', () => {
    show();
    expect(save().disabled).toBe(true);
    fill('old-one', 'short');
    expect(field(T.next).getAttribute('aria-invalid')).toBe('true');
    expect(save().disabled).toBe(true);
    fill('old-one', 'long-enough', 'long-enougH');
    expect(screen.getByText(T.mismatch)).toBeTruthy();
    expect(field(T.confirm).getAttribute('aria-invalid')).toBe('true');
    expect(save().disabled).toBe(true);
    type(T.confirm, 'long-enough');
    expect(screen.queryByText(T.mismatch)).toBeNull();
    expect(save().disabled).toBe(false);
  });

  it('saves, reloads the user and goes home', async () => {
    vi.mocked(api).mockResolvedValue(undefined);
    show();
    fill('old-one', 'long-enough');
    fireEvent.click(save());
    await screen.findByText('home page');
    expect(api).toHaveBeenCalledWith('/me/password', {
      method: 'POST',
      json: { currentPassword: 'old-one', newPassword: 'long-enough' },
    });
    expect(authStore.loadUser).toHaveBeenCalled();
  });

  it("shows the server's refusal in the form and stays", async () => {
    vi.mocked(api).mockRejectedValue(
      Object.assign(Object.create(ApiError.prototype), { localized: () => 'wrong password' }),
    );
    show();
    fill('bad', 'long-enough');
    fireEvent.click(save());
    expect((await screen.findByRole('alert')).textContent).toBe('wrong password');
    await waitFor(() => expect(save().disabled).toBe(false));
  });

  it('a forced change explains itself and offers only the way out', async () => {
    show();
    expect(screen.getByText(T.note)).toBeTruthy();
    expect(screen.queryByRole('link', { name: T.back })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: T.signOut }));
    await screen.findByText('login page');
    expect(authStore.signOut).toHaveBeenCalled();
  });

  it('a change by choice has a way back and no note', () => {
    signedIn(false);
    show();
    expect(screen.queryByText(T.note)).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: T.back }));
    expect(screen.getByText('home page')).toBeTruthy();
  });
});
