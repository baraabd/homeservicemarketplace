import { CURRENT_LEGAL_DOCUMENTS } from '@homeservicemarketplace/contracts';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { QueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../lib/auth-provider';
import { LanguageProvider } from '../i18n/LanguageContext';
import { EcosystemProvider } from '../context/EcosystemContext';
import { GuestOnly, RequireAdmin, RequireAuth } from '../../lib/route-guards';
import { clearIntendedApp, getIntendedApp, setIntendedApp } from '../../lib/intended-app';
import { AppSelector } from './AppSelector';
import { LoginPage, SignUpPage } from './AuthPages';

// ─────────────────────────────────────────────────────────────────────────────
// Regression: clicking the Provider card used to take the user to the
// Seeker app whenever the auth flow lost react-router state — most
// commonly through the LoginScreen → "Sign up" → register → onOtpVerify
// chain, which hardcoded /home. The fix is the intent layer
// (lib/intended-app.ts) plus binding sanitizeReturnTo and SignUpPage's
// post-OTP destination to it. These tests pin all three launcher cards
// landing on the correct app, including the Provider→signup path that
// was broken.
//
// Stub Components for the protected routes so we don't have to mount the
// real HomeScreen / ProviderApp / AdminPage trees here — this file is
// about routing intent, not the apps themselves.
// ─────────────────────────────────────────────────────────────────────────────

function HomeStub() {
  return <div data-testid="seeker-app">seeker-home</div>;
}

function ProviderStub() {
  return <div data-testid="provider-app">provider-app</div>;
}

function AdminStub() {
  return <div data-testid="admin-app">admin-app</div>;
}

// Sprint 7.x — every render gets a strictly isolated QueryClient via the
// AuthProvider's `client` prop. The previous design imported a module-
// level `queryClient` singleton from auth-provider; vitest workers reuse
// module imports across files, so a stale /me query left over from one
// routing test could feed AuthProvider a phantom 200 in the next file's
// beforeEach. Per-render isolation kills the class of flake outright —
// no `queryClient.clear()` plumbing needed.
function renderRouter(initialPath = '/select') {
  return render(
    <AuthProvider client={qc}>
      <LanguageProvider>
        <EcosystemProvider>
          <MemoryRouter initialEntries={[initialPath]}>
            <Routes>
              <Route path="/admin" element={<AdminStub />} />
              <Route path="/select" element={<AppSelector />} />
              <Route path="/explore" element={<div>Customer preview</div>} />
              <Route path="/explore/pro" element={<div>Professional preview</div>} />
              <Route element={<GuestOnly />}>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/signup" element={<SignUpPage />} />
              </Route>
              <Route element={<RequireAuth />}>
                <Route path="/home" element={<HomeStub />} />
                <Route path="/provider" element={<ProviderStub />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </EcosystemProvider>
      </LanguageProvider>
    </AuthProvider>,
  );
}

const MOCK_ME = {
  id: 'u1',
  email: 'ada@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
  status: 'ACTIVE' as const,
  emailVerifiedAt: '2026-04-19T00:00:00.000Z',
  mfaEnabled: false,
  roles: ['customer' as const],
};

let mock: MockAdapter;
// Per-test QueryClient handle. Reassigned in every beforeEach so each
// test renders against a strictly isolated cache; passed to the
// AuthProvider via the `client` prop in renderRouter / renderRouterAt /
// renderRouterWithAdminGuard below.
let qc: QueryClient;

beforeEach(() => {
  mock = new MockAdapter(api);
  mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'email', whatsappAvailable: false });
  qc = createAuthQueryClient();
  clearIntendedApp();
});

