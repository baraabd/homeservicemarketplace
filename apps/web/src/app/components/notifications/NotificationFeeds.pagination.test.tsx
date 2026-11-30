import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { AdminNotificationsBell } from '../admin/AdminNotificationsBell';
import { ProviderNotificationsDrawer } from '../provider/shell/ProviderNotifications';

let mock: MockAdapter;
beforeEach(() => {
  mock = new MockAdapter(api);
  localStorage.setItem('hsm.lang', 'en');
});
afterEach(() => mock.restore());

function Location() {
  return <output data-testid="notification-location">{useLocation().pathname}</output>;
}
function row(index: number, role: 'admin' | 'provider') {
  return {
    id: `notice-${index}`,
    type: 'BID_ACCEPTED',
    title: `Notice ${index}`,
    body: `Body ${index}`,
    resourceType: 'BID',
    resourceId: `bid-${index}`,
    metadata: { bookingId: `booking-${index}` },
    deepLink:
      role === 'admin'
        ? `/admin/providers/profile-${index}`
        : `/provider/bookings/booking-${index}`,
    createdAt: '2026-11-30T00:00:00Z',
    readAt: null,
  };
}

describe.each(['admin', 'provider'] as const)('%s notification history', (role) => {
  it('reaches history after page 50, retries a failed page, deduplicates its boundary and opens the task', async () => {
    const endpoint = role === 'admin' ? '/v1/admin/notifications' : '/v1/me/notifications';
    let fail = true;
    mock.onGet('/v1/me/notifications/unread-count').reply(200, { count: 51 });
    mock.onGet(endpoint).reply(({ params }) => {
      if (role === 'provider') expect(params.experience).toBe('provider');
      if (!params.cursor)
        return [
          200,
          { items: Array.from({ length: 50 }, (_, i) => row(i, role)), nextCursor: 'notice-49' },
        ];
      expect(params.cursor).toBe('notice-49');
      if (fail) {
        fail = false;
        return [503, {}];
      }
      return [200, { items: [row(49, role), row(50, role)], nextCursor: null }];
    });
    mock
      .onPost(`${endpoint}/notice-50/read`)
      .reply(200, { notification: { ...row(50, role), readAt: '2026-11-30T01:00:00Z' } });
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <MemoryRouter initialEntries={[`/${role}`]}>
        <QueryClientProvider client={qc}>
          <LanguageProvider>
            {role === 'admin' ? (
              <AdminNotificationsBell lang="en" />
            ) : (
              <ProviderNotificationsDrawer onClose={vi.fn()} />
            )}
            <Location />
          </LanguageProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    if (role === 'admin')
      fireEvent.click(await screen.findByRole('button', { name: /Admin notifications/ }));
    await screen.findByText('Notice 49');
    fireEvent.click(screen.getByRole('button', { name: 'Load more notifications' }));
    expect(await screen.findByText('Could not load notifications. Try again.')).toBeInTheDocument();
    expect(screen.getByText('Notice 0')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    const older = await screen.findByText('Notice 50');
    expect(screen.getAllByText('Notice 49')).toHaveLength(1);
    expect(
      screen.queryByRole('button', { name: 'Load more notifications' }),
    ).not.toBeInTheDocument();
    if (role === 'admin')
      fireEvent.click(within(older.closest('li')!).getByRole('link', { name: 'View details' }));
    else fireEvent.click(older.closest('button')!);
    await waitFor(() =>
      expect(screen.getByTestId('notification-location')).toHaveTextContent(
        role === 'admin' ? '/admin/providers/profile-50' : '/provider/bookings/booking-50',
      ),
    );
    await waitFor(() =>
      expect(mock.history.post.some((call) => call.url === `${endpoint}/notice-50/read`)).toBe(
        true,
      ),
    );
  });
});
