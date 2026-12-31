import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLang } from '../../lib/lang';
import { menuSections, OPS_NAV, OPS_SECTIONS, visibleNav } from '../../lib/nav';
import { formatPay, inBox, moneyTyped } from '../../lib/wages';
import { WagePricesRoute } from './prices';
import { SETUP, showPage } from './testing';

vi.mock('../../lib/auth-store', async (load) => ({
  ...(await load<object>()),
  useAuth: () => ({ status: 'authenticated' }),
}));

const step = (id: string, nameAr: string, price: string | null, made: number, stageNo = 4) => ({
  id,
  stageNo,
  part: 'JACKET',
  nameAr,
  nameEn: id,
  price,
  made,
  own: { people: 0, made: 0, pay: '0.00' },
  later: null,
});
const LIST = {
  fromWeek: '2030-01-05',
  weeks: ['2030-01-05', '2030-01-12', '2030-01-19'],
  steps: [
    step('a', 'جيب', '7.25', 13),
    step('b', 'قلب', null, 44),
    step('c', 'مكبس', '3.00', 5, 6),
  ],
};
const show = (extra: Record<string, unknown> = {}, keys = ['wages.view', 'wages.prices']) =>
  showPage(
    <WagePricesRoute />,
    { 'GET /wages/prices': LIST, 'POST /wages/prices/check': { alreadyPaid: 0 }, ...extra },
    { keys },
  );
const row = async (name: RegExp) => within(await screen.findByRole('row', { name }));

beforeEach(() => applyLang('ar'));
afterEach(() => vi.unstubAllGlobals());

describe('money', () => {
  it('is typed with Arabic digits too, up to a piastre', () => {
    expect(moneyTyped('١٥٠')?.toString()).toBe('150');
    expect(moneyTyped('7٫25')?.toString()).toBe('7.25');
    expect(moneyTyped('1,500')?.toString()).toBe('1500');
    expect(moneyTyped('')?.toString()).toBe('0');
    for (const bad of ['7.125', '-5', 'x', '1.']) expect(moneyTyped(bad)).toBeNull();
    expect(['14.00', '7.50', '0.00', null].map(inBox)).toEqual(['14', '7.50', '', '']);
  });
  it('shows piastres only where there are some, and a debt with its minus first', () => {
    expect(formatPay('1460.00')).toBe('1,460 ج');
    expect(formatPay('94.25')).toBe('94.25 ج');
    expect(formatPay('-220')).toBe('\u2066-220\u2069 ج');
  });
});

it('the section is only for those who may see pay', () => {
  const sections = (...keys: string[]) =>
    menuSections(
      OPS_SECTIONS,
      visibleNav(
        OPS_NAV,
        keys.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false })),
      ),
    ).map((s) => s.key);
  expect(sections('production.view', 'production.output')).toEqual(['s-production']);
  expect(sections('production.view', 'wages.view')).toEqual(['s-production', 's-wages']);
});

it('sends only the prices that changed, from the week chosen', async () => {
  const sent = show();
  const b = await row(/قلب/);
  expect(b.getByText('محتاجة سعر')).toBeInTheDocument();
  expect((await row(/جيب/)).getByText('94.25 ج')).toBeInTheDocument();
  expect(screen.queryByRole('row', { name: /مكبس/ })).toBeNull(); // It has a tab of its own.
  const save = screen.getByRole('button', { name: 'احفظ الأسعار' });
  expect(save).toBeDisabled();

  fireEvent.change(b.getByRole('textbox'), { target: { value: '٩' } });
  expect(b.getByText('396 ج')).toBeInTheDocument(); // The pay follows the typing.
  fireEvent.click(save);
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]).toEqual({
    method: 'PUT',
    path: '/wages/prices',
    body: { fromWeek: '2030-01-05', prices: [{ stepId: 'b', price: '9.00' }] },
  });
});

it('refuses a zero, and asks first when someone was paid at the old price', async () => {
  const sent = show({ 'POST /wages/prices/check': { alreadyPaid: 3 } });
  const a = await row(/جيب/);
  const save = screen.getByRole('button', { name: 'احفظ الأسعار' });
  fireEvent.change(a.getByRole('textbox'), { target: { value: '0' } });
  expect(a.getByRole('alert')).toHaveTextContent('أكبر من صفر');
  expect(save).toBeDisabled();
  fireEvent.change(a.getByRole('textbox'), { target: { value: '8' } });
  fireEvent.click(save);
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('3 من الصنايعية قبضوا');
  expect(sent.map((s) => s.method)).toEqual(['POST']);
  fireEvent.click(within(dialog).getByRole('button', { name: 'احفظ الأسعار' }));
  await waitFor(() => expect(sent.map((s) => s.method)).toEqual(['POST', 'PUT']));
});

