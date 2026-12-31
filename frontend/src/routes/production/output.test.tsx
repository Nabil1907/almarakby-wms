import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLang } from '../../lib/lang';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY, type MyPermission } from '../../lib/permissions';
import { OutputRoute } from './output';

const ref = (id: string, nameAr: string) => ({ id, code: id, nameAr, nameEn: nameAr });
const step = (id: string, nameAr: string, sortOrder: number) => ({
  ...ref(id, nameAr),
  stageId: 's4',
  part: 'JACKET',
  sortOrder,
  isActive: true,
});
const STAGES = [
  {
    ...ref('s4', 'الصنايعية'),
    no: 4,
    lateAfterDays: 6,
    steps: [step('a', 'جيب بره', 1), step('b', 'جيب جوه', 2)],
  },
];
type Cells = Record<
  string,
  { qty: number; before: number; makers?: { id: string; name: string; qty: number }[] }
>;
const row = (code: string, s: { id: string; nameAr: string }, cells: Cells, worker = true) => ({
  workstation: {
    id: code,
    code,
    kind: 'MACHINE',
    worker: worker ? { id: `w${code}`, name: `صنايعي ${code}` } : null,
  },
  step: { ...s, nameEn: s.nameAr },
  stepNo: s.id === 'a' ? 1 : 2,
  open: true,
  cells,
});
const sheet = (qty: number) => ({
  seriesId: 'x',
  itemId: 'm',
  isClosed: false,
  sizes: [
    { itemId: 'z48', size: '48', reached: 10, required: 10 },
    { itemId: 'z50', size: '50', reached: 16, required: 15 },
  ],
  rows: [
    row('1', ref('a', 'جيب بره'), { z48: { qty, before: 0 }, z50: { qty: 4, before: 9 } }),
    row('2', ref('a', 'جيب بره'), {}),
    row('3', ref('b', 'جيب جوه'), {}, false),
  ],
  done: { a: { z48: qty, z50: 15 } },
});
const model = (seriesId: string, seriesNo: string, itemId = 'm', variantNameAr = 'كحلي') => ({
  seriesId,
  itemId,
  seriesNo,
  here: true,
  colorHex: null,
  model: { code: itemId, base: {}, variantNameAr, variantNameEn: variantNameAr },
});
let isCurrent = true;
const weekly = () => ({
  week: { from: '2030-01-05', to: '2030-01-11', isCurrent },
  models: [model('x', 'S10'), model('y', 'S11'), model('y', 'S11', 'n', 'رمادي')],
  sheet: sheet(2),
});

let week = weekly;
const asked: string[] = [];
const sent: Record<string, unknown>[] = [];
let answer: (body: { lines: { qty: number }[] }) => Response;
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
beforeEach(() => {
  asked.length = 0;
  sent.length = 0;
  isCurrent = true;
  week = weekly;
  applyLang('ar');
  answer = (body) => json(sheet(body.lines[0].qty));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        sent.push(body);
        return answer(body);
      }
      if (path.startsWith('/production/output/weekly')) {
        asked.push(path);
        return json(week());
      }
      return json(path.startsWith('/production/stages') ? STAGES : []);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const all = (...keys: string[]): MyPermission[] =>
  keys.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false }));