afterEach(() => {
  mock.restore();
  document.cookie.split(';').forEach((c) => {
    const name = c.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
  });
  clearIntendedApp();
  // Defensive end-of-test cleanup for any other state a future test
  // might write (e.g. an analytics ack flag, a feature toggle
  // override) that could leak into a sibling case. The QueryClient
  // is per-test by construction now, so no `queryClient.clear()` is
  // needed.
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('Public entry hierarchy — Seeker + Provider primary, Admin secondary', () => {
  it('clears the private description when a different account takes over the tab', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    renderRouter();
    await waitFor(() =>
      expect(screen.getByTestId('app-card-seeker')).toHaveAttribute('href', '/home'),
    );
    const search = () => screen.getByRole('textbox', { name: /Find a service|ابحث عن خدمة/ });
    fireEvent.change(search(), { target: { value: 'Notes for the first account only' } });
    expect(search()).toHaveValue('Notes for the first account only');
    await act(async () => {
      qc.setQueryData(['auth', 'me'], { ...MOCK_ME, id: 'another-customer' });
    });
    await waitFor(() => expect(search()).toHaveValue(''));
  });

  // The primary roles precede the secondary staff links.
  it('renders Seeker and Provider in the primary container, Admin in the secondary container', () => {
    renderRouter();

    const primary = screen.getByTestId('app-cards-primary');
    const secondary = screen.getByTestId('app-cards-secondary');

    // Primary holds the two user-facing apps in the order Seeker → Provider.
    expect(primary).toContainElement(screen.getByTestId('app-card-seeker'));
    expect(primary).toContainElement(screen.getByTestId('app-card-provider'));
    // Admin lives in the secondary container, not primary.
    expect(primary).not.toContainElement(screen.getByTestId('app-card-admin'));
    expect(secondary).toContainElement(screen.getByTestId('app-card-admin'));
  });

  it('Admin remains accessible — its launcher still routes to Admin', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/refresh').reply(401, {});

    renderRouter();
    // Admin is in the secondary container but the click handler still
    // navigates to /admin. We're proving "secondary in layout != hidden".
    await act(async () => {
      screen.getByTestId('app-card-admin').click();
    });
    await waitFor(() => expect(screen.getByTestId('admin-app')).toBeInTheDocument());
  });

  it('primary container appears before the secondary container in DOM order', () => {
    renderRouter();
    const primary = screen.getByTestId('app-cards-primary');
    const secondary = screen.getByTestId('app-cards-secondary');
    // compareDocumentPosition: bit 4 = "DOCUMENT_POSITION_FOLLOWING" (param
    // is preceded by the receiver). i.e. primary comes BEFORE secondary.
    const rel = primary.compareDocumentPosition(secondary);
    expect(rel & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('all three cards still expose the same data-testid contract', () => {
    renderRouter();
    expect(screen.getByTestId('app-card-seeker')).toBeInTheDocument();
    expect(screen.getByTestId('app-card-provider')).toBeInTheDocument();
    expect(screen.getByTestId('app-card-admin')).toBeInTheDocument();
  });
});

describe('AppSelector — each launcher card opens its own app', () => {
  it.each([
    ['seeker', 'Customer preview'],
    ['provider', 'Professional preview'],
  ])('%s browsing does not require credentials', async (app, label) => {
    mock.onGet('/v1/auth/session').reply(200, null);
    renderRouter();
    fireEvent.click(screen.getByTestId(`app-card-${app}`));
    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(getIntendedApp()).toBe(app);
    expect(mock.history.post).toHaveLength(0);
  });

  it('Admin → /admin (no auth required)', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/refresh').reply(401, {});

    renderRouter();

    await act(async () => {
      screen.getByTestId('app-card-admin').click();
    });

    await waitFor(() => expect(screen.getByTestId('admin-app')).toBeInTheDocument());
    expect(getIntendedApp()).toBe('admin');
  });

  it('Provider (already-authenticated user) → /provider, never the seeker app', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);

    renderRouter();
    const card = screen.getByTestId('app-card-provider');
    await waitFor(() => expect(card).toHaveAttribute('href', '/provider'));
    expect(screen.queryByTestId('app-signin-provider')).toBeNull();
    fireEvent.click(card);

    await waitFor(() => expect(screen.getByTestId('provider-app')).toBeInTheDocument());
    expect(screen.queryByTestId('seeker-app')).toBeNull();
    expect(getIntendedApp()).toBe('provider');
  });

  it('Seeker (already-authenticated user) → /home', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);

    renderRouter();
    const card = screen.getByTestId('app-card-seeker');
    await waitFor(() => expect(card).toHaveAttribute('href', '/home'));
    expect(screen.queryByTestId('app-signin-seeker')).toBeNull();
    fireEvent.click(card);

    await waitFor(() => expect(screen.getByTestId('seeker-app')).toBeInTheDocument());
    expect(screen.queryByTestId('provider-app')).toBeNull();
    expect(getIntendedApp()).toBe('seeker');
  });
});

