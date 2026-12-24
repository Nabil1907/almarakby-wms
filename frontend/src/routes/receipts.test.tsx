import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { S } from '../i18n';
import { setAccessToken } from '../lib/api';
import { authStore } from '../lib/auth-store';
import { applyLang } from '../lib/lang';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY, type MyPermission } from '../lib/permissions';
import { ReceiptFormRoute } from './receipt-form';
import { ReceiptsRoute } from './receipts';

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

const factory = { id: 'f1', code: 'F1', nameAr: 'المصنع الأول', nameEn: 'Factory 1' };
const warehouseFab = {
  id: 'w1',
  code: 'F1-FAB',
  nameAr: 'مخزن الأقمشة',
  nameEn: 'Fabric Store',
  kind: 'FABRIC',
  factoryId: 'f1',
  locations: [],
};
const warehouseAcc = {
  id: 'w2',
  code: 'F1-ACC',
  nameAr: 'مخزن الإكسسوار',
  nameEn: 'Accessory Store',
  kind: 'ACCESSORY',
  factoryId: 'f1',
  locations: [],
};

const warehouseCus = {
  ...warehouseFab,
  id: 'w3',
  code: 'F1-CUS',
  nameAr: 'خامات العملاء',
  kind: 'CUSTOMER_MATERIAL',
};

const buttonBase = {
  id: 'i-btn',
  code: 'BH-01',
  variantNameAr: 'بني',
  variantNameEn: 'Brown',
  colorHex: '#5C3A21',
  isActive: true,
  base: {
    id: 'b-btn',
    code: 'BH',
    nameAr: 'زرار جاكيت قرن',
    nameEn: 'Horn jacket button',
    origin: null,
    spec: null,
    categoryId: 'c-btn',
    stockUnitId: 'u-pc',
    purchaseUnitId: 'u-gr',
    purchaseFactor: '144',
    isActive: true,
    category: {
      id: 'c-btn',
      code: 'BUTTON',
      nameAr: 'زراير',
      nameEn: 'Buttons',
      trackingMode: 'QUANTITY',
      isActive: true,
    },
    stockUnit: { id: 'u-pc', code: 'PC', nameAr: 'قطعة', nameEn: 'Piece', isActive: true },
    purchaseUnit: { id: 'u-gr', code: 'GROSS', nameAr: 'جروس', nameEn: 'Gross', isActive: true },
  },
};