function show(...keys: string[]) {
  const permissions = all('production.view', ...keys);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(PERMISSIONS_QUERY_KEY, permissions);
  client.setQueryDefaults(PERMISSIONS_QUERY_KEY, { queryFn: () => permissions });
  client.setQueryData(SCOPES_QUERY_KEY, { factories: [ref('f1', 'مصنع ألف')], warehouses: [] });
  render(
    <MantineProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/production/output']}>
          <OutputRoute />
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}
const box = (machine: string, size: string, stepName = 'جيب بره') =>
  screen.getByLabelText<HTMLInputElement>(`${stepName}, مكنة ${machine}, مقاس ${size}`);
const write = (input: HTMLInputElement, value: string) => {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
};

describe('PS-13 الإنتاج الأسبوعي', () => {
  it('is the paper: sizes 44 to 64, the required row, and a row for each machine', async () => {
    show('production.output');
    await screen.findByText('المطلوب');
    screen.getByText(/من السبت 5\/1 إلى الخميس 10\/1/);
    const [head, need, first] = screen.getAllByRole('row');
    const heads = within(head).getAllByRole('columnheader');
    expect(heads.map((h) => h.textContent)).toEqual([
      'الخطوة',
      'عليها دلوقتي',
      ...['44', '46', '48', '50', '52', '54', '56', '58', '60', '62', '64'],
      'الإجمالي',
    ]);
    expect(need.textContent).toBe('المطلوب101525');
    within(first).getByText('6');
    expect(within(first).getAllByText('قبل كده 9')).toHaveLength(2);
    // Sizes that are not in the series have no box; the colour's name tells two models of a series apart.
    expect(within(first).getAllByRole('textbox')).toHaveLength(2);
    expect(box('1', '50').className).toContain('done');
    expect(box('1', '48').className).not.toContain('done');
    const series = within(screen.getByRole('group', { name: 'السري' })).getAllByRole('button');
    expect(series.map((b) => b.textContent)).toEqual(['S10', 'S11 · كحلي', 'S11 · رمادي']);
    expect(asked[0]).toContain('factoryId=f1&stageId=s4&part=JACKET');
  });

  it('saves a box when it is left, once, and shows the answer', async () => {
    show('production.output');
    await screen.findByText('المطلوب');
    fireEvent.blur(box('1', '48'));
    write(box('1', '48'), '٧');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      workstationId: '1',
      stepId: 'a',
      seriesId: 'x',
      itemId: 'm',
      week: '2030-01-05',
      reason: null,
      lines: [{ itemId: 'z48', qty: 7 }],
    });
    await screen.findByText('11');
    expect(box('1', '48').value).toBe('7');
  });

  it('a number above the limit turns red, says the limit, and is not sent', async () => {
    show('production.output');
    await screen.findByText('المطلوب');
    // Ten reached the stage, and the step made two of them on this machine.
    write(box('2', '48'), '9');
    screen.getByText('أقصى عدد 8');
    expect(box('2', '48').className).toContain('bad');
    expect(sent).toHaveLength(0);
    write(box('2', '48'), '8');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(screen.queryByText('أقصى عدد 8')).toBeNull();
  });

  it('a number the server refuses stays red and is not kept', async () => {
    answer = () => json({ code: 'OUTPUT_ABOVE_REACHED', message: 'x' }, 400);
    show('production.output');
    await screen.findByText('المطلوب');
    write(box('1', '48'), '5');
    await waitFor(() => expect(box('1', '48').className).toContain('bad'));
    fireEvent.keyDown(box('1', '48'), { key: 'Escape' });
    expect(box('1', '48').value).toBe('2');
  });

  it('Enter and the arrows move between the boxes, right to left', async () => {
    show('production.output');
    await screen.findByText('المطلوب');
    document.querySelector<HTMLElement>('.pw-sheet table')!.style.direction = 'rtl';
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    box('1', '48').focus();
    press('Enter');
    expect(document.activeElement).toBe(box('2', '48'));
    press('ArrowLeft');
    expect(document.activeElement).toBe(box('2', '50'));
    press('ArrowUp');
    expect(document.activeElement).toBe(box('1', '50'));
    press('ArrowRight');
    expect(document.activeElement).toBe(box('1', '48'));
  });

  it('PS-12, rule 15: without a craftsman the boxes are closed, and the row asks for one', async () => {
    show('production.output');
    await screen.findByText('المطلوب');
    expect(box('3', '48', 'جيب جوه').disabled).toBe(true);
    fireEvent.click(screen.getByText('اختار الصنايعي'));
    within(await screen.findByRole('dialog')).getByText('مكنة 3 · جيب جوه');
  });

  it('PS-17: an ended week is read only, or needs a reason first', async () => {
    isCurrent = false;
    show('production.output');
    await screen.findByText('المطلوب');
    expect(box('1', '48').disabled).toBe(true);
    expect(screen.queryByLabelText('سبب التصحيح')).toBeNull();
  });

  it('PS-17: whoever may correct writes the reason, then the number', async () => {
    isCurrent = false;
    show('production.correct');
    await screen.findByText('المطلوب');
    expect(box('1', '48').disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('سبب التصحيح'), { target: { value: 'اتكتب غلط' } });
    write(box('1', '48'), '1');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ reason: 'اتكتب غلط', week: '2030-01-05' });
  });

  describe('a lower number on a box that two craftsmen made', () => {
    beforeEach(() => {
      week = () => {
        const data = weekly();
        data.sheet.rows[0].cells.z48 = {
          qty: 7,
          before: 0,
          makers: [
            { id: 'h', name: 'حسن', qty: 5 },
            { id: 'k', name: 'كمال', qty: 2 },
          ],
        };
        return data;
      };
    });
    const lower = async () => {
      show('production.output');
      await screen.findByText('المطلوب');
      write(box('1', '48'), '4');
      const dialog = within(await screen.findByRole('dialog'));
      const save = dialog.getByRole<HTMLButtonElement>('button', { name: 'اخصم واحفظ' });
      return { dialog, save };
    };

    it('asks whose pieces go, and sends the choice', async () => {
      const { dialog, save } = await lower();
      dialog.getByText('مقاس 48: العدد هيقل 3');
      expect(sent).toHaveLength(0);
      // The second made only two, so three cannot come off them alone.
      expect(dialog.queryByRole('button', { name: /كمال/ })).toBeNull();
      expect(save.disabled).toBe(true);
      fireEvent.click(dialog.getByRole('button', { name: 'حسن · عمل 5' }));
      fireEvent.click(save);
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0].lines).toEqual([
        { itemId: 'z48', qty: 4, takeFrom: [{ workerId: 'h', qty: 3 }] },
      ]);
    });

    it('can be split, and only the whole difference is taken', async () => {
      const { dialog, save } = await lower();
      fireEvent.click(dialog.getByRole('button', { name: 'قسّمها بينهم' }));
      fireEvent.change(dialog.getByLabelText(/حسن/), { target: { value: '1' } });
      expect(save.disabled).toBe(true);
      fireEvent.change(dialog.getByLabelText(/كمال/), { target: { value: '2' } });
      dialog.getByText('اتوزع 3 من 3');
      fireEvent.click(save);
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0].lines).toEqual([
        {
          itemId: 'z48',
          qty: 4,
          takeFrom: [
            { workerId: 'h', qty: 1 },
            { workerId: 'k', qty: 2 },
          ],
        },
      ]);
    });

    it('goes back to its number when it is closed, and asks nothing for zero', async () => {
      const { dialog } = await lower();
      fireEvent.click(dialog.getByRole('button', { name: 'إلغاء' }));
      await waitFor(() => expect(box('1', '48').value).toBe('7'));
      expect(sent).toHaveLength(0);
      write(box('1', '48'), '0');
      await waitFor(() => expect(sent).toHaveLength(1));
    });
  });

  it('PS-26: a viewer only reads', async () => {
    show();
    await screen.findByText('المطلوب');
    expect(screen.getAllByRole('textbox').every((i) => (i as HTMLInputElement).disabled)).toBe(
      true,
    );
  });
});
