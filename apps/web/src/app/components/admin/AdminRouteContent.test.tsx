import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { AdminRouteContent } from './AdminRouteContent';
import { resolveAdminRoute } from './admin-routes';

const identity = vi.hoisted(() => ({ roles: ['admin'] }));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => ({ user: identity }) }));
vi.mock('../../features/technical-monitor/TechnicalMonitor', () => ({
  TechnicalMonitor: () => <p>Protected incident data</p>,
}));
vi.mock('../../features/technical-monitor/RealtimeDashboard', () => ({
  default: () => <p>Protected realtime monitoring</p>,
}));
vi.mock('../../features/technical-monitor/TechnicalAccounts', () => ({
  TechnicalAccounts: () => <p>Administrator team account settings</p>,
}));
beforeEach(() => {
  identity.roles = ['admin'];
  localStorage.setItem('hsm.lang', 'en');
});

// Component contract doubles only: the real-route browser gate separately
// checks the emitted chunk and the real authenticated API.
const charts = vi.hoisted(() => {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { ready, release, requested: false, failed: false };
});
vi.mock('./DashboardOverview', async () => {
  charts.requested = true;
  await charts.ready;
  return {
    DashboardOverview: () => {
      if (charts.failed) throw new Error('synthetic chart failure');
      return <p>Loaded charts</p>;
    },
  };
});
vi.mock('../../hooks/admin/useAdminProviders', () => ({
  useProviderCounts: () => ({ isSuccess: true, data: { pendingReview: 3 } }),
}));
vi.mock('../../features/admin-directory/components/UsersSection', () => ({
  UsersSection: () => <p>User directory</p>,
}));

function view(section: 'users' | 'dashboard') {
  return (
    <MemoryRouter>
      <LanguageProvider>
        <AdminRouteContent route={{ kind: 'section', section }} />
      </LanguageProvider>
    </MemoryRouter>
  );
}

describe('admin chart isolation', () => {
  it('does not request charts for users and keeps application statistics visible while charts load', async () => {
    const page = render(view('users'));
    expect(await screen.findByText('User directory')).toBeInTheDocument();
    expect(charts.requested).toBe(false);
    page.rerender(view('dashboard'));
    expect(screen.getByTestId('approval-count-pendingReview').closest('a')).toHaveAttribute(
      'href',
      '/admin/reviews',
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading the page');
    await act(async () => {
      charts.release();
      await charts.ready;
    });
    expect(await screen.findByText('Loaded charts')).toBeInTheDocument();
  });

  it.each(['en', 'ar'])(
    'keeps application statistics and localized recovery after chart failure (%s)',
    async (lang) => {
      localStorage.setItem('hsm.lang', lang);
      charts.failed = true;
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        render(view('dashboard'));
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        const retry = screen.getByRole('button', {
          name: lang === 'ar' ? 'إعادة تحميل الصفحة' : 'Reload page',
        });
        expect(retry).toBeEnabled();
        retry.focus();
        expect(retry).toHaveFocus();
        expect(screen.getByTestId('approval-count-pendingReview').closest('a')).toHaveAttribute(
          'href',
          '/admin/reviews',
        );
        expect(document.documentElement.dir).toBe(lang === 'ar' ? 'rtl' : 'ltr');
      } finally {
        charts.failed = false;
        error.mockRestore();
      }
    },
  );
});

describe('technical monitor authorization inside the admin shell', () => {
  function showPath(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <LanguageProvider>
          <AdminRouteContent route={resolveAdminRoute(path)} />
        </LanguageProvider>
      </MemoryRouter>,
    );
  }

  it.each(['/admin/technical-errors', '/admin/technical-errors/incident-one'])(
    'does not mount protected incident data for administrator-only access to %s',
    (path) => {
      showPath(path);
      expect(screen.getByRole('alert')).toHaveTextContent('Access not authorized');
      expect(screen.queryByText('Protected incident data')).not.toBeInTheDocument();
      expect(screen.queryByText('Administrator team account settings')).not.toBeInTheDocument();
    },
  );

  it('requires an explicit technical role before the monitoring dashboard is mounted', async () => {
    const page = showPath('/admin/realtime');
    expect(screen.getByRole('alert')).toHaveTextContent('Access not authorized');
    expect(screen.queryByText('Protected realtime monitoring')).toBeNull();
    page.unmount();
    identity.roles = ['admin', 'technical'];
    showPath('/admin/realtime');
    expect(await screen.findByText('Protected realtime monitoring')).toBeVisible();
  });

  it('lets a dual-role administrator open incidents', async () => {
    identity.roles = ['admin', 'technical'];
    showPath('/admin/technical-errors');
    expect(await screen.findByText('Protected incident data')).toBeVisible();
  });

  it('keeps team account management available in administrator settings without incidents', async () => {
    showPath('/admin/settings/technical-team');
    expect(await screen.findByText('Administrator team account settings')).toBeVisible();
    expect(screen.queryByText('Protected incident data')).not.toBeInTheDocument();
  });
});
