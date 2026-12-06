import type { ReactNode } from 'react';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getProviderProfile } from '../../../lib/provider/provider-profile-api';
import { useProviderProfile } from './useProviderProfile';

vi.mock('../../../lib/provider/provider-profile-api', () => ({
  getProviderProfile: vi.fn(),
  applyForCategory: vi.fn(),
  updateProviderAvailability: vi.fn(),
  updateProviderProfile: vi.fn(),
  upgradeToProvider: vi.fn(),
}));

const clients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.clearAllMocks();
});

describe('provider profile recovery', () => {
  it.each([
    { status: 401, attempts: 1 },
    { status: 403, attempts: 1 },
    { status: 404, attempts: 1 },
    { status: 503, attempts: 3 },
  ])(
    'makes $attempts profile call(s) when transport returns $status',
    async ({ status, attempts }) => {
      vi.mocked(getProviderProfile).mockRejectedValue({ response: { status } });
      const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
      clients.push(client);
      const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );

      const { result } = renderHook(() => useProviderProfile(), { wrapper });
      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(getProviderProfile).toHaveBeenCalledTimes(attempts);
    },
  );
});
