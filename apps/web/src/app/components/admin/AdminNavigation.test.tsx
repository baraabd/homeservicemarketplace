import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { annualKeys } from '../../features/annual-plans/annual-plans.api';
import { technicalKeys } from '../../../lib/technical/technical-api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { AdminDashboard } from './AdminDashboard';

const authority = vi.hoisted(() => ({ roles: ['admin'] as string[] }));
vi.mock('../../../lib/auth-provider', () => ({
  useAuth: () => ({ user: { id: 'same-staff', roles: authority.roles }, logout: vi.fn() }),
}));
vi.mock('../../../lib/use-auth-identity', () => ({ useAuthIdentity: () => ({}) }));
vi.mock('./AdminNotificationsBell', () => ({ AdminNotificationsBell: () => null }));
vi.mock('../../../lib/support/support-api', () => ({
  useSupportStats: () => ({ data: undefined }),
}));
vi.mock('./AdminRouteContent', () => ({
  AdminRouteContent: () => {
    const location = useLocation();
    return (
      <>
        <output data-testid="location">
          {location.pathname + location.search + location.hash}
        </output>
        <Link to="?query=Ada">Filter results</Link>
        <Link to="/admin/providers/p1#portfolio">Open portfolio</Link>
        <Link to="#portfolio">Jump to portfolio</Link>
      </>
    );
  },
}));

function open(path = '/admin/reviews', client = new QueryClient()) {
  return render(<AdminDashboard />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <LanguageProvider>{children}</LanguageProvider>
        </MemoryRouter>
      </QueryClientProvider>
    ),
  });
}

const countUrl = '/v1/admin/annual-plans/payments/count';
let mock: MockAdapter;
beforeEach(() => {
  mock = new MockAdapter(api);
  mock.onGet(countUrl).reply(200, { count: 0 });
  authority.roles = ['admin'];
  window.localStorage.setItem('hsm.lang', 'en');
});
afterEach(() => {
  mock.restore();
  vi.restoreAllMocks();
});

