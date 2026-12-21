import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api } from '../../../../lib/api';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { AdminProviderCenter } from '../AdminProviderCenter';

const sections = ['providers', 'reviews', 'identity-cases', 'work-area-changes'] as const;
const provider = {
  id: 'p1',
  displayName: 'Ada Provider',
  status: 'DRAFT',
  availableActions: ['approve', 'reject'],
  passwordHash: 'SECRET_HASH',
  mfaSecret: 'SECRET_TOKEN',
};
const empty = { items: [], nextCursor: null };
let mock: MockAdapter;

function renderCenter(entry: string, lang = 'en') {
  localStorage.setItem('hsm.lang', lang);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <Routes>
            {sections.map((section) => (
              <Route
                key={section}
                path={`/admin/${section}`}
                element={<AdminProviderCenter section={section} />}
              />
            ))}
          </Routes>
        </LanguageProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  mock = new MockAdapter(api);
});
afterEach(() => mock.restore());

describe('Provider management', () => {
  it.each(['en', 'ar'])(
    'keeps the filtered page and reuses the directory for activity in %s',
    async (lang) => {
      mock.onGet('/v1/admin/providers').reply(200, { ...empty, items: [provider] });
      const entry = '/admin/providers?query=Ada&status=DRAFT&cursor=p50';
      renderCenter(entry, lang);
      const nav = screen.getByRole('navigation', {
        name: lang === 'ar' ? 'إدارة المهنيين' : 'Provider management',
      });
      expect(nav).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      expect(within(nav).getAllByRole('link')).toHaveLength(5);
      const row = await screen.findByTestId('provider-row-p1');
      // A legacy action or sensitive field in the response must never become a list control.
      expect(within(row).queryByRole('button')).toBeNull();
      expect(row).not.toHaveTextContent(/SECRET_HASH|SECRET_TOKEN/);
      const overview = screen.getByTestId('section-nav-providers');
      const activity = screen.getByTestId('section-nav-activity');
      expect(overview).toHaveAttribute('aria-current', 'page');
      fireEvent.click(activity);
      expect(activity).toHaveAttribute('aria-current', 'page');
      expect(overview).not.toHaveAttribute('aria-current');
      expect(overview).toHaveAttribute('href', entry);
      const link = within(row).getByRole('link');
      const target = new URL(link.getAttribute('href')!, 'https://example.com');
      expect(target.pathname).toBe('/admin/providers/p1');
      expect(target.searchParams.get('tab')).toBe('activity');
      expect(target.searchParams.get('returnTo')).toBe(`${entry}&view=activity`);
      fireEvent.click(overview);
      expect(screen.getByRole('searchbox')).toHaveValue('Ada');
      expect(mock.history.get).toHaveLength(1);
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it('resets filters without losing the activity view', async () => {
    mock.onGet('/v1/admin/providers').reply(200, { ...empty, items: [provider] });
    renderCenter('/admin/providers?query=Ada&view=activity&cursor=p1');
    await screen.findByText('Ada Provider');
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() =>
      expect(mock.history.get.at(-1)?.params).toEqual({
        status: 'ALL',
        sort: 'UPDATED_NEWEST',
        limit: 50,
      }),
    );
    expect(screen.getByTestId('section-nav-activity')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('only loads the active queue and keeps application and identity decisions separate', async () => {
    mock.onGet('/v1/admin/providers').reply(200, empty);
    mock.onGet('/v1/admin/verification/cases').reply(403);
    mock.onGet('/v1/admin/provider-work-area-changes').reply(200, empty);
    renderCenter('/admin/reviews?query=Ada&assignment=MINE');
    await screen.findByText('No requests match these filters.');
    expect(mock.history.get).toHaveLength(1);
    expect(mock.history.get[0].params).toMatchObject({
      query: 'Ada',
      assignment: 'MINE',
      status: 'PENDING_REVIEW',
    });
    fireEvent.click(screen.getByTestId('section-nav-identity-cases'));
    expect(await screen.findByTestId('queue-error')).toHaveAttribute('role', 'alert');
    expect(screen.queryByTestId('queue-empty')).toBeNull();
    expect(mock.history.get[1].params).toEqual({});
    fireEvent.click(screen.getByTestId('section-nav-work-area-changes'));
    await screen.findByTestId('admin-work-area-requests');
    await waitFor(() =>
      expect(mock.history.get.map(({ url }) => url)).toEqual([
        '/v1/admin/providers',
        '/v1/admin/verification/cases',
        '/v1/admin/provider-work-area-changes',
      ]),
    );
    expect(mock.history.post).toHaveLength(0);
  });
});
