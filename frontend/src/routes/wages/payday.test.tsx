import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { applyLang } from '../../lib/lang';
import { isActive, OPS_NAV, type NavItem } from '../../lib/nav';
import type { Payday, PaydayRow, WageStatement } from '../../lib/wages';
import { WagePaydayRoute } from './payday';
import { WageStatementRoute } from './statement';
import { showPage } from './testing';

vi.mock('../../lib/auth-store', async (load) => ({
  ...(await load<object>()),
  useAuth: () => ({ status: 'authenticated' }),
}));

const row = (id: string, name: string, extra: Partial<PaydayRow> = {}): PaydayRow => ({
  id,
  name,
  isActive: true,
  stations: [{ kind: 'MACHINE', code: id }],
  pieces: 10,
  piecePay: '1000.00',
  pocketMoney: '200.00',
  advances: '0.00',
  before: '0.00',
  net: '800.00',
  state: 'DUE',
  settlement: null,
  ...extra,
});
const settlement = {
  id: 's4',
  payday: '2030-01-12',
  paidAt: '2030-01-12T08:00:00Z',
  paidBy: { nameAr: 'الحسابات', nameEn: 'Accounts' },
  isLatest: true,
};
const ROWS = [
  row('1', 'أحمد'),
  row('2', 'فاطمة', { before: '-150.00', net: '650.50' }),
  row('3', 'مصطفى'),
  row('4', 'سعيد', { state: 'PAID', settlement }),
  row('5', 'رجب', { state: 'CARRIED', net: '-220.00' }),
  row('6', 'ميرفت', { state: 'MISSING_PRICE', piecePay: null, net: null }),
];
const WEEK = {
  week: { from: '2030-01-05', to: '2030-01-11' },
  payday: '2030-01-12',
  isPayable: true,
  isRunning: false,
  today: '2030-01-17',
};
const PAYDAY: Payday = {
  ...WEEK,
  totals: {
    pieces: 60,
    piecePay: '5000.00',
    pocketMoney: '1200.00',
    advances: '0.00',
    toPay: '3050.50',
    toPayPeople: 4,
    paid: '800.00',
  },
  missing: [
    { step: { id: 'b', nameAr: 'البنات', nameEn: 'Girls', group: '4-JACKET' }, workers: ['ميرفت'] },
  ],
  rows: ROWS,
};
const ALL = ['wages.view', 'wages.pay'];
const show = (data: Partial<Payday> = {}, keys = ALL, extra: Record<string, unknown> = {}) =>
  showPage(
    <WagePaydayRoute />,
    {
      'GET /wages/payday': { ...PAYDAY, ...data },
      'POST /wages/settlements': { people: 1, net: '800.00' },
      ...extra,
    },
    { keys },
  );
const search = async (value: string) =>
  fireEvent.change(await screen.findByRole('searchbox'), { target: { value } });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const filters = () =>
  ['الكل', 'لسه ماقبضش', 'قبض', 'محتاج مراجعة'].map(
    (f) => button(new RegExp(`^${f} \\d+$`)).textContent,
  );
const line = (name: RegExp) => within(screen.getByRole('row', { name }));

beforeEach(() => applyLang('ar'));
afterEach(() => vi.unstubAllGlobals());

it('a row says what is received, what is carried and what waits for a price', async () => {
  show();
  await screen.findByRole('table');
  expect(line(/فاطمة/).getByText('مصروف 200 ج + قديم 150 ج')).toBeInTheDocument();
  expect(line(/فاطمة/).getByText('650.50 ج')).toBeInTheDocument();
  expect(line(/رجب/).getByText('عليه 220 ج للأسبوع الجاي')).toBeInTheDocument();
  expect(line(/رجب/).getByText('يترحّل')).toBeInTheDocument();
  expect(line(/ميرفت/).getByText('ناقص سعر')).toBeInTheDocument();
  expect(line(/سعيد/).getByRole('button', { name: /إلغاء/ })).toBeInTheDocument();
  expect(screen.getByText('الباقي 2,250.50 ج')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'اكتب السعر' })).toHaveAttribute(
    'href',
    '/wages/prices?group=4-JACKET&week=2030-01-05',
  );
  expect(screen.getByRole('link', { name: 'أحمد' })).toHaveAttribute(
    'href',
    '/wages/worker/1?week=2030-01-05',
  );
});

it('the counts of the filters follow the search', async () => {
  show();
  await screen.findByRole('table');
  expect(filters()).toEqual(['الكل 6', 'لسه ماقبضش 3', 'قبض 1', 'محتاج مراجعة 2']);
  await search('فاطمه');
  expect(filters()).toEqual(['الكل 1', 'لسه ماقبضش 1', 'قبض 0', 'محتاج مراجعة 0']);
  await search('٤');
  expect(filters()).toEqual(['الكل 1', 'لسه ماقبضش 0', 'قبض 1', 'محتاج مراجعة 0']);
});

it('the filled button pays only the rows on the screen, after a question with the total', async () => {
  const sent = show();
  await screen.findByRole('table');
  expect(button('اصرف للكل (3)')).toBeEnabled();
  fireEvent.click(button(/^محتاج مراجعة/));
  expect(button('اصرف للظاهرين (0)')).toBeDisabled();
  fireEvent.click(button(/^الكل/));
  await search('مصطفي');
  fireEvent.click(button('اصرف للظاهرين (1)'));
  const one = await screen.findByRole('dialog');
  expect(one).toHaveTextContent('تصرف قبض مصطفى؟');
  fireEvent.click(within(one).getByRole('button', { name: 'رجوع' }));
  expect(sent).toHaveLength(0);

  await search('');
  fireEvent.click(button('اصرف للكل (3)'));
  await waitFor(() =>
    expect(screen.getByRole('dialog')).toHaveTextContent('تصرف القبض لـ 3 من الصنايعية؟'),
  );
  fireEvent.click(button('اصرف 2,250.50 ج'));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toMatchObject({
    path: '/wages/settlements',
    body: {
      factoryId: 'f1',
      week: '2030-01-05',
      people: [
        { workerId: '1', net: '800.00' },
        { workerId: '2', net: '650.50' },
        { workerId: '3', net: '800.00' },
      ],
    },
  });
});

