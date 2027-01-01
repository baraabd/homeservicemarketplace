import { useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLocation,
  useOutletContext,
  useParams,
} from 'react-router';

const state = vi.hoisted(() => ({
  auth: {
    isAuthenticated: false,
    isLoading: false,
    user: null as { id: string; roles: string[]; email: string } | null,
  },
  imports: {
    admin: 0,
    denial: 0,
    home: 0,
    provider: 0,
    onboarding: 0,
    verification: 0,
    auth: 0,
    forgot: 0,
    reset: 0,
    disputes: 0,
  },
  coordinatorMounts: 0,
  coordinatorUnmounts: 0,
}));

vi.mock('../lib/auth-provider', () => ({ useAuth: () => state.auth }));
vi.mock('./Root', () => ({
  Root: () => (
    <main data-testid="root-shell">
      <Outlet context={{ marker: 'root-context' }} />
    </main>
  ),
}));
vi.mock('./pages/AppSelector', () => ({ AppSelector: () => <h1>App selector</h1> }));
vi.mock('./pages/AuthPages', () => {
  state.imports.auth++;
  function AuthPage() {
    const location = useLocation();
    return <h1>Login {(location.state as { returnTo?: string } | null)?.returnTo}</h1>;
  }
  return {
    LoginPage: AuthPage,
    SignUpPage: AuthPage,
  };
});
vi.mock('./pages/ForgotPasswordPage', () => {
  state.imports.forgot++;
  return { default: () => <h1>Forgot password</h1> };
});
vi.mock('./pages/ResetPasswordPage', () => {
  state.imports.reset++;
  return { default: () => <h1>Reset password</h1> };
});
vi.mock('./pages/AdminPage', () => {
  state.imports.admin++;
  return { AdminPage: () => <h1>Admin workspace</h1> };
});
vi.mock('./components/admin/AdminAccessRequired', async (importOriginal) => {
  state.imports.denial++;
  return importOriginal();
});
vi.mock('./pages/HomePage', () => {
  state.imports.home++;
  return {
    HomePage: function HomeProbe() {
      const [draft, setDraft] = useState('');
      const { marker } = useOutletContext<{ marker: string }>();
      const location = useLocation();
      return (
        <>
          <h1>Seeker workspace {location.pathname}</h1>
          <p>{marker}</p>
          <input
            aria-label="Seeker draft"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        </>
      );
    },
  };
});
vi.mock('./pages/ProviderPage', () => {
  state.imports.provider++;
  return { ProviderPage: () => <h1>Provider workspace</h1> };
});
vi.mock('./pages/DisputesPage', () => {
  state.imports.disputes++;
  return { DisputesPage: () => <h1>Disputes workspace</h1> };
});
vi.mock('./pages/ProviderOnboardingPage', () => {
  state.imports.onboarding++;
  function LayoutProbe() {
    const [queued, setQueued] = useState('');
    useEffect(() => {
      state.coordinatorMounts++;
      return () => {
        state.coordinatorUnmounts++;
      };
    }, []);
    return (
      <>
        <input
          aria-label="Queued onboarding edit"
          value={queued}
          onChange={(event) => setQueued(event.target.value)}
        />
        <Outlet context={{ queued }} />
      </>
    );
  }
  function TaskProbe() {
    const { taskId } = useParams();
    const { queued } = useOutletContext<{ queued: string }>();
    return (
      <>
        <h1>Onboarding {taskId ?? 'hub'}</h1>
        <p data-testid="pending-edit">{queued}</p>
      </>
    );
  }
  return {
    ProviderOnboardingLayout: LayoutProbe,
    ProviderOnboardingHubPage: TaskProbe,
    ProviderOnboardingTaskPage: TaskProbe,
  };
});
vi.mock('./pages/ProviderVerificationPage', () => {
  state.imports.verification++;
  return { ProviderVerificationPage: () => <h1>Identity verification</h1> };
});

import { router as applicationRouter } from './routes';

