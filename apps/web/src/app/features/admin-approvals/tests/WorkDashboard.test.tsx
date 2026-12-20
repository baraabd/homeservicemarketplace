import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { api } from '../../../../lib/api';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { WorkDashboard, type DeskContext } from '../WorkDashboard';

vi.mock('../../../components/admin/DashboardOverview', () => ({ DashboardOverview: () => null }));

const PATH = '/v1/admin/providers/stats/counts';
const COUNTS = { all: 127, pendingReview: 24, draft: 18, active: 73, returned: 9, suspended: 3 };
let mock: MockAdapter;
let qc: QueryClient;
function setup(desk?: DeskContext) {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <LanguageProvider>
          <WorkDashboard desk={desk} />
        </LanguageProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
beforeEach(() => {
  localStorage.clear();
  mock = new MockAdapter(api);
});
afterEach(() => {
  cleanup();
  qc?.clear();
  mock.restore();
  vi.restoreAllMocks();
});

describe('Dashboard statistics', () => {
  it('fetches aggregates only and links to the four operational views', async () => {
    mock.onGet(PATH).reply(200, COUNTS);
    setup({ support: 7, pendingPayments: 10 });
    await screen.findByText('24');
    expect(mock.history.get.map((r) => r.url)).toEqual([PATH]);
    for (const [label, value, target] of [
      ['pendingReview', '24', '/admin/reviews'],
      ['active', '73', '/admin/providers?status=ACTIVE'],
      ['payments', '10', '/admin/financials'],
      ['support', '7', '/admin/support'],
    ] as const) {
      const metric = screen.getByTestId(`approval-count-${label}`);
      expect(metric).toHaveTextContent(value);
      expect(metric.closest('a')).toHaveAttribute('href', target);
    }
    expect(screen.queryByTestId('review-approve')).not.toBeInTheDocument();
  });
  it('distinguishes confirmed zeroes from unavailable data', async () => {
    mock.onGet(PATH).reply(200, { ...COUNTS, pendingReview: 0 });
    setup({ support: 0 });
    await screen.findByText('73');
    for (const key of ['pendingReview', 'support'])
      expect(screen.getByTestId(`approval-count-${key}`)).toHaveTextContent('0');
    expect(screen.getByTestId('approval-count-payments')).toHaveTextContent('—');
  });
  it.each([403, 500])(
    'clears stale totals after HTTP %s and lets the operator retry',
    async (status) => {
      mock
        .onGet(PATH)
        .replyOnce(200, COUNTS)
        .onGet(PATH)
        .replyOnce(status, { error: { code: status === 403 ? 'FORBIDDEN' : 'INTERNAL_ERROR' } })
        .onGet(PATH)
        .reply(200, { ...COUNTS, pendingReview: 9 });
      setup();
      await screen.findByText('24');
      fireEvent.click(screen.getByTestId('approval-refresh'));
      await screen.findByText('Provider statistics unavailable.');
      expect(screen.getByTestId('approval-count-pendingReview')).toHaveTextContent('—');
      fireEvent.click(screen.getByTestId('approval-refresh'));
      await waitFor(() =>
        expect(screen.getByTestId('approval-count-pendingReview')).toHaveTextContent('9'),
      );
    },
  );
  it('renders Arabic and RTL from the existing language preference', async () => {
    localStorage.setItem('hsm.lang', 'ar');
    mock.onGet(PATH).reply(200, COUNTS);
    setup();
    await screen.findByText((24).toLocaleString('ar'));
    expect(screen.getByTestId('admin-approval-center')).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('heading', { name: 'مؤشرات التشغيل' })).toBeInTheDocument();
  });
});
