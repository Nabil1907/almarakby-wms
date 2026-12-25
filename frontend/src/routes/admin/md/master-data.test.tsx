import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ItemPicker } from '../../../components/pickers';
import { setAccessToken } from '../../../lib/api';
import { authStore } from '../../../lib/auth-store';
import { AdminItemsRoute } from './items';
import { AdminPartiesRoute, PartyDrawer } from './parties';
import { StructureRoute } from './structure';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const wrap = (ui: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MantineProvider>
      <MemoryRouter>{ui}</MemoryRouter>
    </MantineProvider>
  </QueryClientProvider>
);
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
  authStore.clear();
});

describe('ItemPicker', () => {
  it('searches the server and hands back the picked item', async () => {
    const item = {
      id: 'i1',
      code: 'LT-01',
      variantNameAr: 'بيج',
      colorHex: '#c8b89a',
      base: { nameAr: 'قماش كتان تركي', category: { code: 'FABRIC' } },
    };
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        return json(200, { items: [item], total: 1, page: 1, pageSize: 20 });
      }),
    );
    const onPick = vi.fn();
    render(wrap(<ItemPicker onPick={onPick} />));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'كتان تركى' } });
    await waitFor(() =>
      expect(calls.some((c) => decodeURIComponent(c).includes('q=كتان+تركى'))).toBe(true),
    );
    const option = await screen.findByText('LT-01');
    fireEvent.click(option);
    expect(onPick).toHaveBeenCalledWith(item);
  });
});

describe('parties drawer', () => {
  it('shows the possible duplicates and saves anyway only after the user confirms', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const path = url.replace('http://localhost:3000', '');
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body));
          bodies.push(body);
          return body.force
            ? json(201, { id: 'new' })
            : json(409, {
                code: 'POSSIBLE_DUPLICATE',
                message: 'x',
                details: {
                  duplicates: [{ id: 'c1', nameAr: 'محل الفجر', phone: null, isActive: true }],
                },
              });
        }
        if (path.startsWith('/me/permissions'))
          return json(200, [
            { key: 'parties.manage', scopes: [{ type: 'ALL' }], viaDelegation: false },
          ]);
        if (path.startsWith('/meta/scopes')) return json(200, { factories: [], warehouses: [] });
        if (path.startsWith('/currencies')) return json(200, []);
        return json(200, { items: [], total: 0, page: 1, pageSize: 50 });
      }),
    );
    render(wrap(<PartyDrawer kind="customers" party={null} canEdit onClose={() => undefined} />));
    fireEvent.change(await screen.findByLabelText('الاسم بالعربي'), {
      target: { value: 'محل الفجر' },
    });
    fireEvent.click(screen.getByText('احفظ'));
    expect(await screen.findByText('ده نفس الطرف؟')).toBeTruthy();
    expect(screen.getByText('محل الفجر', { selector: 'li' })).toBeTruthy();
    fireEvent.click(screen.getByText('لأ، ده مختلف. احفظه'));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toMatchObject({ force: true });
  });
});

describe('الكل in the active filter', () => {
  it.each([
    ['customers', <AdminPartiesRoute key="p" />, '/customers'],
    ['items', <AdminItemsRoute key="i" />, '/item-bases'],
  ])('the %s page asks for inactive records too', async (_name, page, path) => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.endsWith('/me')) return json(200, { id: 'u1' });
        if (url.includes('/me/permissions') || url.includes('/categories')) return json(200, []);
        if (url.includes('/meta/scopes')) return json(200, { factories: [], warehouses: [] });
        return json(200, { items: [], total: 0, page: 1, pageSize: 50 });
      }),
    );
    await authStore.loadUser(); // the lists wait for a signed-in user
    render(wrap(page));
    await waitFor(() => expect(calls.some((c) => c.includes(`${path}?`))).toBe(true));
    expect(calls.find((c) => c.includes(`${path}?`))).toContain('active=all');
  });
});

describe('a new factory', () => {
  it('shows up in the scope pickers straight away', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.endsWith('/me')) return json(200, { id: 'u1', isSuperAdmin: true });
        if (url.includes('/me/permissions'))
          return json(200, [
            { key: 'warehouses.manage', scopes: [{ type: 'ALL' }], viaDelegation: false },
          ]);
        if (url.includes('/meta/scopes')) return json(200, { factories: [], warehouses: [] });
        if (url.includes('/structure/tree')) return json(200, { factories: [] });
        return json(201, { id: 'f1' });
      }),
    );
    await authStore.loadUser();
    render(wrap(<StructureRoute />));
    fireEvent.click(await screen.findByText('+ مصنع'));
    fireEvent.change(await screen.findByLabelText(/^الكود/), { target: { value: 'F1' } });
    fireEvent.change(screen.getByLabelText('الاسم بالعربي'), { target: { value: 'الوراق' } });
    fireEvent.change(screen.getByLabelText('الاسم بالإنجليزي'), { target: { value: 'Warraq' } });
    const scopes = () => calls.filter((c) => c.includes('/meta/scopes')).length;
    const before = scopes();
    fireEvent.click(screen.getByText('احفظ'));
    await waitFor(() => expect(scopes()).toBe(before + 1));
  });
});

