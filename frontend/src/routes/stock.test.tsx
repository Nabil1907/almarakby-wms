import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RollDrawer } from '../components/roll-drawer';
import { RollScanProvider, ScanBox, useRollScan } from '../components/roll-scan';
import { setAccessToken } from '../lib/api';
import { authStore } from '../lib/auth-store';
import { applyLang } from '../lib/lang';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY, type MyPermission } from '../lib/permissions';
import { OpeningBalanceRoute } from './opening-balance';
import { StockRoute } from './stock';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const perm = (...keys: string[]): MyPermission[] =>
  keys.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false }));

function wrap(ui: ReactNode, perms: MyPermission[], at = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(PERMISSIONS_QUERY_KEY, perms);
  qc.setQueryData(SCOPES_QUERY_KEY, { factories: [], warehouses: [] });
  return (
    <QueryClientProvider client={qc}>
      <MantineProvider>
        <MemoryRouter initialEntries={[at]}>{ui}</MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>
  );
}

const unit = { id: 'u', code: 'M', nameAr: 'متر', nameEn: 'Meter' };
const itemRef = {
  id: 'i1',
  code: 'TW-01',
  nameAr: 'صوف تركي',
  nameEn: 'Turkish Wool',
  variantNameAr: 'كحلي',
  variantNameEn: 'Navy',
  colorHex: '#1F2A44',
  baseId: 'b1',
  baseCode: 'TW',
  origin: 'تركيا',
  category: { id: 'c', code: 'FABRIC', nameAr: 'أقمشة', nameEn: 'Fabrics', trackingMode: 'ROLL' },
  unit,
};
const roll = {
  id: 'r1',
  code: 'T-000001',
  item: itemRef,
  itemId: 'i1',
  warehouse: { id: 'w1', nameAr: 'مخزن الأقمشة', nameEn: 'Fabric Store' },
  warehouseId: 'w1',
  factoryId: 'f1',
  location: null,
  lot: 'B-204',
  supplierLength: '52',
  originalLength: '52',
  remainingLength: '52',
  isPartial: false,
  status: 'AVAILABLE',
  isRemnant: false,
  remnantAt: null,
  ownerCustomer: null,
  createdAt: '2026-12-01T09:00:00Z',
  lastMovementAt: null,
  receiptDocument: null,
  history: [
    {
      id: 'm1',
      occurredAt: '2026-12-01T09:00:00Z',
      type: 'OPENING_BALANCE',
      qty: '52',
      warehouse: { id: 'w1', nameAr: 'مخزن', nameEn: 'Store' },
      document: { id: 'd1', type: 'OPENING_BALANCE', status: 'POSTED', docNo: 'F1-O-26/1' },
      user: { fullNameAr: 'جمال', fullNameEn: 'Gamal' },
      reversesMovementId: null,
    },
  ],
};

beforeEach(() => applyLang('ar'));
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
  applyLang('ar');
  authStore.clear();
});

