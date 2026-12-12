import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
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

beforeEach(() => {
  authority.roles = ['admin'];
  window.localStorage.setItem('hsm.lang', 'en');
});
afterEach(() => vi.restoreAllMocks());

describe('Admin navigation scroll and focus', () => {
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
    expect(screen.getByTestId('admin-technical-active-count')).toHaveTextContent('7');
    expect(screen.getByText('3 critical technical incidents need attention')).toBeVisible();
    authority.roles = ['admin'];
    page.rerender(<AdminDashboard />);
    expect(client.getQueryData(technicalKeys.stats)).toBeDefined();
    expect(screen.queryByTestId('admin-technical-active-count')).toBeNull();
    expect(screen.queryByText('3 critical technical incidents need attention')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Review incidents' })).toBeNull();
    expect(screen.getByTestId('nav-technical-errors')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    expect(screen.getByTestId('mobile-nav-technical-errors')).toBeVisible();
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
    const mock = new MockAdapter(api);
    mock.onGet('/v1/technical/incidents/stats').reply(403);
    try {
      open('/admin/reviews', client);
      expect(screen.getByTestId('admin-technical-active-count')).toHaveTextContent('7');
      await act(async () => {
        await client.refetchQueries({ queryKey: technicalKeys.stats });
      });
      expect(mock.history.get).toHaveLength(1);
      expect(client.getQueryData(technicalKeys.stats)).toBeDefined();
      await waitFor(() => expect(screen.queryByTestId('admin-technical-active-count')).toBeNull());
      expect(screen.queryByRole('link', { name: 'Review incidents' })).toBeNull();
      expect(screen.queryByText('3 critical technical incidents need attention')).toBeNull();
      expect(screen.getByTestId('nav-technical-errors')).toBeVisible();
    } finally {
      mock.restore();
    }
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