describe('receipt form: live unit conversion', () => {
  beforeEach(() => applyLang('ar'));
  afterEach(() => {
    vi.unstubAllGlobals();
    applyLang('ar');
    setAccessToken(null);
    authStore.clear();
  });

  const stub = () =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const p = url.replace('http://localhost:3000', '');
        if (p.startsWith('/auth/refresh'))
          return json(200, { accessToken: 't', expiresIn: 900, user: {} });
        if (p === '/me')
          return json(200, {
            id: 'u1',
            username: 'keeper1',
            fullNameAr: 'أمين',
            fullNameEn: 'Keeper',
            mustChangePassword: false,
          });
        if (p.startsWith('/me/permissions')) return json(200, perm('receipts.create'));
        if (p.startsWith('/structure/tree'))
          return json(200, {
            factories: [{ ...factory, warehouses: [warehouseFab, warehouseAcc, warehouseCus] }],
          });
        if (p.startsWith('/items')) {
          const items = [
            buttonBase,
            { ...buttonBase, id: 'i-c1', code: 'OF-C1', customerId: 'c1' },
            { ...buttonBase, id: 'i-c2', code: 'OF-C2', customerId: 'c2' },
          ];
          return json(200, { items, total: 3, page: 1, pageSize: 500 });
        }
        if (p.startsWith('/customer-fabric-orders'))
          return json(200, { items: [{ id: 'o1', displayNo: 'S9', model: 'M-1' }], total: 1 });
        if (p.startsWith('/customers'))
          return json(200, {
            items: [{ id: 'c1', nameAr: 'عميل بخامته', nameEn: 'Own Fabric' }],
            total: 1,
            page: 1,
            pageSize: 30,
          });
        if (p.startsWith('/customers') || p.startsWith('/suppliers'))
          return json(200, { items: [], total: 0, page: 1, pageSize: 30 });
        return json(200, {});
      }),
    );

  it('shows "20 جروس = 2,880 قطعة" once a button line is added and 20 gross typed', async () => {
    stub();
    await authStore.restore();
    render(wrap(<ReceiptFormRoute />, perm('receipts.create')));

    const warehouseSelect = await screen.findByText('مخزن الأقمشة · المصنع الأول');
    const select = warehouseSelect.closest('select') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'w2' } });

    fireEvent.click(await screen.findByText('+ ضيف'));

    const invoiceInput = (
      await screen.findAllByLabelText(/الفاتورة \(جروس\)/)
    )[0] as HTMLInputElement;
    fireEvent.change(invoiceInput, { target: { value: '20' } });

    expect(await screen.findByText('20 جروس = 2,880 قطعة')).toBeInTheDocument();

    // The server refuses a receipt without the paper book's number, so the form has to ask for it and send it.
    fireEvent.change(screen.getByLabelText(/رقم الدفتر/), { target: { value: '1207' } });
    fireEvent.change(screen.getAllByLabelText(/بعد القياس|الفعلي|القياس|جروس/).at(-1)!, {
      target: { value: '20' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => {
      const sent = vi
        .mocked(fetch)
        .mock.calls.find(([u, i]) => String(u).endsWith('/receipts') && i?.method === 'POST');
      expect(JSON.parse(String(sent?.[1]?.body))).toMatchObject({ paperSerialNo: '1207' });
    });
  });

  it('a keeper links customers’ fabric to an order, and is offered nobody else’s fabric', async () => {
    stub();
    await authStore.restore();
    render(wrap(<ReceiptFormRoute />, perm('receipts.create')));
    const store = (await screen.findByText('مخزن الأقمشة · المصنع الأول')).closest('select')!;
    fireEvent.change(store, { target: { value: 'w1' } });
    expect(await screen.findByText('BH-01')).toBeInTheDocument();
    expect(screen.queryByText('OF-C1')).toBeNull();

    fireEvent.change(store, { target: { value: 'w3' } });
    const customer = (await screen.findByText('عميل بخامته')).closest('select')!;
    fireEvent.change(customer, { target: { value: 'c1' } });
    expect(await screen.findByText('OF-C1')).toBeInTheDocument();
    expect(screen.queryByText('OF-C2')).toBeNull();
    expect(await screen.findByRole('option', { name: 'S9 · M-1' })).toBeInTheDocument();
  });

  it('asks for the customer’s note number by its own name, before anything is saved', async () => {
    stub();
    await authStore.restore();
    render(wrap(<ReceiptFormRoute />, perm('receipts.create')));
    const store = (await screen.findByText('مخزن الأقمشة · المصنع الأول')).closest('select')!;
    fireEvent.change(store, { target: { value: 'w1' } });
    expect(screen.getByLabelText(/رقم فاتورة المورد/)).toBeRequired();
    fireEvent.change(store, { target: { value: 'w3' } });
    expect(screen.getByLabelText(/رقم الإذن/)).toBeRequired();
    const customer = (await screen.findByText('عميل بخامته')).closest('select')!;
    fireEvent.change(customer, { target: { value: 'c1' } });
    await screen.findByText('OF-C1');
    fireEvent.click(screen.getAllByText('+ ضيف')[0]);
    fireEvent.click(screen.getByRole('button', { name: S.ds.m.saveReceipt }));
    expect(await screen.findByRole('alert')).toHaveTextContent('لسه ناقص: رقم الإذن / المرجع');
    const saved = vi
      .mocked(fetch)
      .mock.calls.filter(([u, i]) => String(u).endsWith('/receipts') && i?.method === 'POST');
    expect(saved).toEqual([]);
  });
});