it('a payment whose answer was lost goes out again under the same id, and a refusal stays on the page', async () => {
  const refused = new Response(
    JSON.stringify({ code: 'PAY_CHANGED', message: 'الحساب اتغيّر من شوية: أحمد' }),
    { status: 409 },
  );
  const sent = show({}, ALL, { 'POST /wages/settlements': refused });
  await screen.findByRole('table');
  for (const times of [1, 2]) {
    fireEvent.click(button('اصرف أحمد'));
    fireEvent.click(await screen.findByRole('button', { name: 'اصرف 800 ج' }));
    await waitFor(() => expect(sent).toHaveLength(times));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }
  const id = (i: number) => (sent[i].body.people as { id: string }[])[0].id;
  expect(id(0)).toBe(id(1));
  expect((await screen.findAllByText(/الحساب اتغيّر من شوية: أحمد/)).length).toBeGreaterThan(0);
});

it('cancelling needs a reason, and is offered only for the last payment', async () => {
  const sent = show({
    rows: [
      ...ROWS,
      row('7', 'قديم', { state: 'PAID', settlement: { ...settlement, isLatest: false } }),
    ],
  });
  await screen.findByRole('table');
  expect(line(/قديم$|^قديم/).queryByRole('button')).toBeNull();
  fireEvent.click(button('إلغاء سعيد'));
  const dialog = within(await screen.findByRole('dialog'));
  const confirm = dialog.getByRole('button', { name: 'الغي القبض' });
  expect(confirm).toBeDisabled();
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: ' اتصرف غلط ' } });
  fireEvent.click(confirm);
  await waitFor(() => expect(sent[0]?.path).toBe('/wages/settlements/s4/cancel'));
  expect(sent[0].body).toEqual({ reason: 'اتصرف غلط' });
});

it('an older week, the running one, and someone who may only look have no button to pay', async () => {
  show({ isPayable: false });
  await screen.findByRole('table');
  expect(screen.getByText(/للقراءة بس/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^اصرف/ })).toBeNull();
});
it('without wages.pay there is nothing to press', async () => {
  show({}, ['wages.view']);
  await screen.findByRole('table');
  expect(screen.queryByRole('button', { name: /اصرف|إلغاء/ })).toBeNull();
});

it('the list can be printed for the week on the page, by whoever may only look too', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:paper');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  show({}, ['wages.view'], { 'GET /wages/payday/pdf': new Response('%PDF') });
  await screen.findByRole('table');
  fireEvent.click(button('اطبع الكشف'));
  await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
  const asked = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
  expect(asked.at(-1)).toMatch(/\/wages\/payday\/pdf\?factoryId=f1&week=2030-01-05$/);
});

it('the menu marks one page at a time', () => {
  const at = (path: string) =>
    OPS_NAV.filter((e): e is NavItem => e !== 'sep' && e.to.startsWith('/wages'))
      .filter((e) => isActive(e, path))
      .map((e) => e.key);
  expect(at('/wages')).toEqual(['wages']);
  expect(at('/wages/worker/1')).toEqual(['wages']);
  expect(at('/wages/advances')).toEqual(['wageAdvances']);
  expect(at('/wages/prices')).toEqual(['wagePrices']);
});

const STATEMENT: WageStatement = {
  ...WEEK,
  worker: {
    id: '2',
    name: 'فاطمة',
    isActive: true,
    factory: { id: 'f1', nameAr: 'مصنع أول', nameEn: 'One' },
  },
  account: ROWS[1],
  work: [
    {
      day: '2030-01-07',
      step: { nameAr: 'قلب', nameEn: 'Flip' },
      seriesNo: 'S2',
      qty: 10,
      price: '100.00',
      amount: '1000.00',
    },
  ],
  money: [{ day: '2030-01-08', kind: 'ADVANCE', amount: '200.00' }],
  before: {
    work: [
      {
        day: '2030-01-02',
        step: { nameAr: 'قلب', nameEn: 'Flip' },
        seriesNo: 'S1',
        qty: -2,
        price: '75.00',
        amount: '-150.00',
        correctsWeek: '2029-12-29',
      },
    ],
    money: [],
  },
  cancelled: [],
};

it('the statement shows the sum, both tables, and the week that an old line corrects', async () => {
  showPage(
    <Routes>
      <Route path="/wages/worker/:id" element={<WageStatementRoute />} />
    </Routes>,
    { 'GET /wages/workers/2/statement': STATEMENT },
    { keys: ALL, at: '/wages/worker/2?week=2030-01-05' },
  );
  expect(await screen.findByRole('heading', { name: 'كشف حساب فاطمة' })).toBeInTheDocument();
  const [work, taken] = screen.getAllByRole('table');
  expect(within(work).getByRole('row', { name: /الاتنين 7\/1/ })).toHaveTextContent('1,000 ج');
  expect(within(taken).getByText('سلفة')).toBeInTheDocument();
  expect(screen.getByText('عليه من قبل كده').nextSibling).toHaveTextContent('150 ج');
  expect(screen.getByText('تصحيح لأسبوع 29/12 بعد ما اتقبض')).toBeInTheDocument();
  expect(button('اصرف 650.50 ج')).toBeEnabled();
  expect(button('اطبع كشف بتوقيعه')).toBeEnabled();
});