describe('a new fabric item', () => {
  const setup = async () => {
    const sent: Record<string, unknown>[] = [];
    const category = { id: 'cat', code: 'FABRIC', nameAr: 'قماش', trackingMode: 'ROLL' };
    const unit = { id: 'm', code: 'M', nameAr: 'متر', nameEn: 'Metre', isActive: true };
    const base = {
      id: 'b1',
      code: 'D2074',
      nameAr: 'قماش دسان 2074',
      nameEn: 'Fabric 2074',
      categoryId: 'cat',
      category,
      stockUnitId: 'm',
      purchaseUnitId: 'm',
      stockUnit: unit,
      purchaseUnit: unit,
      purchaseFactor: '1',
      isActive: true,
      items: [
        {
          id: 'i1',
          code: 'C00201202',
          variantNameAr: 'كحلي',
          variantNameEn: 'Navy',
          designId: 'd2',
          isActive: true,
        },
      ],
      nextVariantCode: 'D2074-01',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const u = new URL(url, 'http://localhost:3000');
        if (init?.method === 'POST') {
          sent.push(JSON.parse(String(init.body)));
          return json(201, { id: 'new' });
        }
        if (u.pathname.endsWith('/me')) return json(200, { id: 'u1' });
        if (u.pathname.endsWith('/me/permissions'))
          return json(200, [
            { key: 'items.manage', scopes: [{ type: 'ALL' }], viaDelegation: false },
          ]);
        if (u.pathname.endsWith('/meta/scopes'))
          return json(200, { factories: [], warehouses: [] });
        if (u.pathname.endsWith('/categories')) return json(200, [category]);
        if (u.pathname.endsWith('/units')) return json(200, [unit]);
        if (u.pathname.endsWith('/colors'))
          return json(200, [
            { id: 'k12', code: '012', nameAr: 'كحلي', nameEn: 'Navy', hex: null, isActive: true },
          ]);
        if (u.pathname.endsWith('/designs'))
          return json(200, { items: [{ id: 'd2', serialNo: 2, supplierDesignNo: '2074' }] });
        if (u.pathname.endsWith('/suggest-code')) {
          const letter = { TURKISH: 'T', CHINESE: 'C' }[u.searchParams.get('fabricOrigin') ?? ''];
          const ready = letter && u.searchParams.get('designId') && u.searchParams.get('colorId');
          return json(200, {
            kind: 'FABRIC',
            code: ready ? `002012${letter}` : null,
            next: 'D2074-01',
            missing: ready ? [] : ['owner'],
            taken: false,
          });
        }
        if (u.pathname.endsWith('/item-bases/b1')) return json(200, base);
        return json(200, { items: [base], total: 1, page: 1, pageSize: 50 });
      }),
    );
    await authStore.loadUser();
    render(wrap(<AdminItemsRoute />));
    fireEvent.click((await screen.findAllByText('D2074'))[0]);
    fireEvent.click(await screen.findByText('+ لون أو مقاس'));
    await screen.findByText('012 · كحلي');
    fireEvent.change(screen.getByLabelText(/^اللون/), { target: { value: 'k12' } });
    const owner = (v: string) =>
      fireEvent.change(screen.getByLabelText('القماش بتاع مين؟'), { target: { value: v } });
    const save = () => {
      const all = screen.getAllByText('احفظ');
      fireEvent.click(all.find((b) => b.closest('.ds-panel'))!);
    };
    return { sent, owner, save };
  };

  it('fills the code from the choices, follows the origin, and saves it', async () => {
    const { sent, owner, save } = await setup();
    owner('TURKISH');
    await screen.findByDisplayValue('002012T');
    owner('CHINESE');
    await screen.findByDisplayValue('002012C');
    save();
    await waitFor(() => expect(sent).toHaveLength(1));
    // The base has a navy already, so the name says which one this is.
    expect(sent[0]).toMatchObject({
      code: '002012C',
      colorId: 'k12',
      designId: 'd2',
      fabricOrigin: 'CHINESE',
      variantNameAr: 'كحلي (صيني)',
      colorHex: null,
    });
  });

  it('keeps a code typed by hand when the choices change', async () => {
    const { sent, owner, save } = await setup();
    owner('TURKISH');
    fireEvent.change(await screen.findByDisplayValue('002012T'), { target: { value: 'my-1' } });
    owner('CHINESE');
    await screen.findByText('رجّع الكود المقترح 002012C');
    save();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ code: 'MY-1' });
  });
});