describe('scan box', () => {
  const stub = () =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const p = url.replace('http://localhost:3000', '');
        if (p.startsWith('/rolls/by-code/T-000001'))
          return json(200, { id: 'r1', code: 'T-000001' });
        if (p.startsWith('/rolls/by-code/')) return json(404, { code: 'NOT_FOUND', message: 'x' });
        if (p.startsWith('/rolls/r1')) return json(200, roll);
        return json(200, {});
      }),
    );

  it('opens the roll drawer for a scanned code (type + Enter)', async () => {
    stub();
    render(
      wrap(
        <RollScanProvider>
          <ScanBox />
        </RollScanProvider>,
        perm('rolls.view'),
      ),
    );
    const box = screen.getByLabelText('مسح باركود');
    fireEvent.change(box, { target: { value: 'T-000001' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText('B-204')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('closes the drawer when another page opens', async () => {
    stub();
    const Go = () => {
      const navigate = useNavigate();
      return <button onClick={() => navigate('/moves')}>moves</button>;
    };
    render(
      wrap(
        <RollScanProvider>
          <ScanBox />
          <Go />
        </RollScanProvider>,
        perm('rolls.view'),
      ),
    );
    const box = screen.getByLabelText('مسح باركود');
    fireEvent.change(box, { target: { value: 'T-000001' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await screen.findByText('B-204');
    fireEvent.click(screen.getByText('moves'));
    await waitFor(() => expect(screen.queryByText('B-204')).toBeNull());
  });

  it('the / key focuses the box, but not while typing in another field', () => {
    stub();
    render(
      wrap(
        <RollScanProvider>
          <ScanBox />
          <input aria-label="other" />
        </RollScanProvider>,
        perm('rolls.view'),
      ),
    );
    const box = screen.getByLabelText('مسح باركود');
    fireEvent.keyDown(document.body, { key: '/' });
    expect(box).toHaveFocus();
    const other = screen.getByLabelText('other');
    other.focus();
    fireEvent.keyDown(other, { key: '/' });
    expect(other).toHaveFocus();
  });

  it('shows nothing without rolls.view', () => {
    stub();
    render(
      wrap(
        <RollScanProvider>
          <ScanBox />
        </RollScanProvider>,
        perm('stock.view'),
      ),
    );
    expect(screen.queryByLabelText('مسح باركود')).toBeNull();
  });

  it('a form can use the scan without opening the drawer', async () => {
    stub();
    const found = vi.fn();
    function Form() {
      const { scan } = useRollScan();
      return <button onClick={() => void scan('T-000001', found)}>go</button>;
    }
    render(
      wrap(
        <RollScanProvider>
          <Form />
        </RollScanProvider>,
        perm('rolls.view'),
      ),
    );
    fireEvent.click(screen.getByText('go'));
    await waitFor(() => expect(found).toHaveBeenCalledWith({ id: 'r1', code: 'T-000001' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('roll drawer buttons follow permissions', () => {
  const stub = () =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(200, roll)),
    );
  it('manager sees remnant and label buttons', async () => {
    stub();
    render(
      wrap(
        <RollDrawer id="r1" onClose={() => undefined} />,
        perm('rolls.mark_remnant', 'labels.print'),
      ),
    );
    expect(await screen.findByText('حوّله فضلة')).toBeInTheDocument();
    expect(screen.getByText('اطبع الليبل')).toBeInTheDocument();
  });
  it('a viewer sees neither', async () => {
    stub();
    render(wrap(<RollDrawer id="r1" onClose={() => undefined} />, perm('rolls.view')));
    await screen.findByText('B-204');
    expect(screen.queryByText('حوّله فضلة')).toBeNull();
    expect(screen.queryByText('اطبع الليبل')).toBeNull();
  });
  it('is English in English mode', async () => {
    applyLang('en');
    stub();
    render(
      wrap(
        <RollDrawer id="r1" onClose={() => undefined} />,
        perm('rolls.mark_remnant', 'labels.print'),
      ),
    );
    expect(await screen.findByText('Mark as remnant')).toBeInTheDocument();
    expect(screen.getByText('Print label')).toBeInTheDocument();
    expect(screen.getByText(/Turkish Wool Navy/)).toBeInTheDocument();
  });
});

describe('stock page', () => {
  const row = (value?: string) => ({
    kind: 'item',
    itemId: 'i1',
    ...itemRef,
    balance: '883.5',
    rollCount: 19,
    minQty: '300',
    belowMin: false,
    ...(value ? { value } : {}),
  });
  const stub = (withValue: boolean) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const p = url.replace('http://localhost:3000', '');
        if (p.startsWith('/auth/refresh'))
          return json(200, { accessToken: 't', expiresIn: 900, user: {} });
        if (p === '/me')
          return json(200, {
            id: 'u1',
            username: 'x',
            fullNameAr: 'س',
            fullNameEn: 'X',
            mustChangePassword: false,
          });
        if (p.startsWith('/stock')) {
          return json(200, {
            items: [row(withValue ? '250308' : undefined)],
            total: 1,
            page: 1,
            pageSize: 50,
            factoryValues: [
              {
                factoryId: 'f1',
                code: 'F1',
                nameAr: 'المصنع الأول',
                nameEn: 'Factory 1',
                ...(withValue ? { value: '250308' } : {}),
              },
            ],
          });
        }
        if (p.startsWith('/structure/tree')) return json(200, { factories: [] });
        if (p.startsWith('/categories')) return json(200, []);
        return json(200, {});
      }),
    );

  it('hides the value column and KPI when the API sends no value', async () => {
    stub(false);
    await authStore.restore();
    render(wrap(<StockRoute />, perm('stock.view')));
    expect(await screen.findByText('TW-01')).toBeInTheDocument();
    expect(screen.queryByText('القيمة')).toBeNull();
    expect(screen.queryByText(/250,308/)).toBeNull();
  });
  it('shows them when the API sends a value', async () => {
    stub(true);
    await authStore.restore();
    render(wrap(<StockRoute />, perm('stock.view', 'prices.view')));
    expect(await screen.findByText('TW-01')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/250,308/).length).toBeGreaterThan(0));
    expect(screen.getAllByText('القيمة').length).toBeGreaterThan(0);
  });
});

describe('opening balance upload errors', () => {
  const errors = [
    {
      sheet: 'Rolls',
      row: 5,
      column: 'length',
      columnAr: 'الطول',
      columnEn: 'Length',
      messageAr: 'الطول لازم يكون أكبر من صفر',
      messageEn: 'Length must be greater than zero',
    },
  ];
  const stub = (kind = 'FABRIC', liveFrom: string | null = null) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const p = url.replace('http://localhost:3000', '');
        if (p.startsWith('/me/permissions'))
          return json(200, perm('stock.opening_balance', 'stock.opening_balance.post'));
        if (p.startsWith('/opening-balance/upload'))
          return json(200, { accepted: false, totalRows: 3, errors });
        if (p.startsWith('/opening-balance')) return json(200, []);
        if (p.startsWith('/structure/tree'))
          return json(200, {
            factories: [
              {
                id: 'f1',
                code: 'F1',
                nameAr: 'المصنع الأول',
                nameEn: 'Factory 1',
                warehouses: [
                  {
                    id: 'w1',
                    code: 'F1-FAB',
                    nameAr: 'مخزن الأقمشة',
                    nameEn: 'Fabric Store',
                    kind,
                    liveFrom,
                    factoryId: 'f1',
                    locations: [],
                  },
                ],
              },
            ],
          });
        void init;
        return json(200, {});
      }),
    );
  const upload = async (container: HTMLElement) => {
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(['x'], 'ob.xlsx')] } });
    });
  };

  it('lists row, column and message in Arabic', async () => {
    stub();
    const { container } = render(
      wrap(<OpeningBalanceRoute />, perm('stock.opening_balance'), '/?warehouseId=w1'),
    );
    await upload(container);
    expect(await screen.findByText('الطول لازم يكون أكبر من صفر')).toBeInTheDocument();
    expect(screen.getByText('الطول')).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();
  });
  it('and in English', async () => {
    applyLang('en');
    stub();
    const { container } = render(
      wrap(<OpeningBalanceRoute />, perm('stock.opening_balance'), '/?warehouseId=w1'),
    );
    await upload(container);
    expect(await screen.findByText('Length must be greater than zero')).toBeInTheDocument();
    expect(screen.getByText('Length')).toBeInTheDocument();
  });
  it('sets the start date of a customers’ fabric store too, which takes no opening balance', async () => {
    stub('CUSTOMER_MATERIAL', new Date('2026-12-01T00:00:00').toISOString());
    await authStore.restore();
    const { container } = render(
      wrap(
        <OpeningBalanceRoute />,
        perm('stock.opening_balance', 'stock.opening_balance.post'),
        '/?warehouseId=w1',
      ),
    );
    const date = await screen.findByLabelText(/تاريخ بدء التشغيل/);
    await waitFor(() => expect(date).toHaveValue('2026-12-01'));
    expect(screen.getByRole('option', { name: 'خامات العملاء' })).toBeInTheDocument();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    fireEvent.change(date, { target: { value: '2026-12-20' } });
    fireEvent.click(screen.getByRole('button', { name: 'احفظ التاريخ' }));
    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.map(([u]) => String(u))).toContainEqual(
        expect.stringContaining('/warehouses/w1/live-from'),
      ),
    );
    authStore.clear();
  });
  it('post button needs stock.opening_balance.post', async () => {
    stub();
    render(wrap(<OpeningBalanceRoute />, perm('stock.opening_balance'), '/?warehouseId=w1'));
    await screen.findByText('الرصيد الافتتاحي');
    expect(screen.queryByText('اعتماد وترحيل')).toBeNull();
  });
});
