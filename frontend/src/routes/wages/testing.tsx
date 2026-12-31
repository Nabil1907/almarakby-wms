import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { notifyError } from '../../lib/notify';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY } from '../../lib/permissions';
import type { WageSetup } from '../../lib/wages';

/** 2030-01-05 is a Saturday: its week has ended, and today is the Thursday after it. */
export const SETUP: WageSetup = {
  startWeek: '2030-01-05',
  canChange: true,
  today: '2030-01-17',
  weeks: { paying: '2030-01-05', running: '2030-01-12' },
};
const factory = (id: string, nameAr: string) => ({ id, code: id, nameAr, nameEn: id });

export interface Sent {
  method: string;
  path: string;
  body: Record<string, unknown>;
}

/** A page of the module with the server's answers by path. Returns what the page sent. */
export function showPage(
  page: ReactNode,
  answers: Record<string, unknown>,
  { keys, at = '/' }: { keys: string[]; at?: string },
): Sent[] {
  const sent: Sent[] = [];
  const mine = keys.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/permissions')) return new Response(JSON.stringify(mine), { status: 200 });
      const path = url.slice(url.indexOf('/wages'));
      const method = init?.method ?? 'GET';
      if (method !== 'GET')
        sent.push({ method, path, body: JSON.parse(String(init?.body ?? '{}')) });
      const key = Object.keys(answers)
        .sort((a, b) => b.length - a.length)
        .find((k) => `${method} ${path}`.startsWith(k));
      const answer = path.startsWith('/wages/setup') && !key ? SETUP : key ? answers[key] : {};
      return answer instanceof Response
        ? answer.clone()
        : new Response(JSON.stringify(answer), { status: 200 });
    }),
  );
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
    mutationCache: new MutationCache({
      onError: (e, _v, _c, m) => !m.meta?.silent && notifyError(e),
    }),
  });
  qc.setQueryData(PERMISSIONS_QUERY_KEY, mine);
  qc.setQueryData(SCOPES_QUERY_KEY, {
    factories: [factory('f1', 'مصنع أول'), factory('f2', 'مصنع تاني')],
    warehouses: [],
  });
  render(
    <QueryClientProvider client={qc}>
      <MantineProvider>
        <Notifications />
        <MemoryRouter initialEntries={[at]}>{page}</MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>,
  );
  return sent;
}