describe('receipts drawer: actions follow status and permission', () => {
  beforeEach(() => applyLang('ar'));
  afterEach(() => {
    vi.unstubAllGlobals();
    applyLang('ar');
  });

  const doc = (status: string) => ({
    id: 'r1',
    type: 'RECEIPT',
    docNo: 'F1-R-26/1',
    status,
    factoryId: 'f1',
    factory,
    warehouseId: 'w1',
    warehouse: warehouseFab,
    supplierId: 's1',
    supplier: { id: 's1', nameAr: 'مورد', nameEn: 'Supplier' },
    customerId: null,
    customer: null,
    supplierInvoiceNo: 'INV-1',
    containerNo: null,
    notes: null,
    createdAt: '2026-12-01T09:00:00Z',
    createdById: 'u1',
    createdBy: { id: 'u1', fullNameAr: 'أمين', fullNameEn: 'Keeper' },
    confirmedAt: null,
    confirmedBy: null,
    returnedAt: null,
    returnedReason: null,
    returnedBy: null,
    shortageDecision: null,
    lines: [],
  });
  const stub = (status: string) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const p = url.replace('http://localhost:3000', '');
        if (p === '/receipts/r1') return json(200, doc(status));
        if (p.startsWith('/me/permissions')) return json(200, perm('receipts.create'));
        if (p.startsWith('/receipts'))
          return json(200, { items: [doc(status)], total: 1, page: 1, pageSize: 50 });
        if (p.startsWith('/structure/tree')) return json(200, { factories: [] });
        return json(200, {});
      }),
    );
  const openDrawer = async () => {
    fireEvent.click(await screen.findByText(/F1-R-26\/1/));
  };

  it('a manager with receipts.confirm sees Confirm and Return on a PENDING_CONFIRM receipt', async () => {
    stub('PENDING_CONFIRM');
    render(wrap(<ReceiptsRoute />, perm('receipts.create', 'receipts.confirm')));
    await openDrawer();
    expect(await screen.findByText('أكّد الاستلام ودخّله المخزن')).toBeInTheDocument();
    expect(screen.getByText('رجّعه للأمين')).toBeInTheDocument();
  });

  it('a storekeeper without receipts.confirm sees neither action', async () => {
    stub('PENDING_CONFIRM');
    render(wrap(<ReceiptsRoute />, perm('receipts.create')));
    await openDrawer();
    await screen.findByText('F1-R-26/1');
    expect(screen.queryByText('أكّد الاستلام ودخّله المخزن')).toBeNull();
    expect(screen.queryByText('رجّعه للأمين')).toBeNull();
  });

  it('shows the shortage decision buttons only on SHORTAGE_PENDING, for a holder of receipts.decide_shortage', async () => {
    stub('SHORTAGE_PENDING');
    render(wrap(<ReceiptsRoute />, perm('receipts.create', 'receipts.decide_shortage')));
    await openDrawer();
    expect(await screen.findByText('قبول الفرق')).toBeInTheDocument();
    expect(screen.getByText('مطالبة المورد بالفرق')).toBeInTheDocument();
    expect(screen.queryByText('أكّد الاستلام ودخّله المخزن')).toBeNull();
  });

  it('whoever wrote a draft or a sent back receipt can go on with it; nobody else', async () => {
    for (const [status, userId, can] of [
      ['DRAFT', 'u1', true],
      ['RETURNED', 'u1', true],
      ['DRAFT', 'u2', false],
      ['POSTED', 'u1', false],
    ] as const) {
      stub(status);
      vi.mocked(fetch).mockResolvedValueOnce(json(200, { id: userId }));
      await authStore.loadUser();
      const { unmount } = render(wrap(<ReceiptsRoute />, perm('receipts.create')));
      await openDrawer();
      // Once in the list and once in the drawer.
      await waitFor(() => expect(screen.getAllByText('INV-1')).toHaveLength(2));
      expect(!!screen.queryByRole('button', { name: 'تعديل' })).toBe(can);
      unmount();
      vi.unstubAllGlobals();
    }
    authStore.clear();
  });

  it('no action buttons on a POSTED receipt without receipts.reverse', async () => {
    stub('POSTED');
    render(wrap(<ReceiptsRoute />, perm('receipts.create')));
    await openDrawer();
    await screen.findByText('F1-R-26/1');
    expect(screen.queryByText('عكس المستند')).toBeNull();
  });
});
