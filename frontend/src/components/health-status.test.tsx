import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { HealthStatus } from './health-status';

describe('HealthStatus', () => {
  it('shows API, DB and Redis as up in Arabic', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ status: 'ok', db: 'up', redis: 'up', timestamp: 't' })),
      ),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MantineProvider>
          <HealthStatus />
        </MantineProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByTestId('status-قاعدة البيانات')).toHaveTextContent('يعمل');
    expect(screen.getByTestId('status-الخادم')).toHaveTextContent('يعمل');
    vi.unstubAllGlobals();
  });
});
