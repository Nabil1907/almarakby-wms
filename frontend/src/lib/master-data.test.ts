import { afterEach, expect, it, vi } from 'vitest';
import { fetchAll } from './master-data';

afterEach(() => vi.unstubAllGlobals());

it('fetchAll brings every page: an item after the first page must still be found', async () => {
  const rows = Array.from({ length: 2300 }, (_, i) => i);
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    const q = new URL(url).searchParams;
    asked.push(q.get('page')!);
    const [page, size] = [Number(q.get('page')), Number(q.get('pageSize'))];
    const items = rows.slice((page - 1) * size, page * size);
    return new Response(JSON.stringify({ items, total: rows.length, page, pageSize: size }));
  });
  expect((await fetchAll<number>('/items')).items).toEqual(rows);
  expect(asked).toEqual(['1', '2', '3']);
});