it('the accounts read the prices and cannot write them', async () => {
  show({}, ['wages.view']);
  await row(/جيب/);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'احفظ الأسعار' })).toBeNull();
});

it('before the start week there is only the card that picks it', async () => {
  const none = { 'GET /wages/setup': { ...SETUP, startWeek: null } };
  const sent = show(none);
  fireEvent.click(await screen.findByRole('button', { name: /الأسبوع ده/ }));
  fireEvent.click(screen.getByRole('button', { name: /ابدأ من/ }));
  await waitFor(() => expect(sent[0]?.body).toEqual({ startWeek: '2030-01-12' }));
  expect(screen.queryByRole('table')).toBeNull();
});
it('someone else is told who picks it', async () => {
  show({ 'GET /wages/setup': { ...SETUP, startWeek: null } }, ['wages.view']);
  expect(await screen.findByText(/صاحب المصنع ما اختارش/)).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});

describe('a price of their own', () => {
  const person = (id: string, name: string, price: string | null, isOnStep = true) => ({
    id,
    name,
    isActive: true,
    factory: { nameAr: 'مصنع أول', nameEn: null },
    stations: [{ kind: 'MACHINE', code: '1' }],
    isOnStep,
    made: 10,
    price,
    later: null,
  });
  const WORKERS = {
    'GET /wages/prices/a/workers': {
      fromWeek: '2030-01-05',
      price: '7.25',
      workers: [
        person('w1', 'حسن', null),
        person('w2', 'كمال', '9.00'),
        person('w3', 'نادر', null, false),
      ],
    },
    'POST /wages/prices/a/workers/check': { alreadyPaid: 0 },
  };
  const open = async () => {
    fireEvent.click((await row(/جيب/)).getByRole('button', { name: /سعر خاص/ }));
    return within(await screen.findByRole('dialog'));
  };
  const box = (d: Awaited<ReturnType<typeof open>>, name: string) =>
    d.findByRole('textbox', { name: `سعر خاص، ${name}` });

  it('is sent for whoever changed; an empty box is the price of the step again', async () => {
    const sent = show(WORKERS);
    const d = await open();
    expect(await box(d, 'حسن')).toHaveAttribute('placeholder', '7.25');
    fireEvent.change(await box(d, 'حسن'), { target: { value: '٨٫٥' } });
    fireEvent.change(await box(d, 'كمال'), { target: { value: '' } });
    fireEvent.click(d.getByRole('button', { name: 'احفظ الأسعار الخاصة' }));
    await waitFor(() => expect(sent.map((s) => s.method)).toEqual(['POST', 'PUT']));
    expect(sent[1]).toMatchObject({
      path: '/wages/prices/a/workers',
      body: {
        fromWeek: '2030-01-05',
        prices: [
          { workerId: 'w1', price: '8.50' },
          { workerId: 'w2', price: null },
        ],
      },
    });
  });

  it('refuses a zero', async () => {
    show(WORKERS);
    const d = await open();
    fireEvent.change(await box(d, 'حسن'), { target: { value: '0' } });
    expect(d.getByRole('alert')).toHaveTextContent('أكبر من صفر');
    expect(d.getByRole('button', { name: 'احفظ الأسعار الخاصة' })).toBeDisabled();
  });

  it('the pay of a step counts each at their price', async () => {
    const steps = [
      { ...LIST.steps[0], own: { people: 1, made: 3, pay: '30.00' } },
      { ...LIST.steps[1], made: 3, own: { people: 1, made: 3, pay: '30.00' } },
    ];
    show({ 'GET /wages/prices': { ...LIST, steps } });
    const a = await row(/جيب/);
    expect(a.getByText('102.50 ج')).toBeInTheDocument(); // 10 at 7.25, and 30 for the other 3.
    expect(a.getByRole('button', { name: /صنايعي بسعر خاص/ })).toBeInTheDocument();
    expect((await row(/قلب/)).queryByText('محتاجة سعر')).toBeNull();
  });
});
