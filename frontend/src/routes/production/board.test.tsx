import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLang } from '../../lib/lang';
import { notificationRoute } from '../../lib/open-doc';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY, type MyPermission } from '../../lib/permissions';
import { BoardRoute } from './board';

const ref = (id: string, nameAr: string) => ({ id, code: id, nameAr, nameEn: nameAr });
const NAMES = ['القص', 'الترقيم', 'المكبس', 'الصنايعية', 'التشطيب', 'المكواة', 'التلبيس'];
const STAGES = NAMES.map((n, i) => ({ ...ref(`s${i + 1}`, n), no: i + 1, lateAfterDays: 2 }));
const user = (id: string) => ({ id, fullNameAr: `مشرف ${id}`, fullNameEn: null });
const card = (seriesNo: string, no: number, over: object = {}) => ({
  id: `${seriesNo}-${no}`,
  seriesId: `id-${seriesNo}`,
  itemId: 'm1',
  stageId: `s${no}`,
  parts: ['JACKET'],
  started: true,
  qty: 20,
  sizes: [
    { itemId: 'z48', size: '48', JACKET: 8 },
    { itemId: 'z50', size: '50', JACKET: 12 },
  ],
  supervisor: user('a'),
  since: '2030-01-01T10:00:00Z',
  days: 1,
  lateDays: 0,
  missing: {},
  waiting: 0,
  handovers: [],
  step: null,
  seriesNo,
  factoryId: 'f1',
  colorHex: '#123456',
  model: {
    code: 'X',
    base: { nameAr: 'بدلة', nameEn: 'Suit' },
    variantNameAr: 'كحلي',
    variantNameEn: 'Navy',
  },
  ...over,
});
const BOARD = {
  stages: STAGES,
  supervisors: [
    { stageId: 's4', factoryId: 'f1', user: user('b') },
    { stageId: 's4', factoryId: 'f2', user: user('z') },
    { stageId: 's2', factoryId: 'f1', user: user('c') },
    { stageId: 's2', factoryId: 'f1', user: user('d') },
  ],
  stores: [
    { ...ref('w1', 'مخزن أ'), factoryId: 'f1' },
    { ...ref('w2', 'مخزن ب'), factoryId: 'f2' },
  ],
  cards: [
    card('S11', 3),
    card('S12', 1, { started: false, since: null }),
    card('570', 4, {
      factoryId: 'f2',
      lateDays: 3,
      days: 5,
      step: { no: 8, of: 11, nameAr: 'تحضير كم', nameEn: 'Sleeve', open: 4 },
    }),
    card('S9', 7, {
      parts: ['JACKET', 'TROUSERS'],
      qty: 10,
      missing: { JACKET: 12 },
      sizes: [
        { itemId: 'z48', size: '48', JACKET: 10, TROUSERS: 22 },
        { itemId: 'z50', size: '50', JACKET: 0, TROUSERS: 3 },
      ],
      waiting: 6,
      handovers: [
        {
          id: 'h1',
          qty: 6,
          warehouse: { ...ref('w1', 'مخزن أ') },
          createdAt: '2030-01-02T10:00:00Z',
          createdBy: user('q'),
        },
      ],
    }),
  ],
};

const calls: { path: string; body: Record<string, unknown> }[] = [];
let answer: () => Response;
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
beforeEach(() => {
  calls.length = 0;
  applyLang('ar');
  answer = () => json({ seriesId: 'id-S11', itemId: 'm1', cards: [card('S11', 4, { qty: 5 })] });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      if (init?.method === 'POST') {
        calls.push({ path, body: JSON.parse(String(init.body)) });
        return answer();
      }
      return json(path === '/production/board' ? BOARD : []);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const all = (...keys: string[]): MyPermission[] =>
  keys.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false }));
function show(permissions = all('production.view', 'production.move'), url = '/production') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(PERMISSIONS_QUERY_KEY, permissions);
  client.setQueryDefaults(PERMISSIONS_QUERY_KEY, { queryFn: () => permissions });
  client.setQueryData(SCOPES_QUERY_KEY, {
    factories: [ref('f1', 'مصنع ألف'), ref('f2', 'مصنع باء')],
    warehouses: [],
  });
  render(
    <MantineProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[url]}>
          <BoardRoute />
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}
const column = (name: string) => within(screen.getByRole('region', { name }));
const dialog = async () => within(await screen.findByRole('dialog'));

