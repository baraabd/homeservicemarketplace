import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import type {
  TechnicalIncidentListQuery,
  TechnicalIncidentSummary,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { TechnicalMonitor } from './TechnicalMonitor';

const basePath = '/technical/incidents';
const list = '/v1/technical/incidents';
const counts = { active: 21, critical: 0, unassigned: 21, resolved: 4, occurrencesLast24Hours: 9 };
const ticket: TechnicalIncidentSummary = {
  id: 'media',
  number: 12,
  title: 'Image upload',
  route: '/v1/media/presigned-url',
  code: 'DEPENDENCY_UNAVAILABLE',
  application: 'PROVIDER',
  priority: 'HIGH',
  status: 'OPEN',
  assignee: null,
  occurrenceCount: 2,
  firstSeenAt: '2026-12-12T05:00:00Z',
  lastSeenAt: '2026-12-12T05:10:00Z',
  resolvedAt: null,
  version: 1,
};

let client: QueryClient;
let mock: MockAdapter;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mock = new MockAdapter(api);
  mock.onGet(`${list}/stats`).reply(200, counts);
  mock.onGet(list).reply(({ params }) => {
    const { scope, page } = params as TechnicalIncidentListQuery;
    const total = scope ? counts[scope] : counts.active + counts.resolved;
    const item = scope === 'resolved' ? { ...ticket, status: 'RESOLVED' } : ticket;
    return [200, { page, pageSize: 20, total, items: total ? [item] : [] }];
  });
  mock.onGet(`${list}/media`).reply(200, {
    ...ticket,
    occurrences: [],
    timeline: [],
    hasMoreEvents: false,
    hasMoreOccurrences: false,
  });
});
afterEach(() => {
  mock.restore();
  client.clear();
});

function show(search = '') {
  const router = createMemoryRouter(
    [
      { path: basePath, element: <TechnicalMonitor basePath={basePath} /> },
      {
        path: `${basePath}/media`,
        element: <TechnicalMonitor basePath={basePath} incidentId="media" />,
      },
    ],
    { initialEntries: [basePath + search] },
  );
  render(
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <RouterProvider router={router} />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  return router;
}

function lastListQuery() {
  return mock.history.get.filter(({ url }) => url === list).at(-1)?.params;
}

describe('technical inbox statistics', () => {
  it.each([
    ['active', 'Active tickets', 21],
    ['critical', 'Critical active', 0],
    ['unassigned', 'Unassigned', 21],
    ['resolved', 'Resolved', 4],
  ])(
    'opens the full %s scope on page one even when existing filters conflict',
    async (scope, label, total) => {
      const router = show('?page=2&status=OPEN&priority=HIGH&search=media');
      const card = await screen.findByRole('button', { name: `${label} ${total}`, pressed: false });
      fireEvent.click(card);
      expect(await screen.findByRole('heading', { name: `${label} (${total})` })).toHaveFocus();
      expect(router.state.location.search).toBe(`?scope=${scope}`);
      expect(lastListQuery()).toEqual({ scope, page: 1, pageSize: 20 });
      expect(card).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByLabelText('Search tickets')).toHaveValue('');
      expect(screen.getByLabelText('Status')).toHaveValue('');
      expect(screen.getByLabelText('Priority')).toHaveValue('');
      if (total === 0) expect(screen.getByText('No matching tickets')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
      expect(await screen.findByRole('heading', { name: 'All tickets (25)' })).toBeVisible();
      expect(card).toHaveAttribute('aria-pressed', 'false');
      expect(router.state.location.search).toBe('');
    },
  );

  it('retains the chosen scope, compatible refinements and page across detail and history navigation', async () => {
    const router = show('?scope=unassigned');
    const card = await screen.findByRole('button', { name: 'Unassigned 21', pressed: true });
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'HIGH' } });
    await screen.findByRole('article');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    const article = await screen.findByRole('article');
    expect(within(article).getByText('Provider app')).toBeVisible();
    expect(lastListQuery()).toEqual({
      scope: 'unassigned',
      priority: 'HIGH',
      page: 2,
      pageSize: 20,
    });
    const search = router.state.location.search;
    expect(card).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(article).getByRole('link'));
    const back = await screen.findByRole('link', { name: 'Back to results' });
    expect(router.state.location.search).toBe('');
    expect(back).toHaveAttribute('href', basePath + search);
    fireEvent.click(back);
    expect(await screen.findByText('Page 2 · 21 tickets')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Resolved 4' }));
    expect(await screen.findByText('Page 1 · 4 tickets')).toBeVisible();
    await act(() => router.navigate(-1));
    expect(router.state.location.search).toBe(search);
    expect(screen.getByRole('button', { name: 'Unassigned 21', pressed: true })).toBeVisible();
    expect(screen.getByLabelText('Priority')).toHaveValue('HIGH');
  });

  it('drops conflicting presets and ignores unrecognized URL parameters', async () => {
    show('?scope=other');
    await screen.findByRole('article');
    expect(lastListQuery()).toEqual({ page: 1, pageSize: 20 });
    fireEvent.click(screen.getByRole('button', { name: 'Critical active 0' }));
    await screen.findByText('No matching tickets');
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'HIGH' } });
    await screen.findByRole('article');
    expect(lastListQuery()).toEqual({ priority: 'HIGH', page: 1, pageSize: 20 });
    fireEvent.click(screen.getByRole('button', { name: 'Resolved 4' }));
    await screen.findByText('Page 1 · 4 tickets');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'OPEN' } });
    await screen.findByRole('article');
    expect(lastListQuery()).toEqual({ status: 'OPEN', page: 1, pageSize: 20 });
  });

  it('localizes the latest application and clears a selected counter in Arabic', async () => {
    window.localStorage.setItem('hsm.lang', 'ar');
    const router = show('?scope=active');
    expect(await screen.findByText('تطبيق المهني')).toBeVisible();
    const stats = screen.getByRole('group', { name: 'إحصائيات الأعطال' });
    fireEvent.click(within(stats).getByRole('button', { name: 'تذاكر نشطة 21', pressed: true }));
    expect(await screen.findByRole('heading', { name: 'كل التذاكر (25)' })).toBeVisible();
    expect(router.state.location.search).toBe('');
  });
});
