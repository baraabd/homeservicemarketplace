import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import type { TechnicalIncidentDetail } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { technicalKeys } from '../../../lib/technical/technical-api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { TechnicalMonitor } from './TechnicalMonitor';

const incident: TechnicalIncidentDetail = {
  id: 'incident-one',
  number: 12,
  title: 'Service failure',
  code: 'DEPENDENCY_UNAVAILABLE',
  route: '/v1/media/presigned-url',
  status: 'OPEN',
  priority: 'CRITICAL',
  occurrenceCount: 4,
  firstSeenAt: '2026-12-12T05:00:00Z',
  lastSeenAt: '2026-12-12T05:10:00Z',
  resolvedAt: null,
  assignee: null,
  version: 1,
  occurrences: [
    {
      id: 'occurrence-one',
      source: 'SERVER',
      application: 'SEEKER',
      statusCode: 503,
      requestId: 'request-safe',
      operation: 'portfolio_upload',
      onboardingStep: 'PORTFOLIO',
      release: null,
      diagnosticCode: 'MEDIA_STORAGE_ACCESS_DENIED',
      createdAt: '2026-12-12T05:10:00Z',
    },
  ],
  timeline: [
    {
      id: 'event-one',
      action: 'CREATED',
      actor: null,
      status: 'OPEN',
      priority: 'CRITICAL',
      assignee: null,
      resolutionCode: null,
      note: null,
      createdAt: '2026-12-12T05:00:00Z',
    },
  ],
  hasMoreOccurrences: false,
  hasMoreEvents: false,
};
let client: QueryClient;
let mock: MockAdapter;
beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  mock = new MockAdapter(api);
  mock
    .onGet('/v1/technical/incidents/stats')
    .reply(200, { active: 3, critical: 1, unassigned: 2, resolved: 8, occurrencesLast24Hours: 9 });
  mock
    .onGet('/v1/technical/incidents')
    .reply(200, { items: [incident], total: 1, page: 1, pageSize: 20 });
  mock.onGet('/v1/technical/incidents/incident-one').reply(200, incident);
  mock.onGet('/v1/technical/incidents/assignees').reply(200, {
    items: [
      { id: 'tech-a', displayName: 'Responder A' },
      { id: 'tech-b', displayName: 'Responder B' },
    ],
  });
});
afterEach(() => {
  mock.restore();
  client.clear();
});

function show(id?: string, location = '/technical/incidents') {
  return render(
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[location]}>
          <TechnicalMonitor incidentId={id} basePath="/technical/incidents" />
        </MemoryRouter>
      </LanguageProvider>
    </QueryClientProvider>,
  );
}