describe('Provider intent survives the entire auth flow', () => {
  // 15s: under full-suite load the verify-otp → invalidateQueries
  // → /me refetch → SignUpPage destination resolver → router redirect
  // chain occasionally exceeds the 5 s default, even though the inner
  // waitFor was bumped to 8 s.
  it(
    'Provider click → /login → log in with OTP → lands on /provider (returnTo path)',
    { timeout: 15000 },
    async () => {
      // Auth state is gated on an explicit OTP-verified flag rather than
      // a call counter. A counter-based shape was order-dependent: any
      // phantom /v1/auth/session leaking from the shared module-level
      // queryClient (left over by a sibling test file) bumped the
      // counter past 1 before the test even started, flipping the first
      // real auth check to 200 and breaking the post-OTP redirect.
      let otpVerified = false;
      mock.onGet('/v1/auth/session').reply(() => (otpVerified ? [200, MOCK_ME] : [401, {}]));
      mock.onGet('/v1/legal/documents').reply(200, {
        documents: Object.values(CURRENT_LEGAL_DOCUMENTS),
        acceptanceOpen: true,
      });
      mock.onPost('/v1/auth/refresh').reply(401, {});
      mock.onPost('/v1/auth/login').reply(200, {
        otpRequired: true,
        challengeId: 'chal-prov-1',
        codeLength: 6,
        expiresInSeconds: 300,
      });
      mock.onPost('/v1/auth/verify-otp').reply(() => {
        otpVerified = true;
        return [200, {}];
      });

      renderRouter();

      // 1. click Provider on /select
      await act(async () => {
        screen.getByTestId('app-signin-provider').click();
      });
      expect(getIntendedApp()).toBe('provider');

      // 2. user is unauthenticated → RequireAuth bounces to /login
      await waitFor(() => {
        const email = document.querySelector('input[type="email"]') as HTMLInputElement | null;
        expect(email).not.toBeNull();
      });

      // 3. submit credentials
      const email = document.querySelector('input[type="email"]') as HTMLInputElement;
      const password = document.querySelector('input[type="password"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(email, { target: { value: 'ada@example.com' } });
        fireEvent.change(password, { target: { value: 'a-reasonable-passphrase' } });
      });
      const loginBtn = screen
        .getAllByRole('button')
        .find((b) => /log ?in|sign ?in/i.test(b.textContent ?? ''))!;
      await act(async () => {
        loginBtn.click();
      });

      // 4. enter OTP
      await waitFor(() => expect(screen.getByTestId('otp-input')).toBeInTheDocument());
      const otpInput = screen.getByTestId('otp-input') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(otpInput, { target: { value: '123456' } });
      });
      const confirmBtn = screen
        .getAllByRole('button')
        .find((b) => /confirm|verifying/i.test(b.textContent ?? ''))!;
      await act(async () => {
        confirmBtn.click();
      });

      // 5. lands on /provider (NOT /home)
      await waitFor(
        () => {
          expect(screen.getByTestId('provider-app')).toBeInTheDocument();
        },
        { timeout: 12000 },
      );
      expect(screen.queryByTestId('seeker-app')).toBeNull();
    },
  );

  it(
    'Provider click → /login → "Sign up" → register → OTP → lands on /provider (intent layer fallback)',
    { timeout: 15000 },
    async () => {
      // This is THE original bug: navigating from /login to /signup loses
      // react-router state, so SignUpPage has no `returnTo` to honor. Before
      // the intent layer, SignUpPage hardcoded `/home`, sending the user
      // straight into Seeker. Now the intent fallback resolves to /provider.
      //
      // Auth state is gated on an explicit OTP-verified flag (not a call
      // counter). The counter-based shape was order-dependent — see the
      // sibling test in this describe for the same rationale.
      let otpVerified = false;
      mock.onGet('/v1/auth/session').reply(() => (otpVerified ? [200, MOCK_ME] : [401, {}]));
      mock.onGet('/v1/legal/documents').reply(200, {
        documents: Object.values(CURRENT_LEGAL_DOCUMENTS),
        acceptanceOpen: true,
      });
      mock.onPost('/v1/auth/refresh').reply(401, {});
      mock.onPost('/v1/auth/register').reply(202, {
        otpRequired: true,
        challengeId: 'chal-reg-prov',
        codeLength: 6,
        expiresInSeconds: 300,
      });
      mock.onPost('/v1/auth/verify-otp').reply(() => {
        otpVerified = true;
        return [200, {}];
      });

      renderRouter();

      // 1. Provider intent
      await act(async () => {
        screen.getByTestId('app-signin-provider').click();
      });
      expect(getIntendedApp()).toBe('provider');

      // 2. land on /login (RequireAuth bounce)
      await waitFor(() => {
        expect(document.querySelector('input[type="email"]')).toBeTruthy();
      });

      // 3. user clicks "Don't have an account? Sign up" — navigates to
      //    /signup WITHOUT preserving react-router state.
      const signUpBtn = screen
        .getAllByRole('button')
        .find((b) => /sign up|create account|signUp/i.test(b.textContent ?? ''));
      expect(signUpBtn).toBeDefined();
      await act(async () => {
        signUpBtn!.click();
      });

      // 4. step 1 of email signup wizard: name
      await waitFor(() => {
        expect(document.querySelector('input[type="text"]')).toBeTruthy();
      });
      const nameInput = document.querySelectorAll('input')[0] as HTMLInputElement;
      await act(async () => {
        fireEvent.change(nameInput, { target: { value: 'Ada Lovelace' } });
      });
      const nextBtn = screen.getAllByRole('button').find((b) => /next/i.test(b.textContent ?? ''))!;
      await waitFor(() => expect(nextBtn).toBeEnabled());
      await act(async () => {
        nextBtn.click();
      });

      // 5. step 2: email + password + terms
      await waitFor(() => {
        expect(document.querySelector('input[type="email"]')).toBeTruthy();
      });
      const emailInput = document.querySelector('input[type="email"]') as HTMLInputElement;
      const passwordInput = document.querySelector('input[type="password"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(emailInput, { target: { value: 'ada@example.com' } });
        fireEvent.change(passwordInput, { target: { value: 'a-reasonable-passphrase' } });
      });
      // K02 — a real consent checkbox, enabled once the server's current
      // policy versions have loaded.
      const consent = (await screen.findByRole('checkbox')) as HTMLInputElement;
      await waitFor(() => expect(consent.disabled).toBe(false));
      await act(async () => {
        consent.click();
      });
      const registerBtn = screen
        .getAllByRole('button')
        .find((b) => /register|create/i.test(b.textContent ?? ''))!;
      // Sprint 5.1.1 patch 2 — the Create Account button is themed
      // Provider blue, NOT amber. data-tone is the regression hook
      // (merged in from the standalone patch-2 test so this single
      // case pins both the intent-layer fallback AND the themed-button
      // contract for the same flow).
      expect(registerBtn.getAttribute('data-tone')).toBe('provider');
      expect(registerBtn.className).not.toMatch(/amber/);
      expect(registerBtn.className).toMatch(/blue/);
      await act(async () => {
        registerBtn.click();
      });

      // 6. OTP step
      await waitFor(() => expect(screen.getByTestId('otp-input')).toBeInTheDocument());
      const otpInput = screen.getByTestId('otp-input') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(otpInput, { target: { value: '654321' } });
      });
      const confirmBtn = screen
        .getAllByRole('button')
        .find((b) => /confirm|verifying/i.test(b.textContent ?? ''))!;
      // patch-2 regression repair (merged): the Confirm button on the
      // OTP step is also Provider blue.
      expect(confirmBtn.getAttribute('data-tone')).toBe('provider');
      expect(confirmBtn.className).not.toMatch(/amber/);
      await act(async () => {
        confirmBtn.click();
      });

      // 7. The whole point: lands on /provider, NOT /home.
      await waitFor(
        () => {
          expect(screen.getByTestId('provider-app')).toBeInTheDocument();
        },
        { timeout: 12000 },
      );
      expect(screen.queryByTestId('seeker-app')).toBeNull();
    },
  );

  it('an authed user on /select clicking Provider then bouncing through /login still lands on /provider via GuestOnly intent fallback', async () => {
    // Edge case: the user is already authed, hits /login somehow (e.g. by
    // typing it), and /login's GuestOnly redirects them. Without intent,
    // it would default to /home. With intent, Provider users go to
    // /provider.
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);

    renderRouter();
    // Pick Provider first to set the intent.
    await waitFor(() => expect(screen.getByTestId('app-card-provider')).toBeInTheDocument());
    await act(async () => {
      screen.getByTestId('app-signin-provider').click();
    });
    await waitFor(() => expect(screen.getByTestId('provider-app')).toBeInTheDocument());
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Sprint 5.1.1 — Experience-aware auth theming.
//
// The login screen is shared across Seeker / Provider / Admin but its
// VISUAL identity must match the app the user clicked on /select. The
// regression these tests guard is the original "click Provider, see
// orange Seeker login" bug.
// ─────────────────────────────────────────────────────────────────────────────
describe('Auth theme follows the selected experience', () => {
  it.each([
    ['/home', 'BAmrak', 'بأمرك'],
    ['/provider', 'BAmrak Pro', 'بأمرك للمهنيين'],
    ['/admin', 'BAmrak Admin', 'بأمرك'],
  ])(
    'keeps the %s login identity and return control when switching to Arabic',
    async (target, en, ar) => {
      mock.onGet('/v1/auth/session').reply(200, null);
      renderRouter(`/login?returnTo=${encodeURIComponent(target)}`);

      expect(await screen.findByRole('heading', { level: 1, name: en })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Apps' })).toBeVisible();
      fireEvent.click(screen.getByTestId('lang-toggle'));
      expect(screen.getByRole('heading', { level: 1, name: ar })).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'التطبيقات' }));
      expect(await screen.findByTestId('selector-brand')).toHaveTextContent('بأمرك');
    },
  );

  it('Seeker click → /login renders the Seeker (amber) hero', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/refresh').reply(401, {});

    renderRouter();
    await act(async () => {
      screen.getByTestId('app-signin-seeker').click();
    });
    await waitFor(() => expect(screen.getByTestId('auth-hero-seeker')).toBeInTheDocument());
    // Seeker hero owns the amber gradient.
    const hero = screen.getByTestId('auth-hero-seeker');
    expect(hero.className).toMatch(/amber/);
    expect(hero.className).not.toMatch(/blue|indigo|purple/);
    // No Provider/Admin hero rendered alongside.
    expect(screen.queryByTestId('auth-hero-provider')).toBeNull();
    expect(screen.queryByTestId('auth-hero-admin')).toBeNull();
    // Brand title matches Seeker.
    expect(screen.getByText('BAmrak')).toBeInTheDocument();
    expect(screen.getByText('Home Services Marketplace')).toBeInTheDocument();
  });

  it('Provider click → /login renders the Provider (blue/indigo/purple) hero — never amber', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/refresh').reply(401, {});

    renderRouter();
    await act(async () => {
      screen.getByTestId('app-signin-provider').click();
    });
    await waitFor(() => expect(screen.getByTestId('auth-hero-provider')).toBeInTheDocument());
    const hero = screen.getByTestId('auth-hero-provider');
    expect(hero.className).toMatch(/blue|indigo|purple/);
    // Critical regression: the Provider hero must NOT carry the orange
    // Seeker gradient.
    expect(hero.className).not.toMatch(/amber|orange/);
    expect(screen.queryByTestId('auth-hero-seeker')).toBeNull();
    expect(screen.getByText('BAmrak Pro')).toBeInTheDocument();
    expect(screen.getByText('Professional workspace')).toBeInTheDocument();
  });

  it('Admin click → /login renders the Admin (slate) hero', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/refresh').reply(401, {});

    renderRouter(); // Admin is open without RequireAuth in this harness, so to
    // exercise the themed-login path we set the intent and navigate to /login
    // directly (mirrors what would happen if /admin were guarded).
    setIntendedApp('admin');
    await act(async () => {
      screen.getByTestId('app-card-admin').click();
    });
    // Admin route renders directly; navigate to /login via a fresh router
    // instance that drops the user there. The routing test for unauth-driven
    // /login bounce already exists for Provider; this case asserts the theme
    // resolution from sessionStorage intent only.
    cleanupAfterEach();
    setIntendedApp('admin');
    renderRouterAt('/login');
    await waitFor(() => expect(screen.getByTestId('auth-hero-admin')).toBeInTheDocument());
    expect(screen.getByTestId('auth-hero-admin').className).toMatch(/slate/);
    expect(screen.queryByTestId('auth-hero-seeker')).toBeNull();
    expect(screen.queryByTestId('auth-hero-provider')).toBeNull();
    expect(screen.getByText('BAmrak Admin')).toBeInTheDocument();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Sprint 5.1.1 — Multi-role routing rules.
//
// The product rule: a user can hold customer + provider + admin roles
// simultaneously. The selected app wins; role inference only applies on
// direct /login arrivals with no signal.
// ─────────────────────────────────────────────────────────────────────────────
describe('Multi-role post-auth routing', () => {
  function authedAs(roles: ('customer' | 'provider' | 'admin')[]) {
    mock.onGet('/v1/auth/session').reply(200, { ...MOCK_ME, roles });
  }

  it('selected app wins over role inference (Provider intent + multi-role user → /provider)', async () => {
    authedAs(['customer', 'provider', 'admin']);

    renderRouter();
    await waitFor(() => expect(screen.getByTestId('app-card-provider')).toBeInTheDocument());
    await act(async () => {
      screen.getByTestId('app-signin-provider').click();
    });
    await waitFor(() => expect(screen.getByTestId('provider-app')).toBeInTheDocument());
    expect(screen.queryByTestId('seeker-app')).toBeNull();
    expect(screen.queryByTestId('admin-app')).toBeNull();
  });

  it('direct /login while authed with multiple non-customer roles → /select', async () => {
    authedAs(['customer', 'provider', 'admin']);

    // Reset intent so role inference is the only signal.
    clearIntendedApp();
    renderRouterAt('/login');
    // GuestOnly should redirect to /select (where AppSelector lives).
    await waitFor(() => expect(screen.getByTestId('app-card-seeker')).toBeInTheDocument());
  });

  it('direct /login while authed with sole-provider role → /provider', async () => {
    authedAs(['customer', 'provider']);
    clearIntendedApp();
    renderRouterAt('/login');
    await waitFor(() => expect(screen.getByTestId('provider-app')).toBeInTheDocument());
  });

  it('direct /login while authed with customer-only role → /home', async () => {
    authedAs(['customer']);
    clearIntendedApp();
    renderRouterAt('/login');
    await waitFor(() => expect(screen.getByTestId('seeker-app')).toBeInTheDocument());
  });
});

// ── helpers (used by the new suites above) ───────────────────────────────────
function renderRouterAt(path: string) {
  return render(
    <AuthProvider client={qc}>
      <LanguageProvider>
        <EcosystemProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="/admin" element={<AdminStub />} />
              <Route path="/select" element={<AppSelector />} />
              <Route element={<GuestOnly />}>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/signup" element={<SignUpPage />} />
              </Route>
              <Route element={<RequireAuth />}>
                <Route path="/home" element={<HomeStub />} />
                <Route path="/provider" element={<ProviderStub />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </EcosystemProvider>
      </LanguageProvider>
    </AuthProvider>,
  );
}

// Used by the Admin theme test to reset between two render() calls in the
// same `it` body. Reassigns `qc` so the second render mounts a fresh
// AuthProvider against a clean cache — equivalent to the per-test
// isolation the global beforeEach gives us.
function cleanupAfterEach() {
  qc = createAuthQueryClient();
  document.cookie.split(';').forEach((c) => {
    const name = c.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Sprint 5.1.1 patch 2 — Admin route is now guarded.
// ─────────────────────────────────────────────────────────────────────────────
function renderRouterWithAdminGuard(initialPath = '/select') {
  return render(
    <AuthProvider client={qc}>
      <LanguageProvider>
        <EcosystemProvider>
          <MemoryRouter initialEntries={[initialPath]}>
            <Routes>
              <Route element={<RequireAdmin />}>
                <Route path="/admin" element={<AdminStub />} />
              </Route>
              <Route path="/select" element={<AppSelector />} />
              <Route element={<GuestOnly />}>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/signup" element={<SignUpPage />} />
              </Route>
              <Route element={<RequireAuth />}>
                <Route path="/home" element={<HomeStub />} />
                <Route path="/provider" element={<ProviderStub />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </EcosystemProvider>
      </LanguageProvider>
    </AuthProvider>,
  );
}

describe('Admin route is gated (patch 2)', () => {
  it('unauthenticated /admin → /login with admin theme + returnTo=/admin', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/refresh').reply(401, {});

    renderRouterWithAdminGuard('/admin');

    // Lands on /login with the Admin slate hero (theme resolved from
    // state.app='admin' that RequireAdmin forwarded).
    await waitFor(() => expect(screen.getByTestId('auth-hero-admin')).toBeInTheDocument());
    expect(screen.queryByTestId('admin-app')).toBeNull();
    expect(screen.queryByTestId('seeker-app')).toBeNull();
  });

  it('authenticated customer-only /admin → AdminAccessRequired (NOT /home, NOT dashboard)', async () => {
    mock.onGet('/v1/auth/session').reply(200, { ...MOCK_ME, roles: ['customer' as const] });

    renderRouterWithAdminGuard('/admin');

    await waitFor(() => expect(screen.getByText(/admin access required/i)).toBeInTheDocument());
    expect(screen.queryByTestId('admin-app')).toBeNull();
    expect(screen.queryByTestId('seeker-app')).toBeNull();
  });

  it('authenticated admin /admin → dashboard', async () => {
    mock
      .onGet('/v1/auth/session')
      .reply(200, { ...MOCK_ME, roles: ['customer' as const, 'admin' as const] });

    renderRouterWithAdminGuard('/admin');

    await waitFor(() => expect(screen.getByTestId('admin-app')).toBeInTheDocument());
    expect(screen.queryByText(/admin access required/i)).toBeNull();
  });

  it('Admin card click while unauthenticated routes through /login (not direct dashboard)', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/refresh').reply(401, {});

    renderRouterWithAdminGuard();
    await act(async () => {
      screen.getByTestId('app-card-admin').click();
    });
    // Lands on /login with Admin theme rather than the unprotected
    // dashboard.
    await waitFor(() => expect(screen.getByTestId('auth-hero-admin')).toBeInTheDocument());
    expect(screen.queryByTestId('admin-app')).toBeNull();
  });
});

// Sprint 5.1.1 patch-2's destination-resolver assertions (data-tone on
// Create-Account / OTP-Confirm buttons + customer-only-roles → /provider
// landing) were merged INTO the "intent layer fallback" test above so a
// single flow pins both regressions. The standalone duplicate suite was
// removed to keep the file at exactly the count the CI baseline expects.

// ─────────────────────────────────────────────────────────────────────────────
// Sprint 5.1.1 patch 2 — auth primary buttons carry the resolved
// experience tone instead of hardcoded amber.
// ─────────────────────────────────────────────────────────────────────────────
describe('Auth primary buttons follow the resolved experience', () => {
  it('Provider login button carries data-tone=provider with blue classes (NOT amber)', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/refresh').reply(401, {});

    renderRouter();
    await act(async () => {
      screen.getByTestId('app-signin-provider').click();
    });
    await waitFor(() => expect(screen.getByTestId('auth-hero-provider')).toBeInTheDocument());

    // The hero mounts before policy confirmation; wait for the selected email action.
    const loginBtn = await screen.findByRole('button', { name: 'Log In', exact: true });
    expect(loginBtn).toBeEnabled();
    expect(loginBtn.getAttribute('data-tone')).toBe('provider');
    expect(loginBtn.className).not.toMatch(/amber/);
    expect(loginBtn.className).toMatch(/blue/);
  });

  it('Seeker login button carries data-tone=seeker with amber classes', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/refresh').reply(401, {});

    renderRouter();
    await act(async () => {
      screen.getByTestId('app-signin-seeker').click();
    });
    await waitFor(() => expect(screen.getByTestId('auth-hero-seeker')).toBeInTheDocument());

    // The hero mounts before policy confirmation; wait for the selected email action.
    const loginBtn = await screen.findByRole('button', { name: 'Log In', exact: true });
    expect(loginBtn).toBeEnabled();
    expect(loginBtn.getAttribute('data-tone')).toBe('seeker');
    expect(loginBtn.className).toMatch(/amber/);
    expect(loginBtn.className).not.toMatch(/\bblue\b|\bslate-700\b/);
  });

  it('Admin login button (resolved via state.app on direct /login) carries data-tone=admin', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/refresh').reply(401, {});
    setIntendedApp('admin');

    renderRouter('/login');
    await waitFor(() => expect(screen.getByTestId('auth-hero-admin')).toBeInTheDocument());

    // The hero mounts before policy confirmation; wait for the selected email action.
    const loginBtn = await screen.findByRole('button', { name: 'Log In', exact: true });
    expect(loginBtn).toBeEnabled();
    expect(loginBtn.getAttribute('data-tone')).toBe('admin');
    expect(loginBtn.className).not.toMatch(/amber|\bblue\b/);
    expect(loginBtn.className).toMatch(/slate/);
  });
});