// Exercise the real route table while page probes isolate route lifecycle from
// API/domain behavior. The autosave coordinator has its own real queue tests.
// Use one router entry in Vitest so CJS hooks and native-ESM /dom contexts are
// not mixed. App.router.test separately covers the application's /dom wiring.
applicationRouter.dispose();
const routers: ReturnType<typeof createMemoryRouter>[] = [];
function renderRoute(path: string) {
  const router = createMemoryRouter(applicationRouter.routes, { initialEntries: [path] });
  routers.push(router);
  render(<RouterProvider router={router} />);
  return router;
}
function signIn(id: string, roles: string[]) {
  state.auth = {
    isAuthenticated: true,
    isLoading: false,
    user: { id, roles, email: `${id}@example.test` },
  };
}
beforeEach(() => {
  state.auth = { isAuthenticated: false, isLoading: false, user: null };
  state.coordinatorMounts = 0;
  state.coordinatorUnmounts = 0;
});
afterEach(() => {
  cleanup();
  for (const router of routers.splice(0)) router.dispose();
});

describe('actual route table with deferred pages', () => {
  it('loads no private experience for the selector, an anonymous visit, or an unauthorized admin visit', async () => {
    const router = renderRoute('/?utm_source=launch');
    expect(await screen.findByRole('heading', { name: 'App selector' })).toBeVisible();
    expect(router.state.location.search).toBe('?utm_source=launch');
    await act(async () => {
      await router.navigate('/select');
    });
    expect(await screen.findByRole('heading', { name: 'App selector' })).toBeVisible();
    expect(state.imports).toEqual({
      admin: 0,
      denial: 0,
      home: 0,
      provider: 0,
      onboarding: 0,
      verification: 0,
      auth: 0,
      forgot: 0,
      reset: 0,
      disputes: 0,
    });

    await act(async () => {
      await router.navigate('/admin/reviews?status=PENDING#queue');
    });
    expect(
      await screen.findByRole('heading', { name: 'Login /admin/reviews?status=PENDING#queue' }),
    ).toBeVisible();
    expect(state.imports.admin).toBe(0);
    expect(state.imports.denial).toBe(0);

    await act(async () => {
      await router.navigate('/home');
    });
    expect(await screen.findByRole('heading', { name: 'Login /home' })).toBeVisible();
    expect(state.imports.home).toBe(0);

    await act(async () => {
      await router.navigate('/provider/verification');
    });
    expect(
      await screen.findByRole('heading', { name: 'Login /provider/verification' }),
    ).toBeVisible();
    expect(state.imports.verification).toBe(0);
    expect(state.imports.onboarding).toBe(0);

    state.auth.isLoading = true;
    await act(async () => {
      await router.navigate('/admin?waiting-for-auth');
    });
    expect(state.imports.admin).toBe(0);
    expect(state.imports.denial).toBe(0);
    expect(
      screen.queryByRole('heading', { name: 'Admin access required' }),
    ).not.toBeInTheDocument();

    signIn('customer-a', ['customer']);
    await act(async () => {
      await router.navigate('/admin');
    });
    expect(await screen.findByRole('heading', { name: 'Admin access required' })).toBeVisible();
    expect(state.imports.admin).toBe(0);
    expect(state.imports.denial).toBe(1);

    signIn('admin-a', ['admin']);
    await act(async () => {
      await router.navigate('/select');
      await router.navigate('/admin');
    });
    expect(await screen.findByRole('heading', { name: 'Admin workspace' })).toBeVisible();
    expect(state.imports.admin).toBe(1);
    expect(state.imports.denial).toBe(1);
    expect(state.imports.provider).toBe(0);
    expect(state.imports.onboarding).toBe(0);
  });

  it('only loads password recovery when visiting its own route', async () => {
    expect(state.imports.forgot).toBe(0);
    renderRoute('/forgot-password');
    expect(await screen.findByRole('heading', { name: 'Forgot password' })).toBeVisible();
    expect(state.imports.forgot).toBe(1);
  });

  it('only loads the reset form on its own route, including a direct visit', async () => {
    expect(state.imports.reset).toBe(0);
    renderRoute('/reset-password?token=synthetic');
    expect(await screen.findByRole('heading', { name: 'Reset password' })).toBeVisible();
    expect(state.imports.reset).toBe(1);
  });

  it('preserves the seeker instance and forwarded root context across all four tabs', async () => {
    signIn('customer-a', ['customer']);
    const router = renderRoute('/home');
    const draft = await screen.findByRole('textbox', { name: 'Seeker draft' });
    fireEvent.change(draft, { target: { value: 'unfinished request' } });
    const shell = screen.getByTestId('root-shell');
    for (const path of ['/home/bookings', '/home/messages', '/home/profile', '/home']) {
      await act(async () => {
        await router.navigate(path);
      });
      expect(
        await screen.findByRole('heading', { name: `Seeker workspace ${path}` }),
      ).toBeVisible();
      expect(screen.getByRole('textbox', { name: 'Seeker draft' })).toBe(draft);
      expect(draft).toHaveValue('unfinished request');
      expect(screen.getByText('root-context')).toBeVisible();
      expect(screen.getByTestId('root-shell')).toBe(shell);
    }
    expect(state.imports.home).toBe(1);
  });

  it('keeps the onboarding coordinator and pending edit above hub/task navigation, then resets on identity change', async () => {
    signIn('provider-a', ['provider']);
    const verificationImports = state.imports.verification;
    const router = renderRoute('/provider/onboarding');
    expect(await screen.findByRole('heading', { name: 'Onboarding hub' })).toBeVisible();
    const draft = screen.getByRole('textbox', { name: 'Queued onboarding edit' });
    fireEvent.change(draft, { target: { value: 'waiting for server acknowledgement' } });
    for (const task of ['identity', 'services', 'hub']) {
      const path = task === 'hub' ? '/provider/onboarding' : `/provider/onboarding/${task}`;
      await act(async () => {
        await router.navigate(path);
      });
      expect(await screen.findByRole('heading', { name: `Onboarding ${task}` })).toBeVisible();
      expect(screen.getByRole('textbox', { name: 'Queued onboarding edit' })).toBe(draft);
      expect(screen.getByTestId('pending-edit')).toHaveTextContent(
        'waiting for server acknowledgement',
      );
      expect(state.coordinatorMounts).toBe(1);
      expect(state.coordinatorUnmounts).toBe(0);
    }

    signIn('provider-b', ['provider']);
    await act(async () => {
      await router.navigate('/provider/onboarding/identity');
    });
    expect(await screen.findByRole('heading', { name: 'Onboarding identity' })).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Queued onboarding edit' })).toHaveValue('');
    expect(screen.getByTestId('pending-edit')).toBeEmptyDOMElement();
    expect(state.coordinatorMounts).toBe(2);
    expect(state.coordinatorUnmounts).toBe(1);

    await act(async () => {
      await router.navigate('/provider/jobs');
    });
    expect(await screen.findByRole('heading', { name: 'Provider workspace' })).toBeVisible();
    expect(state.imports.provider).toBe(1);
    expect(state.coordinatorUnmounts).toBe(2);
    expect(state.imports.verification).toBe(verificationImports);
  });

  it('loads identity verification independently without mounting the onboarding coordinator', async () => {
    signIn('provider-a', ['provider']);
    const onboardingImports = state.imports.onboarding;
    renderRoute('/provider/verification');

    expect(await screen.findByRole('heading', { name: 'Identity verification' })).toBeVisible();
    expect(state.imports.verification).toBe(1);
    expect(state.imports.onboarding).toBe(onboardingImports);
    expect(state.coordinatorMounts).toBe(0);
    expect(screen.queryByRole('textbox', { name: 'Queued onboarding edit' })).toBeNull();
  });
});

