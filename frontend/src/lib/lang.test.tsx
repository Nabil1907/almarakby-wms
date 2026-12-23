import { MantineProvider, useDirection } from '@mantine/core';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LangSwitch } from '../components/lang-switch';
import { Providers } from '../app/providers';
import { ar } from '../i18n/ar';
import { en } from '../i18n/en';
import { S } from '../i18n';
import { ApiError, setAccessToken } from './api';
import { authStore } from './auth-store';
import { applyLang, getLang, joinList } from './lang';
import { pickName, useName } from './name';
import { notifyError, notifyOk } from './notify';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(() => applyLang('ar'));
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
  authStore.clear();
  applyLang('ar');
});

describe('pickName', () => {
  const warehouse = { nameAr: 'مخزن الأقمشة', nameEn: 'Fabric Store' };
  const customer = { nameAr: 'أ. كريم يوسف', nameEn: null };
  const user = { fullNameAr: 'جمال', fullNameEn: 'Gamal' };
  const variant = { variantNameAr: 'كحلي', variantNameEn: 'Navy' };

  it('gives the name in the UI language for every record shape', () => {
    expect(pickName(warehouse, 'ar')).toBe('مخزن الأقمشة');
    expect(pickName(warehouse, 'en')).toBe('Fabric Store');
    expect(pickName(user, 'en')).toBe('Gamal');
    expect(pickName(variant, 'en')).toBe('Navy');
  });

  it('a customer with no English name shows the Arabic name in English mode', () => {
    expect(pickName(customer, 'en')).toBe('أ. كريم يوسف');
    expect(pickName({ nameAr: '', nameEn: 'Only English' }, 'ar')).toBe('Only English');
    expect(pickName(null, 'en')).toBe('');
  });

  it('useName follows the language switch', () => {
    function Probe() {
      const name = useName();
      return (
        <span data-testid="n">
          {name(customer)}|{name(warehouse)}
        </span>
      );
    }
    render(<Probe />);
    expect(screen.getByTestId('n').textContent).toBe('أ. كريم يوسف|مخزن الأقمشة');
    act(() => applyLang('en'));
    expect(screen.getByTestId('n').textContent).toBe('أ. كريم يوسف|Fabric Store');
  });
});

describe('direction and language', () => {
  it('lists use the comma of the language', () => {
    expect(joinList(['أ', 'ب'])).toBe('أ، ب');
    act(() => applyLang('en'));
    expect(joinList(['A', 'B'])).toBe('A, B');
  });

  it('switches <html dir> and lang, and Mantine direction, without a reload', () => {
    function Dir() {
      return <span data-testid="d">{useDirection().dir}</span>;
    }
    render(
      <Providers>
        <Dir />
      </Providers>,
    );
    expect(document.documentElement.getAttribute('dir')).toBe('rtl');
    expect(document.documentElement.getAttribute('lang')).toBe('ar');
    expect(screen.getByTestId('d').textContent).toBe('rtl');
    act(() => applyLang('en'));
    expect(document.documentElement.getAttribute('dir')).toBe('ltr');
    expect(document.documentElement.getAttribute('lang')).toBe('en');
    expect(screen.getByTestId('d').textContent).toBe('ltr');
    expect(S.nav.home).toBe('Home');
  });

  it('messages show in the top corner away from the side menu, in both languages', async () => {
    render(
      <Providers>
        <span />
      </Providers>,
    );
    const shownAt = async (text: string) => {
      act(() => notifyOk(text));
      return (await screen.findByText(text))
        .closest('[data-position]')
        ?.getAttribute('data-position');
    };
    expect(await shownAt('اتحفظ')).toBe('top-left');
    act(() => applyLang('en'));
    expect(await shownAt('Saved')).toBe('top-right');
  });

  it('the switch applies at once and saves the choice with PATCH /me when signed in', async () => {
    const calls: { url: string; method?: string; body?: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method, body: init?.body as string | undefined });
        if (url.endsWith('/me') && !init?.method)
          return json(200, {
            id: 'u1',
            username: 'gamal',
            fullNameAr: 'جمال',
            fullNameEn: 'Gamal',
            mustChangePassword: false,
            preferredLanguage: 'ar',
          });
        return json(200, {});
      }),
    );
    setAccessToken('t');
    await authStore.loadUser();
    render(
      <MantineProvider>
        <LangSwitch />
      </MantineProvider>,
    );
    fireEvent.click(screen.getByText('English'));
    expect(getLang()).toBe('en');
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/me'))).toBe(true),
    );
    expect(JSON.parse(calls.find((c) => c.method === 'PATCH')!.body!)).toEqual({
      preferredLanguage: 'en',
    });
  });

  it('the user’s saved language wins when the profile loads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json(200, {
          id: 'u1',
          username: 'x',
          fullNameAr: 'س',
          fullNameEn: 'X',
          mustChangePassword: false,
          preferredLanguage: 'en',
        }),
      ),
    );
    setAccessToken('t');
    await authStore.loadUser();
    expect(getLang()).toBe('en');
  });
});

describe('error messages', () => {
  it('ApiError picks messageAr or messageEn, with fallbacks', () => {
    const e = new ApiError(409, 'X', 'ar msg', undefined, 'ar msg', 'en msg');
    expect(e.localized('ar')).toBe('ar msg');
    expect(e.localized('en')).toBe('en msg');
    expect(new ApiError(500, 'X', 'only ar', undefined, 'only ar').localized('en')).toBe('only ar');
    expect(new ApiError(500, 'X', 'plain').localized('en')).toBe('plain');
  });

  it('the toast shows the message of the UI language', async () => {
    const { notifications } = await import('@mantine/notifications');
    const show = vi.spyOn(notifications, 'show');
    applyLang('en');
    notifyError(new ApiError(409, 'X', 'ar', undefined, 'عربي', 'English message'));
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'English message' }));
    applyLang('ar');
    notifyError(new ApiError(409, 'X', 'ar', undefined, 'عربي', 'English message'));
    expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'عربي' }));
  });
});

describe('dictionaries', () => {
  const walk = (a: unknown, b: unknown, path: string, out: string[]) => {
    if (typeof a === 'string' || typeof a === 'function') {
      if (typeof b !== typeof a) out.push(`${path}: type`);
      return;
    }
    if (Array.isArray(a)) {
      if (!Array.isArray(b) || b.length !== a.length) out.push(`${path}: array`);
      else a.forEach((x, i) => walk(x, b[i], `${path}[${i}]`, out));
      return;
    }
    for (const k of Object.keys(a as object))
      walk(
        (a as Record<string, unknown>)[k],
        (b as Record<string, unknown> | undefined)?.[k],
        `${path}.${k}`,
        out,
      );
  };

  it('English has every key of Arabic', () => {
    const missing: string[] = [];
    walk(ar, en, 'en', missing);
    expect(missing).toEqual([]);
  });

  it('English has no Arabic left (except the language button itself and the copy suffix)', () => {
    const found: string[] = [];
    const scan = (v: unknown, path: string) => {
      if (typeof v === 'string' && /[؀-ۿ]/.test(v) && path !== 'lang.ar') found.push(path);
      else if (typeof v === 'function') {
        const out = (v as (...a: string[]) => string)('x', 'y');
        if (typeof out === 'string' && /[؀-ۿ]/.test(out)) found.push(path);
      } else if (v && typeof v === 'object')
        for (const [k, x] of Object.entries(v)) scan(x, path ? `${path}.${k}` : k);
    };
    scan(en, '');
    expect(found).toEqual([]);
  });
});
