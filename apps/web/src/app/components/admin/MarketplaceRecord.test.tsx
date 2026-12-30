import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { resolvePostAuthDestination } from '../../../lib/auth-destination';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { AdminRouteContent } from './AdminRouteContent';
import { resolveAdminRoute } from './admin-routes';

function Screen() {
  const location = useLocation();
  return <AdminRouteContent route={resolveAdminRoute(location.pathname)} />;
}

function open(path: string, lang = 'en') {
  localStorage.setItem('hsm.lang', lang);
  const client = new QueryClient();
  const dest = resolvePostAuthDestination({ returnTo: path, userRoles: ['admin'] });
  render(
    <MemoryRouter initialEntries={[dest]}>
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <Screen />
        </LanguageProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return client;
}

const root = '/admin/marketplace/';
const record = {
  id: 'b1',
  requestId: 'r1',
  kind: 'bids',
  createdAt: '2026-03-15T00:00:00Z',
  status: 'PENDING',
  amount: 12550,
  amountScale: 2,
  currency: 'SAR',
  category: { labelAr: 'كهرباء', labelEn: 'Electrical' },
};
let mock: MockAdapter;
beforeEach(() => {
  mock = new MockAdapter(api);
});
afterEach(() => mock.restore());

describe('admin notification records', () => {
  it('opens the exact offer after login, with a working link to the request', async () => {
    mock.onGet('/v1' + root + 'bids/b1').reply(200, record);
    mock.onGet('/v1' + root + 'requests/r1').reply(200, {
      id: 'r1',
      kind: 'requests',
      requestId: 'r1',
      createdAt: record.createdAt,
      category: record.category,
      status: 'OPEN_FOR_BIDS',
    });
    open(root + 'bids/b1');
    expect(await screen.findByText('Electrical')).toBeInTheDocument();
    expect(screen.getByText('Awaiting response')).toBeInTheDocument();
    expect(screen.getByText(/125\.50/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'View service request' }));
    expect(await screen.findByText('Open for bids')).toBeInTheDocument();
    expect(mock.history.get.map((r) => r.url)).toEqual([
      '/v1' + root + 'bids/b1',
      '/v1' + root + 'requests/r1',
    ]);
  });

  it('shows a booking in Arabic and clears stale data when permission is revoked', async () => {
    const path = '/v1' + root + 'bookings/k1';
    mock.onGet(path).replyOnce(200, { ...record, id: 'k1', kind: 'bookings', status: 'SCHEDULED' });
    mock.onGet(path).reply(403);
    const client = open(root + 'bookings/k1', 'ar');
    expect(await screen.findByText('كهرباء')).toBeInTheDocument();
    expect(screen.getByText('مجدول')).toBeInTheDocument();
    await client.invalidateQueries();
    await waitFor(() => expect(screen.queryByText('كهرباء')).not.toBeInTheDocument());
    expect(await screen.findByRole('alert')).toHaveTextContent('السجل غير متاح لهذا الحساب.');
  });

  it.each(['messages/a', 'requests/', 'bids/segment/extra', 'bids/%2f', 'bids/' + 'x'.repeat(129)])(
    'rejects invalid %s before mounting',
    (suffix) => {
      expect(resolveAdminRoute(root + suffix)).toEqual({ kind: 'notFound' });
    },
  );
});