it.each([
  '/home/requests',
  '/home/requests/r1',
  '/home/requests/r1/bids',
  '/home/requests/r1/bids/b2',
  '/home/bookings/b3',
])('preserves the protected customer destination on sign-in at %s', async (path) => {
  const router = renderRoute(path);
  expect(await screen.findByRole('heading', { name: 'Login ' + path })).toBeVisible();
  signIn('customer', ['customer']);
  await act(async () => {
    await router.navigate(path);
  });
  expect(await screen.findByRole('heading', { name: 'Seeker workspace ' + path })).toBeVisible();
});

it('runs auth guards on a web push landing and refuses untrusted destinations', async () => {
  const router = renderRoute('/open?path=%2Fhome%2Fmessages%2Fconv1');
  // A cold push opens a loader-only route. Wait for the real link validator
  // and contracts module before looking for the redirected login screen.
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(await screen.findByRole('heading', { name: 'Login /home/messages/conv1' })).toBeVisible();
  await act(async () => {
    await router.navigate('/open?path=%2Fprovider%2Fmessages%2Fconv2');
  });
  expect(
    await screen.findByRole('heading', { name: 'Login /provider/messages/conv2' }),
  ).toBeVisible();
  await act(async () => {
    await router.navigate('/open?path=https%3A%2F%2Fbad.example');
  });
  expect(await screen.findByRole('heading', { name: 'App selector' })).toBeVisible();
});
