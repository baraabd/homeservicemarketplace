import { StrictMode, useEffect, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '@homeservicemarketplace/contracts';
import { api } from '../lib/api';
import { AuthProvider, createAuthQueryClient, useAuth } from '../lib/auth-provider';
import { AUTH_BOUNDARY_KEY, invalidateAuthRequests } from '../lib/auth-session-boundary';
import { GuestOnly, RequireAuth } from '../lib/route-guards';
import { Root, useRootContext } from './Root';
import { intakeTestView, INTAKE_TEST_CATALOG } from './features/request-intake/testFixtures';
import {
  useRequestIntake,
  type RequestIntakeController,
  type RequestIntakeRecovery,
} from './features/request-intake/useRequestIntake';

const noticeState = vi.hoisted(() => ({ mode: 'ready' as 'ready' | 'pending' | 'failed' }));
vi.mock('./features/request-intake/RequestRecoveryNotice', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('./features/request-intake/RequestRecoveryNotice')>();
  return {
    default: function Notice(props: Parameters<typeof original.default>[0]) {
      if (noticeState.mode === 'pending') throw new Promise(() => undefined);
      if (noticeState.mode === 'failed') throw new Error('Synthetic recovery chunk failure');
      return <original.default {...props} />;
    },
  };
});

vi.mock('../lib/realtime/use-realtime-socket', () => ({ useRealtimeSocket: () => undefined }));
vi.mock('../lib/realtime/notification-arrival-watcher', () => ({
  useNotificationArrivalWatcher: () => undefined,
}));
vi.mock('../lib/technical/technical-monitoring', () => ({
  attachTechnicalMonitoring: () => () => undefined,
}));
vi.mock('./context/EcosystemContext', () => ({
  EcosystemProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('./components/ui/sonner', () => ({ Toaster: () => null }));
vi.mock('./components/ds/Snackbar', () => ({ Snackbar: () => null }));
// Keep the real intake hook and its transport under the real Root/AuthProvider
// lifetime. The probe removes unrelated map/media UI from this identity test.
// Import the real hook with the suite so its source transformation isn't
// charged to a user interaction while the first lazy wizard mounts.
vi.mock('./components/wizard/JobWizardModal', () => {
  return {
    JobWizardModal: function WizardProbe({
      categoryId,
      isOpen,
      ownerId,
      recovery,
      onSessionExpired,
      onRecoveryConsumed,
      onClose,
    }: {
      categoryId: string | null;
      isOpen: boolean;
      ownerId: string;
      recovery?: RequestIntakeRecovery | null;
      onSessionExpired: (recovery: RequestIntakeRecovery) => void;
      onRecoveryConsumed: () => void;
      onClose: () => void;
    }) {
      const intake = useRequestIntake({
        categoryId,
        categorySlug: 'plumbing',
        initialDescription: '',
        enabled: isOpen,
        ownerId,
        recovery,
        onSessionExpired,
        onRecoveryConsumed,
      });
      useEffect(() => {
        currentIntake = intake;
      });
      if (!isOpen) return null;
      return (
        <section data-testid="intake-form">
          <input
            aria-label="Private description"
            value={intake.description}
            onChange={(event) => intake.changeDescription(event.target.value)}
          />
          <output data-testid="answer">{String(intake.answers['fixture.location'] ?? '')}</output>
          <output data-testid="save-state">{intake.error ?? intake.saveState}</output>
          <button onClick={() => void intake.retrySession()}>Check session and save edits</button>
          <button
            onClick={() => {
              intake.reset();
              onClose();
            }}
          >
            Close request
          </button>
        </section>
      );
    },
  };
});

const INTAKES = '/v1/me/request-intakes';
const DRAFT = `${INTAKES}/intake-owned`;
const OWNER: MeResponse = {
  id: 'request-owner-a',
  email: 'request-owner-a@example.test',
  firstName: 'Request',
  lastName: 'Owner',
  status: 'ACTIVE',
  emailVerifiedAt: '2026-12-01T00:00:00.000Z',
  mfaEnabled: false,
  roles: ['customer'],
};
const OTHER: MeResponse = { ...OWNER, id: 'request-owner-b', email: 'other@example.test' };
let currentAuth: ReturnType<typeof useAuth>;
let currentIntake: RequestIntakeController;
let mock: MockAdapter;
let client: ReturnType<typeof createAuthQueryClient>;
let router: ReturnType<typeof createMemoryRouter>;
let serverIdentity: MeResponse | null;

function AuthProbe() {
  const auth = useAuth();
  useEffect(() => {
    currentAuth = auth;
  }, [auth]);
  return <output data-testid="identity">{auth.user?.id ?? 'guest'}</output>;
}
function HomeProbe() {
  const { openWizard } = useRootContext();
  return <button onClick={() => openWizard('Plumbing', 'cat-plumbing')}>Open new request</button>;
}
function mountApp() {
  router = createMemoryRouter(
    [
      {
        Component: Root,
        children: [
          {
            Component: RequireAuth,
            children: [{ path: '/home', Component: HomeProbe }],
          },
          {
            Component: GuestOnly,
            children: [{ path: '/login', element: <h1>Sign in</h1> }],
          },
        ],
      },
    ],
    { initialEntries: ['/home'] },
  );
  render(
    <StrictMode>
      <AuthProvider client={client}>
        <AuthProbe />
        <RouterProvider router={router} />
      </AuthProvider>
    </StrictMode>,
  );
}
async function signIn(owner = OWNER) {
  serverIdentity = owner;
  await act(async () => {
    await currentAuth.verifyOtp('synthetic-challenge', '123456');
  });
  await screen.findByRole('button', { name: 'Open new request' });
  expect(screen.getByTestId('identity')).toHaveTextContent(owner.id);
}
async function expireWhileSaving() {
  mountApp();
  fireEvent.click(await screen.findByRole('button', { name: 'Open new request' }));
  await screen.findByTestId('intake-form');
  await waitFor(() => expect(currentIntake.template).toBeDefined());
  act(() => currentIntake.changeWorkType('repair'));
  await act(async () => {
    await currentIntake.start();
  });
  act(() => {
    currentIntake.answer('fixture.location', 'unknown');
    currentIntake.changeDescription('Private answer dispatched before expiry');
  });
  let releasePatch!: () => void;
  mock
    .onPatch(DRAFT)
    .replyOnce(() => new Promise((resolve) => (releasePatch = () => resolve([401, {}]))));
  let saving!: Promise<boolean>;
  act(() => {
    saving = currentIntake.flush();
  });
  await waitFor(() => expect(mock.history.patch).toHaveLength(1));
  // This later edit must win over the same field in the dispatched patch.
  act(() => currentIntake.changeDescription('Private newer answer while saving'));
  serverIdentity = null;
  await act(async () => {
    releasePatch();
    await saving;
  });
  await screen.findByRole('heading', { name: 'Sign in' });
  expect(screen.getByTestId('identity')).toHaveTextContent('guest');
  expect(screen.queryByTestId('intake-form')).toBeNull();
  expect(screen.queryByDisplayValue(/Private/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Resume unfinished request' })).toBeNull();
  expect(client.getQueryData(['seeker', 'intakes', 'detail', 'intake-owned'])).toBeUndefined();
}

beforeEach(() => {
  noticeState.mode = 'ready';
  localStorage.clear();
  localStorage.setItem('hsm.lang', 'en');
  invalidateAuthRequests();
  document.cookie = 'hsm_csrf=synthetic-intake-recovery;path=/';
  client = createAuthQueryClient();
  serverIdentity = OWNER;
  mock = new MockAdapter(api);
  mock.onGet('/v1/auth/session').reply(() => [200, serverIdentity]);
  mock.onPost('/v1/auth/refresh').reply(401, {});
  mock.onPost('/v1/auth/verify-otp').reply(200, {});
  mock.onPost('/v1/auth/logout').reply(200, {});
  mock.onGet(`${INTAKES}/templates`).reply(200, INTAKE_TEST_CATALOG);
  mock.onGet(INTAKES).reply(200, { items: [] });
  mock.onPost(INTAKES).reply(201, intakeTestView());
  mock.onGet(DRAFT).reply(200, intakeTestView());
});
afterEach(() => {
  cleanup();
  router?.dispose();
  client.clear();
  mock.restore();
  document.cookie = 'hsm_csrf=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';
});

describe('Request intake recovery through the real authenticated layout lifetime', () => {
  it('retains the in-flight answer and newer edit after expiry, then requires explicit verified save', async () => {
    await expireWhileSaving();
    await signIn();
    expect(screen.queryByTestId('intake-form')).toBeNull();
    // The fallback and final notice share the Resume label. Wait for the
    // notice's own action before holding a reference to its Resume button.
    // The pending and failed cases below exercise the fallback separately.
    await screen.findByRole('button', { name: 'Discard unsaved edits' });
    const resume = screen.getByRole('button', { name: 'Resume unfinished request' });
    expect(mock.history.patch).toHaveLength(1);
    expect(mock.history.get.filter((request) => request.url === DRAFT)).toHaveLength(0);
    fireEvent.click(resume);
    expect(await screen.findByLabelText('Private description')).toHaveValue(
      'Private newer answer while saving',
    );
    expect(screen.getByTestId('answer')).toHaveTextContent('unknown');
    expect(screen.getByTestId('save-state')).toHaveTextContent('auth');
    expect(mock.history.patch).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Resume unfinished request' })).toBeNull();

    mock.onPatch(DRAFT).reply((request) => {
      const patch = JSON.parse(request.data);
      expect(patch).toEqual({
        expectedRevision: 1,
        description: 'Private newer answer while saving',
        answers: { 'fixture.location': 'unknown' },
      });
      expect(mock.history.get.filter((read) => read.url === DRAFT)).toHaveLength(1);
      return [200, intakeTestView({ ...patch, revision: 2 })];
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check session and save edits' }));
    await waitFor(() => expect(screen.getByTestId('save-state')).toHaveTextContent('saved'));
    expect(mock.history.patch).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Close request' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open new request' }));
    expect(screen.getByLabelText('Private description')).toHaveValue('');
    expect(screen.getByTestId('answer')).toBeEmptyDOMElement();
    expect(mock.history.patch).toHaveLength(2);
  });

  it('blocks both resume and fresh form entry after explicit customer revocation', async () => {
    await expireWhileSaving();
    await signIn({ ...OWNER, roles: ['provider'], customerRoleRevoked: true });
    expect(screen.queryByRole('button', { name: 'Resume unfinished request' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open new request' }));
    expect(screen.queryByTestId('intake-form')).toBeNull();
    expect(screen.queryByLabelText('Private description')).toBeNull();
    expect(mock.history.patch).toHaveLength(1);
    expect(mock.history.get.filter((request) => request.url === DRAFT)).toHaveLength(0);
  });

  it('allows shared accounts without an explicit revocation to open a request', async () => {
    serverIdentity = { ...OWNER, roles: ['provider'] };
    mountApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Open new request' }));
    expect(await screen.findByTestId('intake-form')).toBeVisible();
  });

  it('never restores a previous owner’s answers to a different verified account', async () => {
    await expireWhileSaving();
    await signIn(OTHER);
    expect(screen.queryByRole('button', { name: 'Resume unfinished request' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open new request' }));
    expect(await screen.findByLabelText('Private description')).toHaveValue('');
    expect(screen.getByTestId('answer')).toBeEmptyDOMElement();
    expect(mock.history.patch).toHaveLength(1);
    expect(mock.history.get.filter((request) => request.url === DRAFT)).toHaveLength(0);
    await act(async () => currentAuth.logout());
    await signIn(OWNER);
    expect(screen.queryByRole('button', { name: 'Resume unfinished request' })).toBeNull();
  });

  it('shows a revision conflict without replaying an ambiguously completed save', async () => {
    await expireWhileSaving();
    mock.onGet(DRAFT).reply(200, intakeTestView({ revision: 2 }));
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: 'Resume unfinished request' }));
    await screen.findByTestId('intake-form');
    fireEvent.click(screen.getByRole('button', { name: 'Check session and save edits' }));
    await waitFor(() => expect(screen.getByTestId('save-state')).toHaveTextContent('conflict'));
    expect(screen.getByLabelText('Private description')).toHaveValue(
      'Private newer answer while saving',
    );
    expect(screen.getByTestId('answer')).toHaveTextContent('unknown');
    expect(mock.history.patch).toHaveLength(1);
  });

  it.each(['logout', 'credentials-reset', 'storage'] as const)(
    'clears expiry recovery on %s before the same owner signs in again',
    async (boundary) => {
      await expireWhileSaving();
      await act(async () => {
        if (boundary === 'logout') await currentAuth.logout();
        else if (boundary === 'credentials-reset')
          window.dispatchEvent(new Event('auth:credentials-reset'));
        else window.dispatchEvent(new StorageEvent('storage', { key: AUTH_BOUNDARY_KEY }));
      });
      await signIn();
      expect(screen.queryByRole('button', { name: 'Resume unfinished request' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Open new request' }));
      expect(await screen.findByLabelText('Private description')).toHaveValue('');
      expect(mock.history.patch).toHaveLength(1);
    },
  );

  it('discards the retained edits without making a write or offering them again', async () => {
    await expireWhileSaving();
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: 'Discard unsaved edits' }));
    expect(screen.queryByRole('button', { name: 'Resume unfinished request' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open new request' }));
    expect(await screen.findByLabelText('Private description')).toHaveValue('');
    expect(mock.history.patch).toHaveLength(1);
  });

  it.each(['pending', 'failed'] as const)(
    'can explicitly resume without reloading when the notice is %s',
    async (mode) => {
      await expireWhileSaving();
      noticeState.mode = mode;
      const expectedRenderFailure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        // The fallback is inside the same authenticated owner gate as the
        // full notice. It restores from the already-loaded wizard chunk.
        expect(screen.queryByRole('button', { name: 'Resume unfinished request' })).toBeNull();
        await signIn();
        fireEvent.click(await screen.findByRole('button', { name: 'Resume unfinished request' }));
        expect(await screen.findByLabelText('Private description')).toHaveValue(
          'Private newer answer while saving',
        );
        expect(screen.getByTestId('save-state')).toHaveTextContent('auth');
        expect(screen.getByTestId('answer')).toHaveTextContent('unknown');
        expect(mock.history.patch).toHaveLength(1);
      } finally {
        expectedRenderFailure.mockRestore();
      }
    },
  );
});
