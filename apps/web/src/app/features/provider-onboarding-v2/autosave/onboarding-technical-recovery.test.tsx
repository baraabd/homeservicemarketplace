import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../../lib/api';
import { providerQueryKeys } from '../../../../lib/provider/query-keys';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { OnboardingTaskScreen } from '../components/OnboardingTaskScreen';
import { ProviderOnboardingAutosaveProvider } from './ProviderOnboardingAutosaveProvider';

const PATCH = '/v1/me/provider/onboarding/steps/AVAILABILITY';
const DRAFT_URL = '/v1/me/provider/onboarding/draft';
const HOURS = {
  availability: [{ dayOfWeek: 1, startMinute: 540, endMinute: 1020 }],
  timezone: 'Asia/Damascus',
};
const DRAFT = {
  draftId: 'technical-draft',
  state: 'DRAFT',
  version: 3,
  editable: true,
  missing: [],
  lastSavedAt: null,
  data: {
    availability: [],
    timezone: 'Asia/Damascus',
    resolvedTimezone: {
      resolved: 'Asia/Damascus',
      display: { city: 'Damascus', offset: 'UTC+3' },
      needsConfirmation: false,
    },
  },
};
const DEFERRED = {
  id: 'deferral-hours',
  taskId: 'WORKING_HOURS',
  incidentId: 'incident-hours',
  createdAt: '2026-12-12T06:00:00Z',
  pendingData: HOURS,
};
const HUB = {
  status: 'DRAFT',
  tasks: [
    {
      id: 'WORKING_HOURS',
      group: 'PROFILE',
      status: 'AVAILABLE',
      title: 'Working hours',
      description: '',
    },
  ],
  progress: { complete: 0, total: 6 },
  nextAction: { kind: 'COMPLETE_TASK', taskId: 'WORKING_HOURS' },
};
let mock: MockAdapter;
let client: QueryClient;
beforeEach(() => {
  window.localStorage.setItem('hsm.lang', 'en');
  mock = new MockAdapter(api);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  mock.onGet(DRAFT_URL).reply(200, DRAFT);
  mock.onGet('/v1/me/provider/onboarding/hub').reply(200, HUB);
  mock.onGet(/\/onboarding\/review/).reply(200, { groups: [], canSubmit: false });
  mock.onPost('/v1/technical/incidents/report').reply(202, { id: 'incident-hours' });
});
afterEach(() => {
  mock.restore();
  client.clear();
  window.localStorage.clear();
});
function mount(initial: unknown = DRAFT) {
  client.setQueryData(providerQueryKeys.onboarding.draft(), initial);
  const router = createMemoryRouter(
    [
      {
        path: '/provider/onboarding',
        element: (
          <ProviderOnboardingAutosaveProvider>
            <Outlet />
          </ProviderOnboardingAutosaveProvider>
        ),
        children: [
          { index: true, element: <p>Tasks hub</p> },
          { path: ':taskId', element: <OnboardingTaskScreen /> },
        ],
      },
    ],
    { initialEntries: ['/provider/onboarding/WORKING_HOURS'] },
  );
  const rendered = render(
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <RouterProvider router={router} />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  return { router, ...rendered };
}
async function failHours() {
  fireEvent.click(await screen.findByTestId('day-toggle-1'));
  fireEvent.click(screen.getByTestId('apply-to-selected'));
  await screen.findByTestId('technical-recovery-WORKING_HOURS');
}

describe('working hours technical recovery', () => {
  it('retains the exact applied week before releasing navigation and restores it as deferred after reopening', async () => {
    mock
      .onPatch(PATCH)
      .reply(503, { error: { code: 'DEPENDENCY_UNAVAILABLE', requestId: 'hours-fault' } });
    const retained = { ...DRAFT, version: 4, deferredSteps: [DEFERRED] };
    mock.onPost('/v1/me/provider/onboarding/deferred-steps').reply(() => {
      mock.onGet(DRAFT_URL).reply(200, retained);
      return [200, retained];
    });
    const { router } = mount();
    await failHours();
    fireEvent.click(screen.getByRole('button', { name: 'Continue and complete later' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/provider/onboarding'));
    expect(
      JSON.parse(mock.history.post.find((r) => r.url?.endsWith('/deferred-steps'))!.data),
    ).toEqual({
      taskId: 'WORKING_HOURS',
      incidentId: 'incident-hours',
      version: 3,
      pendingData: HOURS,
    });
    expect(mock.history.patch).toHaveLength(1);
    await act(async () => {
      await router.navigate('/provider/onboarding/WORKING_HOURS');
    });
    expect(await screen.findByTestId('day-toggle-1')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('task-save-status')).toHaveAttribute('data-status', 'deferred');
    expect(screen.getByTestId('onboarding-deferred-steps')).toHaveTextContent('unapplied draft');
  });

  it('retries the retained draft through the serial writer with the current version and clears only a successful reminder', async () => {
    const retained = { ...DRAFT, version: 4, deferredSteps: [DEFERRED] };
    mock.onGet(DRAFT_URL).reply(200, retained);
    const fixed = {
      ...DRAFT,
      version: 5,
      deferredSteps: [],
      data: { ...DRAFT.data, availability: HOURS.availability },
    };
    mock.onPatch(PATCH).reply(200, fixed);
    mount(retained);
    fireEvent.click(await screen.findByTestId('retry-deferred-draft'));
    await waitFor(() => expect(screen.queryByTestId('onboarding-deferred-steps')).toBeNull());
    expect(JSON.parse(mock.history.patch[0].data)).toEqual({ ...HOURS, version: 4 });
    expect(screen.getByTestId('task-save-status')).toHaveAttribute('data-status', 'saved');
  });

  it('serializes the reminder with the draft writer and blocks edits while the command owns the version', async () => {
    mock.onPatch(PATCH).reply(503, { error: { code: 'DEPENDENCY_UNAVAILABLE' } });
    let release!: (response: [number, unknown]) => void;
    mock.onPost('/v1/me/provider/onboarding/deferred-steps').reply(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const { router } = mount();
    await failHours();
    fireEvent.click(screen.getByRole('button', { name: 'Continue and complete later' }));
    await waitFor(() =>
      expect(mock.history.post.some((r) => r.url?.endsWith('/deferred-steps'))).toBe(true),
    );
    expect(screen.getByTestId('apply-to-selected')).toBeDisabled();
    expect(screen.getByTestId('day-toggle-2')).toBeDisabled();
    expect(screen.getByTestId('task-back-to-tasks')).toBeDisabled();
    expect(mock.history.patch).toHaveLength(1);
    await act(async () => {
      release([200, { ...DRAFT, version: 4, deferredSteps: [DEFERRED] }]);
    });
    await waitFor(() => expect(router.state.location.pathname).toBe('/provider/onboarding'));
  });

  it('retains the week and navigation guard if the reminder cannot be persisted', async () => {
    mock.onPatch(PATCH).reply(503, { error: { code: 'DEPENDENCY_UNAVAILABLE' } });
    mock.onPost('/v1/me/provider/onboarding/deferred-steps').reply(503);
    const { router } = mount();
    await failHours();
    fireEvent.click(screen.getByRole('button', { name: 'Continue and complete later' }));
    await screen.findByText(
      'We could not record the follow-up yet. Your values have not been deleted. Keep this page open and retry.',
    );
    expect(screen.getByTestId('day-toggle-1')).toHaveAttribute('aria-pressed', 'true');
    expect(router.state.location.pathname).toContain('WORKING_HOURS');
    fireEvent.click(screen.getByTestId('onboarding-v2-close'));
    await screen.findByTestId('onboarding-exit-blocked');
  });
});