describe('مراحل التشغيل', () => {
  it('PS-05, PS-18: seven columns, and a card says how many, who, how long and what is missing', async () => {
    show();
    await screen.findByText('S11');
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(NAMES);
    column('المكبس').getByText('20 جاكت');
    column('المكبس').getByText('من يوم');
    column('المكبس').getByText('سلّم للصنايعية');
    column('القص').getByText('لسه مابدأش');
    column('الصنايعية').getByText('متأخر 3 أيام');
    column('الصنايعية').getByText('خطوة 8 من 11: تحضير كم');
    column('التلبيس').getByText('10 بدلة');
    column('التلبيس').getByText('مستني 12 جاكت');
    column('التلبيس').getByText('مستني استلام المخزن: 6 بدلة');
    column('التلبيس').getByText('16');
    column('الترقيم').getByText('مافيش قطع هنا');
  });

  it('PS-06: finds a series, one factory, and the late ones', async () => {
    show();
    await screen.findByText('S11');
    const box = screen.getByRole('searchbox');
    fireEvent.change(box, { target: { value: 's1' } });
    expect(screen.queryByText('S9')).toBeNull();
    screen.getByText('S12');
    fireEvent.change(box, { target: { value: '٥٧٠' } });
    screen.getByText('570');
    expect(screen.queryByText('S11')).toBeNull();
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.click(screen.getByText('المتأخر (1)'));
    expect(screen.queryByText('S11')).toBeNull();
    fireEvent.click(screen.getByText('مصنع ألف'));
    expect(screen.queryByText('570')).toBeNull();
    screen.getByText('المتأخر (0)');
  });

  it('PS-07, PS-08: hands over part of it, says what stays, and shows the answer of the server', async () => {
    show();
    fireEvent.click(await screen.findByText('سلّم للصنايعية'));
    const d = await dialog();
    d.getByText('مش هيفضل حاجة في المكبس');
    d.getByText('مشرف b');
    expect(d.queryByText('مشرف z')).toBeNull();
    const size = d.getByLabelText(/^50/);
    fireEvent.change(size, { target: { value: '13' } });
    expect((d.getByText('سلّم 21 جاكت') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(size, { target: { value: '4' } });
    d.getByText('هيفضل 8 جاكت في المكبس');
    fireEvent.click(d.getByText('سلّم 12 جاكت'));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      path: '/production/hand-over',
      body: {
        part: 'JACKET',
        fromStageId: 's3',
        toStageId: 's4',
        supervisorId: 'b',
        note: null,
        lines: [
          { itemId: 'z48', qty: 8 },
          { itemId: 'z50', qty: 4 },
        ],
      },
    });
    await waitFor(() => column('الصنايعية').getByText('5 جاكت'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('PS-19: hands whole suits to the store, and they wait for its count', async () => {
    show();
    fireEvent.click(await screen.findByText('سلّم للمخزن'));
    const d = await dialog();
    d.getByText('مخزن أ');
    expect(d.queryByText('مخزن ب')).toBeNull();
    expect(d.queryByLabelText(/^50/)).toBeNull();
    expect(d.queryByRole('checkbox')).toBeNull();
    d.getByText(/لحد ما أمين المخزن يعدّهم/);
    fireEvent.click(d.getByText('سلّم 10 بدلة'));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].path).toBe('/production/to-store');
    expect(calls[0].body).toMatchObject({
      warehouseId: 'w1',
      lines: [{ itemId: 'z48', qty: 10 }],
    });
    expect(calls[0].body.receive).toBeUndefined();
  });

  it('PS-19: whoever may also receive does it in one step', async () => {
    show(all('production.view', 'production.move', 'finished.receive'));
    fireEvent.click(await screen.findByText('سلّم للمخزن'));
    const d = await dialog();
    fireEvent.change(d.getByLabelText('رقم الإذن الورقي'), { target: { value: '55' } });
    fireEvent.click(d.getByText('سلّم واستلم 10 بدلة'));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toMatchObject({ receive: true, paperSerialNo: '55' });
  });

  it('PS-19: a hand-over is cancelled from the menu by who may undo for others', async () => {
    show(all('production.view', 'production.move'));
    fireEvent.click(await screen.findByLabelText('اختيارات تانية للسري S9'));
    await screen.findByText('قطع تلفت');
    expect(screen.queryByText('الغي تسليم 6 بدلة للمخزن')).toBeNull();
    cleanup();
    show(all('production.view', 'production.reverse'));
    fireEvent.click(await screen.findByLabelText('اختيارات تانية للسري S9'));
    fireEvent.click(await screen.findByText('الغي تسليم 6 بدلة للمخزن'));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].path).toBe('/production/handovers/h1/cancel');
  });

  it('rule 17: steps that are not finished warn, and do not block', async () => {
    show();
    const c = within((await screen.findByText('570')).closest('article')!);
    fireEvent.click(c.getByText('سلّم للتشطيب'));
    (await dialog()).getByText(/لسه 4 خطوات ماخلصوش، أولهم «تحضير كم»/);
  });

  it('rule 3: pressing again after a failure sends the same id, a changed form a new one', async () => {
    answer = () => json({ code: 'INTERNAL', message: 'x' }, 500);
    show();
    fireEvent.click(await screen.findByText('سلّم للصنايعية'));
    const d = await dialog();
    const press = (label: string) => fireEvent.click(d.getByText(label));
    press('سلّم 20 جاكت');
    await waitFor(() => expect(calls).toHaveLength(1));
    await waitFor(() =>
      expect((d.getByText('سلّم 20 جاكت') as HTMLButtonElement).disabled).toBe(false),
    );
    press('سلّم 20 جاكت');
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].body.clientRequestId).toBe(calls[0].body.clientRequestId);
    fireEvent.change(d.getByLabelText(/^50/), { target: { value: '1' } });
    await waitFor(() =>
      expect((d.getByText('سلّم 9 جاكت') as HTMLButtonElement).disabled).toBe(false),
    );
    press('سلّم 9 جاكت');
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2].body.clientRequestId).not.toBe(calls[0].body.clientRequestId);
  });

  it('PS-09: dropping on an earlier column is a return, and it needs a reason and a receiver', async () => {
    show();
    const article = (await screen.findByText('S11')).closest('article')!;
    const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(article, { dataTransfer });
    const target = screen.getByRole('region', { name: 'الترقيم' });
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });
    const d = await dialog();
    d.getByText(/ده رجوع لمرحلة قبلها/);
    const save = d.getByText('رجّع 20 جاكت') as HTMLButtonElement;
    fireEvent.click(d.getByText('مشرف d'));
    expect(save.disabled).toBe(true);
    fireEvent.change(d.getByLabelText('السبب'), { target: { value: 'الترقيم غلط' } });
    expect(save.disabled).toBe(false);
  });

  it('PS-04: one press starts cutting', async () => {
    show();
    fireEvent.click(await screen.findByText('ابدأ القص'));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      path: '/production/start',
      body: { seriesId: 'id-S12', itemId: 'm1' },
    });
  });

  it('PS-26: a viewer sees the board and can change nothing', async () => {
    show(all('production.view'));
    await screen.findByText('S11');
    expect(screen.queryByText(/^سلّم لل/)).toBeNull();
    expect(screen.queryByText('ابدأ القص')).toBeNull();
    expect(screen.queryByLabelText(/اختيارات تانية/)).toBeNull();
  });

  it('PS-07: a notification opens the card on the board', () => {
    expect(notificationRoute('production.handed_over', 'a_b')).toBe('/production?open=a_b');
  });

  it('PS-23: the morning notice opens the late cards', () => {
    expect(notificationRoute('production.late', null)).toBe('/production?late=1');
  });

  it('PS-25: a phone shows one stage, and a search moves to where the card is', async () => {
    show();
    await screen.findByText('S11');
    const chips = within(screen.getByRole('group', { name: 'المرحلة' }));
    const shown = () => chips.getAllByRole('button', { pressed: true }).map((b) => b.textContent);
    expect(chips.getAllByRole('button').map((b) => b.textContent)).toEqual([
      ...['القص 20', 'الترقيم 0', 'المكبس 20', 'الصنايعية 20'],
      ...['التشطيب 0', 'المكواة 0', 'التلبيس 16'],
    ]);
    expect(shown()).toEqual(['القص 20']);
    fireEvent.click(chips.getByText('الترقيم 0'));
    expect(shown()).toEqual(['الترقيم 0']);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'S9' } });
    expect(shown()).toEqual(['التلبيس 16']);
  });
});