describe('Admin navigation scroll and focus', () => {
  it.each([
    ['/admin/programs?tab=rewards', 'programs'],
    ['/admin/reviews', 'providers'],
    ['/admin/verification', 'providers'],
    ['/admin/identity-cases?status=RETURNED', 'providers'],
    ['/admin/providers/p1', 'providers'],
    ['/admin/work-area-changes', 'providers'],
    ['/admin/disputes', 'support'],
    ['/admin/disputes/appeal', 'support'],
    ['/admin/manual-payments/receipt', 'financials'],
  ])('highlights only the owning sidebar item for %s', (path, section) => {
    open(path);
    expect(screen.getByTestId(`nav-${section}`)).toHaveAttribute('aria-current', 'page');
    expect(document.querySelectorAll('[data-testid^="nav-"][aria-current="page"]')).toHaveLength(1);
    for (const nested of ['reviews', 'identity-cases', 'disputes']) {
      expect(screen.queryByTestId(`nav-${nested}`)).not.toBeInTheDocument();
    }
  });

  it('hides cached protected counts and alerts immediately when the same account loses its technical role', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(technicalKeys.stats, {
      active: 7,
      critical: 3,
      unassigned: 2,
      resolved: 8,
      occurrencesLast24Hours: 9,
    });
    authority.roles = ['admin', 'technical'];
    const page = open('/admin/reviews', client);
    expect(screen.getByTestId('nav-realtime')).toBeVisible();
    expect(screen.getByTestId('admin-technical-active-count')).toHaveTextContent('7');
    expect(screen.getByText('3 critical technical incidents need attention')).toBeVisible();
    authority.roles = ['admin'];
    page.rerender(<AdminDashboard />);
    expect(client.getQueryData(technicalKeys.stats)).toBeDefined();
    expect(screen.queryByTestId('nav-realtime')).toBeNull();
    expect(screen.queryByTestId('admin-technical-active-count')).toBeNull();
    expect(screen.queryByText('3 critical technical incidents need attention')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Review incidents' })).toBeNull();
    expect(screen.getByTestId('nav-technical-errors')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    expect(screen.getByTestId('mobile-nav-technical-errors')).toBeVisible();
    expect(screen.queryByTestId('mobile-nav-realtime')).toBeNull();
    expect(screen.queryByTestId('mobile-technical-active-count')).toBeNull();
  });

  it('hides protected cached counts after a forbidden refresh while session roles are still stale', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(technicalKeys.stats, {
      active: 7,
      critical: 3,
      unassigned: 2,
      resolved: 8,
      occurrencesLast24Hours: 9,
    });
    authority.roles = ['admin', 'technical'];
    mock.onGet('/v1/technical/incidents/stats').reply(403);
    open('/admin/reviews', client);
    expect(screen.getByTestId('admin-technical-active-count')).toHaveTextContent('7');
    await act(async () => {
      await client.refetchQueries({ queryKey: technicalKeys.stats });
    });
    expect(mock.history.get.map((request) => request.url).sort()).toEqual([
      '/v1/admin/annual-plans/payments/count',
      '/v1/technical/incidents/stats',
    ]);
    expect(client.getQueryData(technicalKeys.stats)).toBeDefined();
    await waitFor(() => expect(screen.queryByTestId('admin-technical-active-count')).toBeNull());
    expect(screen.queryByRole('link', { name: 'Review incidents' })).toBeNull();
    expect(screen.queryByText('3 critical technical incidents need attention')).toBeNull();
    expect(screen.getByTestId('nav-technical-errors')).toBeVisible();
  });

  it('starts a new destination at the top without native main focus scrolling over its heading', () => {
    const scroll = vi.spyOn(window, 'scrollTo');
    open();
    const main = screen.getByRole('main');
    const focus = vi.spyOn(main, 'focus');

    fireEvent.click(screen.getByTestId('nav-providers'));

    expect(screen.getByTestId('location')).toHaveTextContent('/admin/providers');
    expect(main).toHaveFocus();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(scroll).toHaveBeenCalledOnce();
    expect(scroll).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' });
  });

  it('preserves scroll position and control focus for query-only filtering', () => {
    const scroll = vi.spyOn(window, 'scrollTo');
    open();
    const filter = screen.getByRole('link', { name: 'Filter results' });
    filter.focus();

    fireEvent.click(filter);

    expect(screen.getByTestId('location')).toHaveTextContent('/admin/reviews?query=Ada');
    expect(filter).toHaveFocus();
    expect(scroll).not.toHaveBeenCalled();
  });

  it.each(['Open portfolio', 'Jump to portfolio'])(
    'does not replace the anchor destination with a top reset for %s',
    (name) => {
      const scroll = vi.spyOn(window, 'scrollTo');
      open();

      fireEvent.click(screen.getByRole('link', { name }));

      expect(screen.getByTestId('location')).toHaveTextContent('#portfolio');
      expect(scroll).not.toHaveBeenCalled();
    },
  );

  it('returns focus to mobile navigation without scrolling the page on dismissal', async () => {
    const scroll = vi.spyOn(window, 'scrollTo');
    open();
    const menu = screen.getByRole('button', { name: 'Open navigation' });
    const focus = vi.spyOn(menu, 'focus');

    fireEvent.click(menu);
    fireEvent.click(await screen.findByRole('button', { name: 'Close navigation' }));

    await waitFor(() => expect(menu).toHaveFocus());
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(scroll).not.toHaveBeenCalled();
  });

  it('focuses the new content after selecting a destination from mobile navigation', async () => {
    const scroll = vi.spyOn(window, 'scrollTo');
    open();
    const main = screen.getByRole('main');
    const focus = vi.spyOn(main, 'focus');

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    fireEvent.click(await screen.findByTestId('mobile-nav-providers'));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(main).toHaveFocus();
    expect(focus.mock.calls.every(([options]) => options?.preventScroll === true)).toBe(true);
    expect(scroll).toHaveBeenCalledOnce();
  });
});

describe('Finance navigation', () => {
  const queryKey = annualKeys.pending('same-staff');

  it('only fetches the total outside Finance, updates both menus and hides denied counts', async () => {
    const client = new QueryClient();
    mock.onGet(countUrl).reply(200, { count: 72 });
    open('/admin/reviews', client);
    expect(await screen.findByTestId('admin-annual-pending-count')).toHaveTextContent('72');
    expect(mock.history.get.map((request) => request.url)).toEqual([countUrl]);
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    expect(await screen.findByTestId('mobile-annual-pending-count')).toHaveTextContent('72');
    mock.onGet(countUrl).reply(200, { count: 73 });
    await act(() => client.invalidateQueries({ queryKey }));
    await waitFor(() =>
      expect(screen.getByTestId('mobile-annual-pending-count')).toHaveTextContent('73'),
    );
    mock.onGet(countUrl).reply(403);
    await act(() => client.invalidateQueries({ queryKey }));
    await waitFor(() => expect(screen.queryByTestId('mobile-annual-pending-count')).toBeNull());
    expect(screen.queryByTestId('admin-annual-pending-count')).toBeNull();
  });

  it('does not expose a cached total or fetch counts without admin access', () => {
    const client = new QueryClient();
    client.setQueryData(queryKey, 3);
    authority.roles = ['provider'];
    open('/admin/reviews', client);
    expect(screen.queryByTestId('admin-annual-pending-count')).toBeNull();
    expect(mock.history.get).toHaveLength(0);
  });
});
