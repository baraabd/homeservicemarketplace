import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { flushSync } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../../../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../../../lib/auth-provider';
import { recordVerifiedLogin } from '../../../../lib/auth-session-boundary';
import { getIntendedApp, setIntendedApp } from '../../../../lib/intended-app';
import { RequireAuth } from '../../../../lib/route-guards';
import { onboardingDraftFixture } from '../../../../test-support/provider-onboarding-fixtures';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { AppSelector } from '../../../pages/AppSelector';
import { OnboardingTaskScreen } from '../components/OnboardingTaskScreen';
import { ProviderStatusCentreScreen } from '../components/ProviderStatusCentreScreen';
import { EXIT_COPY } from '../copy/exit-copy';
import { ProviderOnboardingAutosaveProvider } from './ProviderOnboardingAutosaveProvider';

vi.mock('../../../../lib/realtime/use-realtime-socket', () => ({ useRealtimeSocket: vi.fn() }));
vi.mock('../../../../lib/realtime/notification-arrival-watcher', () => ({
  useNotificationArrivalWatcher: vi.fn(),
}));

const basics = '/provider/onboarding/BASICS_IDENTITY';
const identityUrl = '/v1/me/provider/onboarding/steps/IDENTITY';
const logoutUrl = '/v1/auth/logout';
let mock: MockAdapter;

beforeEach(() => {
  recordVerifiedLogin();
  setIntendedApp('provider');
  mock = new MockAdapter(api);
  mock.onGet('/v1/auth/session').reply(200, { id: 'provider-1', roles: ['provider'] });
  mock.onPost(logoutUrl).reply(204);
});

afterEach(() => {
  cleanup();
  mock.restore();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function openProvider(path: string, lang: 'ar' | 'en' = 'en') {
  const submitted = path !== basics;
  window.localStorage.setItem('hsm.lang', lang);
  const draft = onboardingDraftFixture(submitted ? { state: 'SUBMITTED', editable: false } : {});
  mock.onGet('/v1/me/provider/onboarding/draft').reply(200, draft);
  mock.onGet('/v1/me/provider/onboarding/hub').reply(200, {
    status: draft.state,
    progress: { complete: submitted ? 6 : 1, total: 6 },
    tasks: [
      { id: 'BASICS_IDENTITY', group: 'BASICS', status: 'AVAILABLE' },
      { id: 'REVIEW_SUBMISSION', group: 'REVIEW', status: 'COMPLETE' },
    ],
  });
  mock.onGet('/v1/me/provider/profile').reply(200, { profile: { status: 'PENDING_REVIEW' } });
  mock.onGet('/v1/me/provider/capabilities').reply(200, { allowed: [], capabilities: [] });
  mock.onGet('/v1/me/provider/onboarding/review').reply(200, {
    lifecycleState: draft.state,
    canWithdraw: submitted,
    terms: { version: 'v1', accepted: submitted },
    groups: [],
  });

  const client = createAuthQueryClient();
  const router = createMemoryRouter(
    [
      { path: '/select', element: <AppSelector /> },
      { path: '/login', element: <p>Login</p> },
      {
        element: <RequireAuth />,
        children: [
          { path: '/home', element: <p>Customer</p> },
          { path: '/provider/status', element: <ProviderStatusCentreScreen /> },
          {
            path: '/provider/onboarding',
            element: (
              <ProviderOnboardingAutosaveProvider>
                <Outlet />
              </ProviderOnboardingAutosaveProvider>
            ),
            children: [{ path: ':taskId', element: <OnboardingTaskScreen /> }],
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <AuthProvider client={client}>
      <LanguageProvider>
        <RouterProvider
          router={router}
          flushSync={(fn) => {
            flushSync(fn);
          }}
        />
      </LanguageProvider>
    </AuthProvider>,
  );
  return { client, router };
}

describe('provider sign-out', () => {
  it.each([
    ['/provider/onboarding/REVIEW_SUBMISSION#terms', 'review-submitted', 'en'],
    ['/provider/status', 'status-withdraw', 'ar'],
  ] as const)(
    'leaves %s for the app selector without withdrawing the application',
    async (path, id, lang) => {
      const { client, router } = openProvider(path, lang);
      await screen.findByTestId(id);
      fireEvent.click(screen.getByRole('button', { name: EXIT_COPY[lang].signOutHome }));
      const customer = await screen.findByTestId('app-signin-seeker');
      await waitFor(() =>
        expect(mock.history.post.map((request) => request.url)).toEqual([logoutUrl]),
      );
      expect(router.state.historyAction).toBe('REPLACE');
      expect(getIntendedApp()).toBeNull();
      expect(client.getQueryData(['auth', 'me'])).toBeNull();
      fireEvent.click(customer);
      await screen.findByText('Login');
      expect(router.state.location.state).toMatchObject({ returnTo: '/home' });
      expect(getIntendedApp()).toBe('seeker');
    },
  );

  it('saves the most recent keystroke before logging out once', async () => {
    const events: string[] = [];
    mock.onPatch(identityUrl).reply(() => {
      events.push('saved');
      return [200, onboardingDraftFixture({ version: 4 })];
    });
    mock.onPost(logoutUrl).reply(() => {
      events.push('signed out');
      return [204];
    });
    openProvider(basics);
    fireEvent.change(await screen.findByTestId('field-displayName'), { target: { value: 'Rami' } });
    const signOut = screen.getByTestId('onboarding-v2-sign-out');
    fireEvent.click(signOut);
    fireEvent.click(signOut);
    await screen.findByTestId('app-card-seeker');
    await waitFor(() => expect(events).toEqual(['saved', 'signed out']));
    expect(mock.history.patch[0]?.data).toContain('Rami');
  });

  it('keeps unsaved changes until the provider explicitly discards them', async () => {
    // A bare 500 represents an upstream failure with no server incident ID.
    const reportUrl = '/v1/technical/incidents/report';
    mock.onPost(reportUrl).reply(202);
    mock.onPatch(identityUrl).reply(500);
    openProvider(basics, 'ar');
    const field = await screen.findByTestId('field-displayName');
    fireEvent.change(field, { target: { value: 'رامي' } });
    fireEvent.click(screen.getByTestId('onboarding-v2-sign-out'));
    const discard = await screen.findByRole('button', { name: EXIT_COPY.ar.signOutUnsaved });
    // The alert takes focus in its post-render effect.
    await waitFor(() => expect(screen.getByTestId('onboarding-exit-blocked')).toHaveFocus());
    expect(field).toHaveValue('رامي');
    await waitFor(() =>
      expect(mock.history.post.map((request) => request.url)).toEqual([reportUrl]),
    );
    expect(JSON.parse(mock.history.post[0].data)).toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      route: identityUrl,
      statusCode: 500,
    });
    expect(mock.history.post[0].data).not.toContain('رامي');
    fireEvent.click(discard);
    await screen.findByTestId('app-card-seeker');
    await waitFor(() =>
      expect(mock.history.post.map((request) => request.url)).toEqual([reportUrl, logoutUrl]),
    );
  });
});
