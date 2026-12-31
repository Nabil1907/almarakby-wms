import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLang } from '../../lib/lang';
import { isFound, stationsName, type DayRow, type WageDay } from '../../lib/wages';
import { WageAdvancesRoute } from './advances';
import { showPage } from './testing';

vi.mock('../../lib/auth-store', async (load) => ({
  ...(await load<object>()),
  useAuth: () => ({ status: 'authenticated' }),
}));

const row = (id: string, name: string, code: string, extra: Partial<DayRow> = {}): DayRow => ({
  id,
  name,
  isActive: true,
  stations: [{ kind: 'MACHINE', code }],
  pocket: null,
  advance: null,
  usual: '100.00',
  weekTaken: '600.00',
  paidOn: null,
  pay: { piecePay: '1960.00', before: '0.00', left: '1360.00' },
  ...extra,
});
const ROWS = [
  row('a', 'أحمد', '1', { usual: '150.00' }),
  row('b', 'فاطمة', '2', { pay: { piecePay: '520.00', before: '-150.00', left: '-230.00' } }),
  row('c', 'مصطفى', '30', { pocket: { amount: '80.00', settledOn: null } }),
  row('d', 'سعيد', '4', { pay: { piecePay: null, before: '0.00', left: null } }),
];
const DAY: WageDay = {
  day: '2030-01-17',
  today: '2030-01-17',
  week: { from: '2030-01-12', to: '2030-01-18' },
  days: Array.from({ length: 7 }, (_, i) => ({
    date: `2030-01-${12 + i}`,
    isOff: i === 1 || i === 6,
    canOpen: i < 6,
  })),
  rows: ROWS,
};
const matchMedia = window.matchMedia;
const show = (day: Partial<WageDay> = {}, extra: Record<string, unknown> = {}) =>
  showPage(
    <WageAdvancesRoute />,
    { 'GET /wages/advances': { ...DAY, ...day }, 'PUT /wages/advances': { saved: 1 }, ...extra },
    { keys: ['wages.advance'] },
  );
const box = (name: string, kind = 'مصروف') =>
  screen.findByRole<HTMLInputElement>('textbox', { name: `${kind}، ${name}` });
const write = async (name: string, value: string, kind?: string) =>
  fireEvent.change(await box(name, kind), { target: { value } });
const search = (value: string) =>
  fireEvent.change(screen.getByRole('searchbox'), { target: { value } });
const names = () =>
  screen.getAllByRole('textbox', { name: /مصروف/ }).map((x) => x.getAttribute('aria-label'));
const saveButton = () => screen.getByRole('button', { name: /^احفظ/ });

beforeEach(() => applyLang('ar'));
afterEach(() => {
  window.matchMedia = matchMedia;
  vi.unstubAllGlobals();
});

describe('search', () => {
  it.each([
    ['احمد', 'أحمد'],
    ['فاطمه', 'فاطمة'],
    ['مصطفي', 'مصطفى'],
    ['٣٠', 'مصطفى'],
    ['مكنه 4', 'سعيد'],
  ])('%s finds %s', (typed, name) => {
    expect(ROWS.filter((r) => isFound(r, typed)).map((r) => r.name)).toEqual([name]);
  });
  it('names the places of someone with two', () => {
    expect(
      stationsName([
        { kind: 'MACHINE', code: '3' },
        { kind: 'MACHINE', code: '8' },
        { kind: 'TABLE', code: 'T1' },
      ]),
    ).toBe('مكنة 3 و8، ترابيزة T1');
  });
});

it('what is left follows the typing, and below zero only warns', async () => {
  show();
  await write('أحمد', '١٥٠');
  const ahmed = within(screen.getByRole('row', { name: /أحمد/ }));
  expect(ahmed.getByText('1,210 ج')).toBeInTheDocument();
  await write('أحمد', '1400', 'سلفة');
  expect(ahmed.getByText('خد أكتر من شغله')).toBeInTheDocument();
  expect(saveButton()).toBeEnabled();
  // Old money is in what was taken; a missing price leaves what is left unknown.
  expect(within(screen.getByRole('row', { name: /فاطمة/ })).getByText('750 ج')).toBeInTheDocument();
  const saeed = within(screen.getByRole('row', { name: /سعيد/ }));
  expect(saeed.getByText('ناقص سعر')).toBeInTheDocument();
  expect(saeed.getByText('لسه')).toBeInTheDocument();
  expect(screen.getByText('عدد اللي خدوا: 2')).toBeInTheDocument();
  await write('أحمد', '1.234');
  expect(saveButton()).toBeDisabled();
});