describe('technical response console', () => {
  it('removes cached details and the open editor when the server withdraws technical access', async () => {
    window.localStorage.setItem('hsm.lang', 'en');
    show('incident-one');
    expect(await screen.findByText('request-safe')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Manage ticket' }));
    expect(screen.getByLabelText('Response note (no personal data or secrets)')).toBeVisible();
    mock.onGet('/v1/technical/incidents/incident-one').reply(403);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Access not authorized');
    expect(screen.queryByText('request-safe')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manage ticket' })).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('Response note (no personal data or secrets)'),
    ).not.toBeInTheDocument();
  });

  it('hides cached incidents and counters after a forbidden list refresh', async () => {
    window.localStorage.setItem('hsm.lang', 'en');
    show();
    expect(
      await screen.findByRole('link', { name: /Image upload or storage failure/u }),
    ).toBeVisible();
    mock.onGet('/v1/technical/incidents').reply(403);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Access not authorized');
    expect(
      screen.queryByRole('link', { name: /Image upload or storage failure/u }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Unassigned')).not.toBeInTheDocument();
  });

  it('rechecks access immediately after a response edit is refused', async () => {
    window.localStorage.setItem('hsm.lang', 'en');
    show('incident-one');
    await screen.findByText('request-safe');
    fireEvent.click(screen.getByRole('button', { name: 'Manage ticket' }));
    fireEvent.change(screen.getByLabelText('Response note (no personal data or secrets)'), {
      target: { value: 'Investigating the service failure.' },
    });
    mock.onPatch('/v1/technical/incidents/incident-one').reply(403);
    mock.onGet('/v1/technical/incidents/incident-one').reply(403);
    fireEvent.click(screen.getByRole('button', { name: 'Save response' }));
    expect(await screen.findByRole('heading', { name: 'Access not authorized' })).toBeVisible();
    expect(screen.queryByText('request-safe')).not.toBeInTheDocument();
  });

  it('shows distinct ticket statistics, occurrences and Arabic critical priority', async () => {
    window.localStorage.setItem('hsm.lang', 'ar');
    show();
    expect(await screen.findByText('تعطل حفظ أو رفع الصور')).toHaveAttribute(
      'href',
      '/technical/incidents/incident-one',
    );
    expect(screen.getByText('تكرر 4 مرة')).toBeInTheDocument();
    expect(within(screen.getByRole('article')).getByText('عاجلة جدًا')).toBeInTheDocument();
    expect(screen.getByText('9 ظهور خلال 24 ساعة')).toBeInTheDocument();
    expect(screen.queryByText('حسابات الفريق التقني')).toBeNull();
  });
  it('sends status and priority filters to the server and resets pagination', async () => {
    show();
    await screen.findByText('Image upload or storage failure');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'IN_PROGRESS' } });
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'HIGH' } });
    await waitFor(() =>
      expect(
        mock.history.get.some(
          (request) =>
            request.params?.status === 'IN_PROGRESS' &&
            request.params?.priority === 'HIGH' &&
            request.params?.page === 1,
        ),
      ).toBe(true),
    );
  });
  it('shows a safe storage reason without relying on private server paths', async () => {
    show('incident-one');
    expect(
      await screen.findByText(
        'Image storage permissions prevent saving. Check write access to the configured upload destination.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Application')).toBeInTheDocument();
    expect(screen.getByText('Customer app')).toBeInTheDocument();
    expect(screen.getByText('MEDIA_STORAGE_ACCESS_DENIED')).toBeInTheDocument();
  });
  it.each([
    ['AVAILABILITY', 'Working hours could not be saved'],
    ['PROFILE', 'Public profile could not be saved'],
  ])('names the failed server onboarding route %s in the ticket', async (step, title) => {
    mock.onGet('/v1/technical/incidents/incident-one').reply(200, {
      ...incident,
      route: `/v1/me/provider/onboarding/steps/${step}`,
    });
    show('incident-one');
    expect(await screen.findByRole('heading', { name: title })).toBeVisible();
  });
  it('stops pagination at the API boundary instead of wrapping to the first page', async () => {
    mock.onGet('/v1/technical/incidents').reply(200, {
      items: [incident],
      total: 25000,
      page: 1000,
      pageSize: 20,
    });
    show(undefined, '/technical/incidents?page=1000');
    await screen.findByText('Image upload or storage failure');
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeEnabled();
  });
  it('preserves a note without overwriting another responder assignment after a version update', async () => {
    show('incident-one');
    fireEvent.click(await screen.findByRole('button', { name: 'Manage ticket' }));
    fireEvent.change(screen.getByLabelText('Response note (no personal data or secrets)'), {
      target: { value: 'Retried the upload after storage recovery.' },
    });
    const updated = {
      ...incident,
      version: 2,
      assignee: { id: 'tech-b', displayName: 'Responder B' },
      priority: 'HIGH' as const,
      status: 'IN_PROGRESS' as const,
    };
    act(() => {
      client.setQueryData(technicalKeys.detail(incident.id), updated);
    });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save response' })).toBeDisabled(),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'I reviewed the update; use current version' }),
    );
    expect(screen.getByLabelText('Assigned responder')).toHaveValue('tech-b');
    expect(screen.getByLabelText('New priority')).toHaveValue('HIGH');
    mock.onPatch('/v1/technical/incidents/incident-one').reply(200, { ...updated, version: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Save response' }));
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(JSON.parse(mock.history.patch[0].data)).toEqual({
      expectedVersion: 2,
      note: 'Retried the upload after storage recovery.',
    });
  });
  it('requires an explicit resolution and preserves the note on a refused write', async () => {
    show('incident-one');
    fireEvent.click(await screen.findByRole('button', { name: 'Manage ticket' }));
    fireEvent.change(screen.getByLabelText('New status'), { target: { value: 'RESOLVED' } });
    expect(screen.getByLabelText('Resolution')).toBeRequired();
    fireEvent.change(screen.getByLabelText('Resolution'), {
      target: { value: 'CONFIGURATION_REPAIRED' },
    });
    fireEvent.change(screen.getByLabelText('Response note (no personal data or secrets)'), {
      target: { value: 'Corrected storage permissions.' },
    });
    mock.onPatch('/v1/technical/incidents/incident-one').reply(503);
    fireEvent.click(screen.getByRole('button', { name: 'Save response' }));
    await screen.findByText(
      'The update could not be saved. Your note is still here; please retry.',
    );
    expect(screen.getByLabelText('Response note (no personal data or secrets)')).toHaveValue(
      'Corrected storage permissions.',
    );
    expect(JSON.parse(mock.history.patch[0].data)).toMatchObject({
      expectedVersion: 1,
      status: 'RESOLVED',
      resolutionCode: 'CONFIGURATION_REPAIRED',
    });
  });
  it('surfaces stale or unavailable data without claiming zero incidents', async () => {
    mock.onGet('/v1/technical/incidents/stats').reply(503);
    mock.onGet('/v1/technical/incidents').reply(503);
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Some data could not refresh');
    expect(screen.queryByText('No matching tickets')).toBeNull();
  });
});