it('«المعتاد» fills only the empty boxes of those shown, and saving keeps the ones the search hides', async () => {
  const sent = show();
  await write('سعيد', '60');
  search('احمد');
  expect(names()).toEqual(['مصروف، أحمد']);
  fireEvent.click(screen.getByRole('button', { name: 'المعتاد للظاهرين' }));
  search('');
  expect((await box('أحمد')).value).toBe('150');
  expect((await box('فاطمة')).value).toBe('');
  expect((await box('مصطفى')).value).toBe('80'); // It had an amount.
  search('احمد');
  expect(sent).toHaveLength(0); // Nothing is saved before the button.
  fireEvent.click(saveButton());
  await waitFor(() => expect(sent).toHaveLength(1));
  const { factoryId, day, changes } = sent[0].body as unknown as {
    factoryId: string;
    day: string;
    changes: Record<string, string>[];
  };
  expect([factoryId, day]).toEqual(['f1', '2030-01-17']);
  expect(
    changes.map((c) => [c.workerId, c.kind, c.amount, c.loaded]).sort((x, y) => (x < y ? -1 : 1)),
  ).toEqual([
    ['a', 'POCKET', '150.00', '0.00'],
    ['d', 'POCKET', '60.00', '0.00'],
  ]);
});

it('an entry of a paid week can only be read, and the page says where a new one goes', async () => {
  show({
    rows: [
      row('a', 'أحمد', '1', {
        paidOn: '2030-01-19',
        pocket: { amount: '150.00', settledOn: '2030-01-19' },
      }),
    ],
  });
  expect(await box('أحمد')).toBeDisabled();
  expect(screen.getByText('اتخصم في قبض 19/1')).toBeInTheDocument();
  expect(await box('أحمد', 'سلفة')).toBeEnabled();
  expect(screen.getByText(/هيتخصم من قبضه الجاي/)).toBeInTheDocument();
});

it('when someone else changed an amount, theirs shows and the rest stays typed', async () => {
  const refused = new Response(JSON.stringify({ code: 'ADVANCE_CHANGED', message: 'اتغيّر' }), {
    status: 409,
  });
  const answers: Record<string, unknown> = {
    'GET /wages/advances': DAY,
    'PUT /wages/advances': refused,
  };
  showPage(<WageAdvancesRoute />, answers, { keys: ['wages.advance'] });
  await write('أحمد', '150');
  await write('فاطمة', '90');
  // Meanwhile the first box got another amount.
  answers['GET /wages/advances'] = {
    ...DAY,
    rows: [{ ...ROWS[0], pocket: { amount: '70.00', settledOn: null } }, ...ROWS.slice(1)],
  };
  fireEvent.click(saveButton());
  await waitFor(async () => expect((await box('أحمد')).value).toBe('70'));
  expect((await box('فاطمة')).value).toBe('90');
});

it('asks before another day takes away what is not saved', async () => {
  show();
  await write('أحمد', '150');
  fireEvent.click(screen.getByRole('button', { name: /السبت 12\/1/ }));
  expect(await screen.findByRole('dialog')).toHaveTextContent('لسه ماتحفظتش');
  expect(screen.getByRole('button', { name: /الجمعة/, hidden: true })).toBeDisabled();
  expect(screen.getByRole('button', { name: /الأحد 13\/1، إجازة/, hidden: true })).toBeEnabled();
});

it('someone who may not see pay gets a page without it', async () => {
  show({ rows: ROWS.map(({ pay: _pay, ...r }) => r) });
  await box('أحمد');
  expect(screen.queryByText('يفضل له')).toBeNull();
  expect(screen.queryByText('أجر الشغل لحد اليوم ده')).toBeNull();
});

it('on a phone there is a card for each, with the total and the button fixed', async () => {
  window.matchMedia = ((q: string) => ({
    ...matchMedia(q),
    matches: q.includes('max-width: 600px'),
  })) as typeof window.matchMedia;
  const sent = show();
  await write('أحمد', '150');
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.getAllByRole('listitem')).toHaveLength(4);
  expect(screen.getByText('230 ج')).toBeInTheDocument(); // 150 and the 80 that was there.
  fireEvent.click(screen.getByRole('button', { name: 'احفظ' }));
  await waitFor(() => expect(sent).toHaveLength(1));
});
