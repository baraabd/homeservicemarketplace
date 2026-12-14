import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';

import { api } from '../../../../lib/api';
import * as verificationApi from '../../../../lib/provider/provider-verification-api';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { ProviderVerificationScreen } from './ProviderVerificationScreen';
import { AXIS_COPY, RENEWAL_COPY, STATE_COPY, UI_COPY } from '../copy/provider-verification-copy';

// Sprint 9B.11 — the provider verification screen.
//
// The state machine has its own test; this asserts what a person actually sees
// and can do: the right screen for the right state, the five axes kept apart,
// the loading/empty/offline/error paths, and Arabic.

const CAPS_URL = '/v1/me/provider/capabilities';
const CASE_URL = '/v1/me/provider/verification/case';
const PROFILE_URL = '/v1/me/provider/profile';

let mock: MockAdapter;

const caps = (
  allowed: string[] = ['MANAGE_VERIFICATION'],
  primaryReason: string | null = null,
) => ({
  capabilities: [],
  allowed,
  nextActions: [] as string[],
  primaryReason,
});

const doc = (over: Record<string, unknown> = {}) => ({
  id: 'd1',
  kind: 'INDIVIDUAL_IDENTITY',
  serviceCategoryId: null,
  scanState: 'CLEAN',
  uploadedAt: '2026-08-01T00:00:00.000Z',
  superseded: false,
  ...over,
});

/**
 * The actions the SERVER would offer for a given case state.
 *
 * Mirrors `offerableCaseActions(state, 'provider')`: the transition table
 * gives a provider `submit` from DRAFT and from ACTION_REQUIRED — resubmission
 * is the same edge — and nothing from any other state.
 *
 * Defaulting every fixture to `['submit']` would manufacture responses the
 * API cannot produce (a SUBMITTED case offering submit), and hide exactly the
 * mismatch these fixtures exist to catch. Tests that need a specific list —
 * the fail-closed cases — override it explicitly.
 */
function actionsFor(state: string): 'submit'[] {
  return state === 'DRAFT' || state === 'ACTION_REQUIRED' ? ['submit'] : [];
}
const kase = (over: Record<string, unknown> = {}) => {
  const state = (over.state as string) ?? 'DRAFT';
  return {
    case: {
      id: 'c1',
      state,
      policyVersion: 'v1',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
      submittedAt: null,
      verificationRequired: true,
      requirements: [{ kind: 'INDIVIDUAL_IDENTITY', serviceCategoryId: null }],
      documents: [],
      latestDecision: null,
      availableActions: actionsFor(state),
      ...over,
    },
  };
};

const PROFILE = (over: Record<string, unknown> = {}) => ({
  profile: { id: 'pp-1', verified: false, topPro: false, ...over },
});

function LocationProbe() {
  return <span data-testid="verification-test-location">{useLocation().pathname}</span>;
}

function renderScreen(lang: 'en' | 'ar' = 'en', client?: QueryClient) {
  window.localStorage.setItem('hsm.lang', lang);
  const qc =
    client ??
    new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
  return render(
    <QueryClientProvider client={qc}>
      <LanguageProvider>
        <MemoryRouter initialEntries={['/provider/verification']}>
          <Routes>
            <Route path="/provider/verification" element={<ProviderVerificationScreen />} />
            <Route path="*" element={<h1>Application destination</h1>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </LanguageProvider>
    </QueryClientProvider>,
  );
}

/** Wires the three queries the screen reads. */
function stub(options: {
  caps?: ReturnType<typeof caps>;
  kase?: ReturnType<typeof kase> | { case: null };
  profile?: ReturnType<typeof PROFILE>;
}) {
  mock.onGet(CAPS_URL).reply(200, options.caps ?? caps());
  mock.onGet(CASE_URL).reply(200, options.kase ?? { case: null });
  mock.onGet(PROFILE_URL).reply(200, options.profile ?? PROFILE());
}

beforeEach(() => {
  mock = new MockAdapter(api);
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  mock.restore();
  vi.restoreAllMocks();
  vi.useRealTimers();
  focusManager.setFocused(undefined);
});

describe('the next step after identity review', () => {
  it.each([
    ['en', false, 'Review and send application'],
    ['en', true, 'Review and send application'],
    ['ar', false, 'مراجعة طلب الانضمام وإرساله'],
    ['ar', true, 'مراجعة طلب الانضمام وإرساله'],
  ] as const)(
    'returns verified identity to an editable application in %s with V2=%s',
    async (lang, enabled, label) => {
      window.localStorage.setItem('hsm.ff.providerOnboardingV2', String(enabled));
      stub({
        caps: {
          ...caps(
            ['MANAGE_VERIFICATION', 'COMPLETE_ONBOARDING', 'SUBMIT_FOR_REVIEW'],
            'ONBOARDING_INCOMPLETE',
          ),
          nextActions: ['COMPLETE_PROFILE', 'SUBMIT_APPLICATION'],
        },
        kase: kase({ state: 'VERIFIED', documents: [doc()] }),
        // Profile data can still be in the one-minute cache after Admin review.
        profile: PROFILE({ verified: false }),
      });
      renderScreen(lang);

      const action = await screen.findByRole('button', { name: label });
      expect(screen.getByTestId('verification-VERIFIED_NO_ACCESS')).not.toHaveTextContent(
        lang === 'ar' ? 'ما انتهى هو صلاحيتك' : 'What has ended is your permission',
      );
      expect(screen.getByTestId('axis-identityVerified')).toHaveAttribute('data-active', 'true');
      expect(screen.getByTestId('axis-workAccessActive')).toHaveAttribute('data-active', 'false');
      expect(screen.getByTestId('document-d1')).toBeInTheDocument();
      expect(screen.queryByLabelText(UI_COPY[lang].uploadLabel)).not.toBeInTheDocument();
      fireEvent.click(action);
      expect(screen.getByTestId('verification-test-location')).toHaveTextContent(
        enabled ? '/provider/onboarding' : '/provider/profile',
      );
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it.each([
    ['en', false, 'View application status'],
    ['en', true, 'View application status'],
    ['ar', false, 'متابعة حالة طلب الانضمام'],
    ['ar', true, 'متابعة حالة طلب الانضمام'],
  ] as const)(
    'keeps a verified, submitted application waiting for Admin in %s with V2=%s',
    async (lang, enabled, label) => {
      window.localStorage.setItem('hsm.ff.providerOnboardingV2', String(enabled));
      stub({
        caps: {
          ...caps(['MANAGE_VERIFICATION', 'COMPLETE_ONBOARDING'], 'AWAITING_REVIEW'),
          nextActions: ['WAIT_FOR_REVIEW'],
        },
        kase: kase({ state: 'VERIFIED', documents: [doc()] }),
      });
      renderScreen(lang);

      fireEvent.click(await screen.findByRole('button', { name: label }));
      expect(screen.getByTestId('verification-test-location')).toHaveTextContent(
        enabled ? '/provider/onboarding' : '/provider/profile',
      );
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it('returns a no-document policy to the incomplete application', async () => {
    stub({
      caps: {
        ...caps(['MANAGE_VERIFICATION', 'COMPLETE_ONBOARDING'], 'ONBOARDING_INCOMPLETE'),
        nextActions: ['COMPLETE_PROFILE', 'SUBMIT_APPLICATION'],
      },
      kase: kase({ verificationRequired: false, requirements: [] }),
    });
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Review and send application' }));
    expect(screen.getByTestId('verification-test-location')).toHaveTextContent('/provider/profile');
    expect(mock.history.post).toHaveLength(0);
  });

  it.each(['en', 'ar'] as const)(
    'offers support when a no-document policy still needs work access in %s',
    async (lang) => {
      stub({
        caps: {
          ...caps(['MANAGE_VERIFICATION'], 'NO_WORK_ACCESS'),
          nextActions: ['WAIT_FOR_REVIEW'],
        },
        kase: kase({ verificationRequired: false, requirements: [] }),
      });
      renderScreen(lang);
      const support = await screen.findByRole('button', {
        name: lang === 'ar' ? 'تواصل مع الدعم' : 'Contact support',
      });
      expect(screen.getByTestId('axis-identityVerified')).toHaveAttribute('data-active', 'false');
      expect(screen.getByTestId('axis-workAccessActive')).toHaveAttribute('data-active', 'false');
      expect(screen.queryByLabelText(UI_COPY[lang].uploadLabel)).not.toBeInTheDocument();
      fireEvent.click(support);
      expect(screen.getByTestId('verification-test-location')).toHaveTextContent(
        '/provider/support',
      );
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it.each(['en', 'ar'] as const)(
    'offers a real support route for unavailable work access in %s',
    async (lang) => {
      stub({
        caps: {
          ...caps(['MANAGE_VERIFICATION'], 'NO_WORK_ACCESS'),
          nextActions: ['WAIT_FOR_REVIEW'],
        },
        kase: kase({ state: 'VERIFIED', documents: [doc()] }),
      });
      renderScreen(lang);
      fireEvent.click(
        await screen.findByRole('button', {
          name: lang === 'ar' ? 'تواصل مع الدعم' : 'Contact support',
        }),
      );
      expect(screen.getByTestId('verification-test-location')).toHaveTextContent(
        '/provider/support',
      );
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it.each([
    ['ACCOUNT_INELIGIBLE', [], ['CONTACT_SUPPORT']],
    ['PROVIDER_TERMINATED', ['VIEW_OWN_PROFILE'], ['CONTACT_SUPPORT']],
    ['PROVIDER_SUSPENDED', ['VIEW_OWN_PROFILE', 'APPEAL_DECISION'], ['APPEAL_DECISION']],
  ] as const)(
    'keeps the support route usable for %s without exposing evidence',
    async (reason, allowed, nextActions) => {
      stub({ caps: { ...caps([...allowed], reason), nextActions: [...nextActions] } });
      mock.onGet(CASE_URL).reply(403);
      renderScreen();
      fireEvent.click(await screen.findByRole('button', { name: 'Contact support' }));
      expect(screen.getByTestId('verification-test-location')).toHaveTextContent(
        '/provider/support',
      );
      expect(mock.history.get.filter((request) => request.url === CASE_URL)).toHaveLength(0);
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it.each(['en', 'ar'] as const)(
    'opens the workspace only after work is authorized in %s',
    async (lang) => {
      stub({
        caps: caps(['MANAGE_VERIFICATION', 'VIEW_MARKETPLACE', 'SUBMIT_BID']),
        kase: kase({ state: 'VERIFIED', documents: [doc()] }),
      });
      renderScreen(lang);
      fireEvent.click(
        await screen.findByRole('button', {
          name: lang === 'ar' ? 'فتح مساحة العمل' : 'Open workspace',
        }),
      );
      expect(screen.getByTestId('verification-test-location')).toHaveTextContent('/provider/jobs');
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it('refreshes the case when the provider returns after an Admin decision', async () => {
    focusManager.setFocused(false);
    stub({
      caps: caps(['MANAGE_VERIFICATION', 'COMPLETE_ONBOARDING'], 'ONBOARDING_INCOMPLETE'),
      kase: kase({ state: 'SUBMITTED', documents: [doc()] }),
    });
    renderScreen(
      'en',
      new QueryClient({
        defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
      }),
    );
    await screen.findByTestId('verification-PENDING_REVIEW');
    mock.onGet(CASE_URL).reply(200, kase({ state: 'VERIFIED', documents: [doc()] }));
    act(() => focusManager.setFocused(true));
    expect(
      await screen.findByRole('button', { name: 'Review and send application' }),
    ).toBeEnabled();
    expect(screen.getByTestId('axis-identityVerified')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('axis-workAccessActive')).toHaveAttribute('data-active', 'false');
  });

  it.each(['SUBMITTED', 'IN_REVIEW'] as const)(
    'receives the Admin decision while a %s case stays open',
    async (state) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      stub({
        caps: caps(['MANAGE_VERIFICATION', 'COMPLETE_ONBOARDING'], 'ONBOARDING_INCOMPLETE'),
        kase: kase({ state, documents: [doc()] }),
      });
      renderScreen();
      await screen.findByTestId('verification-PENDING_REVIEW');
      mock.onGet(CASE_URL).reply(200, kase({ state: 'VERIFIED', documents: [doc()] }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(
        await screen.findByRole('button', { name: 'Review and send application' }),
      ).toBeEnabled();
      expect(screen.getByTestId('axis-identityVerified')).toHaveAttribute('data-active', 'true');
      expect(screen.getByTestId('axis-workAccessActive')).toHaveAttribute('data-active', 'false');
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it('does not offer application recovery without the server capability', async () => {
    stub({
      caps: caps(['MANAGE_VERIFICATION'], 'ONBOARDING_INCOMPLETE'),
      kase: kase({ state: 'VERIFIED', documents: [doc()] }),
    });
    renderScreen();
    await screen.findByTestId('verification-VERIFIED_NO_ACCESS');
    expect(
      screen.queryByRole('button', { name: 'Review and send application' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open workspace' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Contact support' })).toBeEnabled();
  });

  it('offers renewal when a verified case expires while the tab stays open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stub({
      caps: caps(['MANAGE_VERIFICATION', 'SUBMIT_BID']),
      kase: kase({ state: 'VERIFIED', documents: [doc()] }),
      profile: PROFILE({ verified: true }),
    });
    renderScreen();
    await screen.findByTestId('verification-VERIFIED_ACTIVE');
    mock.onGet(CAPS_URL).reply(200, {
      ...caps(['MANAGE_VERIFICATION'], 'VERIFICATION_REQUIRED'),
      nextActions: ['VERIFY_IDENTITY'],
    });
    mock.onGet(CASE_URL).reply(200, kase({ state: 'EXPIRED', documents: [doc()] }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(await screen.findByRole('button', { name: 'Renew verification' })).toBeEnabled();
    expect(screen.getByTestId('axis-identityVerified')).toHaveAttribute('data-active', 'false');
    expect(screen.getByTestId('axis-workAccessActive')).toHaveAttribute('data-active', 'false');
    expect(screen.queryByRole('button', { name: 'Open workspace' })).not.toBeInTheDocument();
  });

  it('keeps application navigation usable offline after verification', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    stub({
      caps: caps(['MANAGE_VERIFICATION', 'COMPLETE_ONBOARDING'], 'ONBOARDING_INCOMPLETE'),
      kase: kase({ state: 'VERIFIED', documents: [doc()] }),
    });
    renderScreen();
    const action = await screen.findByRole('button', { name: 'Review and send application' });
    expect(action).toBeEnabled();
    fireEvent.click(action);
    expect(screen.getByTestId('verification-test-location')).toHaveTextContent('/provider/profile');
    expect(mock.history.post).toHaveLength(0);
  });
});

describe('loading, failure and offline', () => {
  it('announces a busy state while loading', async () => {
    mock.onGet(CAPS_URL).reply(() => new Promise(() => {}));
    mock.onGet(CASE_URL).reply(() => new Promise(() => {}));
    mock.onGet(PROFILE_URL).reply(200, PROFILE());
    renderScreen();

    expect(await screen.findByText(UI_COPY.en.loading)).toBeInTheDocument();
  });

  it('offers a retry when the surface cannot be loaded', async () => {
    mock.onGet(CAPS_URL).reply(500);
    mock.onGet(CASE_URL).reply(500);
    mock.onGet(PROFILE_URL).reply(200, PROFILE());
    renderScreen();

    expect(await screen.findByRole('alert')).toHaveTextContent(UI_COPY.en.loadFailed);
    expect(screen.getByRole('button', { name: UI_COPY.en.retry })).toBeInTheDocument();
  });

  it('tells the provider when they are offline', async () => {
    // This screen is used on a phone, often in a customer's home with poor
    // signal. A failed upload that looks like a rejection is the worst
    // possible misreading.
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    stub({});
    renderScreen();

    expect(await screen.findByTestId('verification-offline')).toHaveTextContent(UI_COPY.en.offline);
  });
});

describe('verification entry recovery', () => {
  const matrix = [
    ['en', false],
    ['en', true],
    ['ar', false],
    ['ar', true],
  ] as const;

  it.each(matrix)(
    'opens account setup without requesting forbidden evidence in %s with V2=%s',
    async (lang, enabled) => {
      window.localStorage.setItem('hsm.ff.providerOnboardingV2', String(enabled));
      stub({
        caps: { ...caps([], 'NO_PROVIDER_PROFILE'), nextActions: ['COMPLETE_PROFILE'] },
      });
      mock.onGet(CASE_URL).reply(403);
      mock.onGet(PROFILE_URL).reply(403);
      renderScreen(lang);

      const action = await screen.findByRole('button', {
        name: STATE_COPY[lang].ONBOARDING_INCOMPLETE.cta as string,
      });
      expect(screen.getByTestId('axis-onboardingComplete')).toHaveAttribute('data-active', 'false');
      expect(screen.queryByLabelText(UI_COPY[lang].uploadLabel)).not.toBeInTheDocument();
      expect(mock.history.get.filter((request) => request.url === CASE_URL)).toHaveLength(0);
      fireEvent.click(action);
      expect(screen.getByTestId('verification-test-location')).toHaveTextContent(
        enabled ? '/provider/activate' : '/provider/profile',
      );
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it.each(matrix)(
    'continues incomplete onboarding without document mutation permission in %s with V2=%s',
    async (lang, enabled) => {
      window.localStorage.setItem('hsm.ff.providerOnboardingV2', String(enabled));
      stub({ caps: caps(['COMPLETE_ONBOARDING'], 'ONBOARDING_INCOMPLETE') });
      mock.onGet(CASE_URL).reply(403);
      renderScreen(lang);

      fireEvent.click(
        await screen.findByRole('button', {
          name: STATE_COPY[lang].ONBOARDING_INCOMPLETE.cta as string,
        }),
      );
      expect(screen.getByTestId('verification-test-location')).toHaveTextContent(
        enabled ? '/provider/onboarding' : '/provider/profile',
      );
      expect(mock.history.get.filter((request) => request.url === CASE_URL)).toHaveLength(0);
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it('waits for fresh capabilities before reading a cached case', async () => {
    let reply!: (value: [number, ReturnType<typeof caps>]) => void;
    mock.onGet(CAPS_URL).reply(
      () =>
        new Promise((resolve) => {
          reply = resolve;
        }),
    );
    mock.onGet(CASE_URL).reply(403);
    mock.onGet(PROFILE_URL).reply(200, PROFILE());
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000 } },
    });
    qc.setQueryData(['provider', 'verification', 'capabilities'], caps());
    qc.setQueryData(['provider', 'verification', 'case'], kase({ documents: [doc()] }));
    renderScreen('en', qc);

    await screen.findByText(UI_COPY.en.loading);
    expect(mock.history.get.filter((request) => request.url === CASE_URL)).toHaveLength(0);
    expect(screen.queryByTestId('verification-documents')).not.toBeInTheDocument();
    await waitFor(() => expect(reply).toBeTypeOf('function'));
    await act(async () => reply([200, caps(['COMPLETE_ONBOARDING'], 'ONBOARDING_INCOMPLETE')]));
    await screen.findByRole('button', { name: STATE_COPY.en.ONBOARDING_INCOMPLETE.cta as string });
    expect(screen.queryByTestId('verification-documents')).not.toBeInTheDocument();
    expect(mock.history.get.filter((request) => request.url === CASE_URL)).toHaveLength(0);
  });

  it('refreshes a cached submitted case when reentering with the application cache defaults', async () => {
    let reply!: (value: [number, ReturnType<typeof kase>]) => void;
    mock.onGet(CAPS_URL).reply(200, caps());
    mock.onGet(PROFILE_URL).reply(200, PROFILE());
    mock.onGet(CASE_URL).reply(
      () =>
        new Promise((resolve) => {
          reply = resolve;
        }),
    );
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000 } },
    });
    qc.setQueryData(['provider', 'verification', 'capabilities'], caps());
    qc.setQueryData(
      ['provider', 'verification', 'case'],
      kase({ state: 'SUBMITTED', documents: [doc()] }),
    );
    renderScreen('en', qc);

    await waitFor(() => expect(reply).toBeTypeOf('function'));
    expect(screen.getByText(UI_COPY.en.loading)).toBeInTheDocument();
    expect(screen.queryByTestId('verification-PENDING_REVIEW')).not.toBeInTheDocument();
    expect(screen.queryByTestId('verification-documents')).not.toBeInTheDocument();
    await act(async () => reply([200, kase({ state: 'ACTION_REQUIRED', documents: [doc()] })]));
    await screen.findByRole('button', { name: STATE_COPY.en.CHANGES_REQUESTED.cta as string });
    expect(screen.queryByTestId('verification-PENDING_REVIEW')).not.toBeInTheDocument();
    expect(mock.history.get.filter((request) => request.url === CAPS_URL)).toHaveLength(1);
    expect(mock.history.get.filter((request) => request.url === CASE_URL)).toHaveLength(1);
  });

  it.each([
    ['ACCOUNT_INELIGIBLE', 'ACCOUNT_LOCKED'],
    ['PROVIDER_TERMINATED', 'ACCOUNT_LOCKED'],
    ['PROVIDER_SUSPENDED', 'SUSPENDED'],
  ])(
    'explains %s without a forbidden evidence request or recovery grant',
    async (reason, state) => {
      stub({ caps: caps([], reason) });
      mock.onGet(CASE_URL).reply(403);
      renderScreen();

      await screen.findByTestId(`verification-${state}`);
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(mock.history.get.filter((request) => request.url === CASE_URL)).toHaveLength(0);
    },
  );

  it.each(['NO_PROVIDER_PROFILE', 'ONBOARDING_INCOMPLETE'])(
    'does not invent onboarding permission for %s without its server action',
    async (reason) => {
      stub({ caps: caps([], reason) });
      mock.onGet(CASE_URL).reply(403);
      renderScreen();

      await screen.findByTestId('verification-ONBOARDING_INCOMPLETE');
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByLabelText(UI_COPY.en.uploadLabel)).not.toBeInTheDocument();
      expect(mock.history.get.filter((request) => request.url === CASE_URL)).toHaveLength(0);
    },
  );

  it('retries an API outage without calling it an incomplete application', async () => {
    mock.onGet(CAPS_URL).networkErrorOnce();
    mock.onGet(CAPS_URL).reply(200, caps());
    mock.onGet(CASE_URL).reply(200, { case: null });
    mock.onGet(PROFILE_URL).reply(200, PROFILE());
    renderScreen();

    expect(await screen.findByRole('alert')).toHaveTextContent(UI_COPY.en.loadFailed);
    expect(screen.queryByText(STATE_COPY.en.ONBOARDING_INCOMPLETE.title)).not.toBeInTheDocument();
    expect(mock.history.get.filter((request) => request.url === CASE_URL)).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: UI_COPY.en.retry }));
    await screen.findByRole('button', { name: STATE_COPY.en.NOT_STARTED.cta as string });
    expect(mock.history.get.filter((request) => request.url === CASE_URL)).toHaveLength(1);
  });

  it('retries a permitted case read after a network failure', async () => {
    mock.onGet(CAPS_URL).reply(200, caps());
    mock.onGet(PROFILE_URL).reply(200, PROFILE());
    mock.onGet(CASE_URL).networkErrorOnce();
    mock.onGet(CASE_URL).reply(200, kase());
    renderScreen();

    expect(await screen.findByRole('alert')).toHaveTextContent(UI_COPY.en.loadFailed);
    fireEvent.click(screen.getByRole('button', { name: UI_COPY.en.retry }));
    await screen.findByRole('button', { name: STATE_COPY.en.EVIDENCE_REQUIRED.cta as string });
    expect(screen.getByLabelText(UI_COPY.en.uploadLabel)).toBeInTheDocument();
  });

  it('does not offer a replacement button when the server has no document target', async () => {
    stub({ kase: kase({ state: 'ACTION_REQUIRED', requirements: [], documents: [] }) });
    renderScreen();

    await screen.findByTestId('verification-CHANGES_REQUESTED');
    expect(
      screen.queryByRole('button', { name: STATE_COPY.en.CHANGES_REQUESTED.cta as string }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: UI_COPY.en.resubmit })).toBeInTheDocument();
  });
});

describe('each state gets its own screen', () => {
  it.each([
    ['UNAVAILABLE', { kase: kase({ state: 'FUTURE_STATE' }) }],
    ['ACCOUNT_LOCKED', { caps: caps([], 'ACCOUNT_INELIGIBLE') }],
    ['SUSPENDED', { caps: caps([], 'PROVIDER_SUSPENDED') }],
    ['ONBOARDING_INCOMPLETE', { caps: caps([], 'ONBOARDING_INCOMPLETE') }],
    ['NOT_STARTED', { kase: { case: null } }],
    ['NOT_REQUIRED', { kase: kase({ verificationRequired: false, requirements: [] }) }],
    ['EVIDENCE_REQUIRED', { kase: kase({ documents: [] }) }],
    ['SCANNING', { kase: kase({ documents: [doc({ scanState: 'PENDING' })] }) }],
    ['SCAN_RETRY_PENDING', { kase: kase({ documents: [doc({ scanState: 'SCAN_FAILED' })] }) }],
    ['EVIDENCE_UNUSABLE', { kase: kase({ documents: [doc({ scanState: 'QUARANTINED' })] }) }],
    ['READY_TO_SUBMIT', { kase: kase({ documents: [doc()] }) }],
    ['PENDING_REVIEW', { kase: kase({ state: 'SUBMITTED' }) }],
    ['CHANGES_REQUESTED', { kase: kase({ state: 'ACTION_REQUIRED' }) }],
    ['REJECTED', { kase: kase({ state: 'REJECTED' }) }],
    ['VERIFIED_NO_ACCESS', { kase: kase({ state: 'VERIFIED' }) }],
    // Sprint 9B.24 — the fifteenth state. An EXPIRED case is a different
    // instruction from a verified one with no grant, so it gets its own row.
    ['REVERIFICATION_REQUIRED', { kase: kase({ state: 'EXPIRED' }) }],
  ])('renders %s with its own title', async (state, options) => {
    stub(options as Parameters<typeof stub>[0]);
    renderScreen();

    const section = await screen.findByTestId(`verification-${state}`);
    expect(section).toHaveTextContent(STATE_COPY.en[state as keyof typeof STATE_COPY.en].title);
  });

  it('renders VERIFIED_ACTIVE when the grant is live', async () => {
    stub({ caps: caps(['SUBMIT_BID', 'MANAGE_VERIFICATION']), kase: kase({ state: 'VERIFIED' }) });
    renderScreen();
    expect(await screen.findByTestId('verification-VERIFIED_ACTIVE')).toBeInTheDocument();
  });

  it('offers a status refresh without offering a document mutation during review', async () => {
    stub({ kase: kase({ state: 'SUBMITTED' }) });
    renderScreen();
    await screen.findByTestId('verification-PENDING_REVIEW');

    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: UI_COPY.en.refresh })).toBeEnabled();
    expect(screen.queryByLabelText(UI_COPY.en.uploadLabel)).not.toBeInTheDocument();
    expect(mock.history.post).toHaveLength(0);
  });

  it('withholds uploads during suspension without a renewal grant', async () => {
    // The precedence, observed at the surface rather than only in the pure
    // function: an upload button here invites work the API will refuse.
    stub({
      caps: caps([], 'PROVIDER_SUSPENDED'),
      kase: kase({ documents: [doc({ scanState: 'QUARANTINED' })] }),
    });
    renderScreen();
    await screen.findByTestId('verification-SUSPENDED');

    expect(
      screen.queryByRole('button', { name: STATE_COPY.en.EVIDENCE_UNUSABLE.cta as string }),
    ).not.toBeInTheDocument();
  });
});

describe('the five axes stay visibly apart', () => {
  it('shows the three access axes with their value in TEXT', async () => {
    // A badge whose only signal is colour says nothing to a screen reader.
    stub({
      caps: caps(['SUBMIT_BID', 'MANAGE_VERIFICATION']),
      profile: PROFILE({ verified: true }),
    });
    renderScreen();

    const axes = await screen.findByTestId('verification-axes');
    expect(within(axes).getByTestId('axis-onboardingComplete')).toHaveTextContent(AXIS_COPY.en.yes);
    expect(within(axes).getByTestId('axis-identityVerified')).toHaveTextContent(AXIS_COPY.en.yes);
    expect(within(axes).getByTestId('axis-workAccessActive')).toHaveTextContent(AXIS_COPY.en.yes);
  });

  it('distinguishes verified-but-cannot-work', async () => {
    // The distinction the whole sprint turns on. Telling a verified provider
    // they are unverified would send them to re-upload documents that are
    // perfectly good.
    stub({
      caps: caps(['MANAGE_VERIFICATION']),
      kase: kase({ state: 'VERIFIED' }),
      profile: PROFILE({ verified: true }),
    });
    renderScreen();

    await screen.findByTestId('verification-VERIFIED_NO_ACCESS');
    const axes = screen.getByTestId('verification-axes');
    expect(within(axes).getByTestId('axis-identityVerified')).toHaveAttribute(
      'data-active',
      'true',
    );
    expect(within(axes).getByTestId('axis-workAccessActive')).toHaveAttribute(
      'data-active',
      'false',
    );
  });

  it('shows Featured separately, and says it grants nothing', async () => {
    stub({ profile: PROFILE({ topPro: true }) });
    renderScreen();

    expect(await screen.findByTestId('axis-featured')).toBeInTheDocument();
    expect(screen.getByTestId('verification-badge-note')).toHaveTextContent(AXIS_COPY.en.badgeNote);
  });

  it('hides the recognition row entirely when neither is held', async () => {
    // "VIP — Not yet" would read as something withheld from them, which is a
    // sales message on a compliance screen.
    stub({ profile: PROFILE({ topPro: false }) });
    renderScreen();
    await screen.findByTestId('verification-axes');

    expect(screen.queryByTestId('verification-recognition')).not.toBeInTheDocument();
    expect(screen.queryByTestId('axis-vip')).not.toBeInTheDocument();
  });

  it('Featured does not turn on the work-access axis', async () => {
    // ADR 0005 axis 5: recognition must never grant a capability.
    stub({ caps: caps([]), profile: PROFILE({ topPro: true }) });
    renderScreen();

    const axes = await screen.findByTestId('verification-axes');
    expect(within(axes).getByTestId('axis-workAccessActive')).toHaveAttribute(
      'data-active',
      'false',
    );
  });
});

describe('documents and what the reviewer said', () => {
  it('shows each document with its scan verdict', async () => {
    stub({
      kase: kase({
        requirements: [],
        documents: [doc({ id: 'a' }), doc({ id: 'b', scanState: 'QUARANTINED' })],
      }),
    });
    renderScreen();

    const list = await screen.findByTestId('verification-documents');
    expect(within(list).getByTestId('document-a')).toHaveAttribute('data-scan', 'CLEAN');
    expect(within(list).getByTestId('document-b')).toHaveAttribute('data-scan', 'QUARANTINED');
  });

  it('says nothing has been sent when nothing has', async () => {
    stub({ kase: kase({ documents: [] }) });
    renderScreen();
    expect(await screen.findByTestId('verification-no-documents')).toBeInTheDocument();
  });

  it('renders the reviewer reason as an instruction, not a code', async () => {
    stub({
      kase: kase({
        state: 'ACTION_REQUIRED',
        latestDecision: {
          outcome: 'ACTION_REQUIRED',
          reasonCode: 'DOCUMENT_ILLEGIBLE',
          decidedAt: '2026-08-02T00:00:00.000Z',
        },
      }),
    });
    renderScreen();

    const reason = await screen.findByTestId('verification-reason');
    expect(reason).toHaveTextContent('clearer photo');
    expect(reason).not.toHaveTextContent('DOCUMENT_ILLEGIBLE');
  });

  it('falls back rather than showing a raw code the provider cannot fix', async () => {
    stub({
      kase: kase({
        state: 'REJECTED',
        latestDecision: {
          outcome: 'REJECTED',
          reasonCode: 'SOMETHING_NEW_2027',
          decidedAt: '2026-08-02T00:00:00.000Z',
        },
      }),
    });
    renderScreen();

    const reason = await screen.findByTestId('verification-reason');
    expect(reason).not.toHaveTextContent('SOMETHING_NEW_2027');
  });
});

describe('identity renewal', () => {
  const renewalCaps = (action: 'VERIFY_IDENTITY' | 'WAIT_FOR_REVIEW') => ({
    ...caps(['MANAGE_VERIFICATION', 'APPEAL_DECISION'], 'PROVIDER_SUSPENDED'),
    nextActions: [action, 'APPEAL_DECISION'],
  });
  const renewalCase = (over: Record<string, unknown> = {}) =>
    kase({ id: 'renewal', isRenewal: true, ...over });

  it.each(['ar', 'en'] as const)(
    'renews only the identity of a suspended provider through upload, scan and explicit submission in %s',
    async (lang) => {
      const t = RENEWAL_COPY[lang];
      const evidence = '/v1/me/provider/verification/evidence';
      const sentAt = '2026-12-14T08:18:45.000Z';
      const newDoc = doc({ id: 'fresh' });
      stub({
        caps: renewalCaps('VERIFY_IDENTITY'),
        profile: PROFILE({ verified: true }),
        kase: kase({
          state: 'EXPIRED',
          documents: [doc({ id: 'expired' })],
          latestDecision: { outcome: 'REVERIFY_REQUIRED', reasonCode: 'DOCUMENT_EXPIRED' },
        }),
      });
      mock.onPost(CASE_URL).reply(() => {
        mock.onGet(CASE_URL).reply(200, renewalCase());
        return [201, { ...renewalCase(), created: true }];
      });
      mock.onPost(evidence + '/prepare').reply(201, { assetId: 'private-id', created: true });
      mock.onPut(evidence + '/private-id/content').reply(200);
      mock.onPost(evidence + '/private-id/finalize').reply(() => {
        mock.onGet(CASE_URL).reply(
          200,
          renewalCase({
            documents: [doc({ id: 'fresh', scanState: 'PENDING' })],
          }),
        );
        return [200, {}];
      });
      mock.onPost(CASE_URL + '/submit').reply(() => {
        mock.onGet(CAPS_URL).reply(200, renewalCaps('WAIT_FOR_REVIEW'));
        mock.onGet(CASE_URL).reply(
          200,
          renewalCase({
            state: 'SUBMITTED',
            submittedAt: sentAt,
            documents: [newDoc],
          }),
        );
        return [200, {}];
      });

      renderScreen(lang);
      const expired = await screen.findByTestId('verification-REVERIFICATION_REQUIRED');
      expect(expired).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      expect(expired).toHaveTextContent(t.suspended);
      expect(screen.queryByTestId('document-expired')).not.toBeInTheDocument();
      expect(screen.queryByLabelText(UI_COPY[lang].uploadLabel)).not.toBeInTheDocument();
      expect(screen.getByTestId('axis-identityVerified')).toHaveAttribute('data-active', 'false');
      expect(mock.history.post).toHaveLength(0);
      fireEvent.click(
        screen.getByRole('button', { name: STATE_COPY[lang].REVERIFICATION_REQUIRED.cta! }),
      );

      const upload = await screen.findByRole('button', { name: t.states.EVIDENCE_REQUIRED!.cta! });
      expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(t.steps.upload);
      expect(screen.queryByTestId('document-expired')).not.toBeInTheDocument();
      const send = { name: STATE_COPY[lang].READY_TO_SUBMIT.cta! };
      expect(screen.queryByRole('button', send)).not.toBeInTheDocument();
      fireEvent.click(upload);
      const file = new File(['mock jpeg'], 'new.jpg', { type: 'image/jpeg' });
      fireEvent.change(screen.getByLabelText(UI_COPY[lang].uploadLabel), {
        target: { files: [file] },
      });

      await screen.findByTestId('verification-SCANNING');
      expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(t.steps.scan);
      expect(mock.history.put.map((req) => req.url)).toEqual([evidence + '/private-id/content']);
      expect(JSON.parse(mock.history.post[1].data)).toMatchObject({
        kind: 'INDIVIDUAL_IDENTITY',
        filename: 'new.jpg',
        serviceCategoryId: null,
      });
      expect(screen.queryByRole('button', send)).not.toBeInTheDocument();
      mock.onGet(CASE_URL).reply(200, renewalCase({ documents: [newDoc] }));
      fireEvent.click(screen.getByRole('button', { name: UI_COPY[lang].refresh }));

      const submit = await screen.findByRole('button', send);
      expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(t.steps.send);
      expect(screen.getByTestId('document-fresh')).toHaveAttribute('data-scan', 'CLEAN');
      expect(mock.history.post.map((req) => req.url)).toEqual([
        CASE_URL,
        evidence + '/prepare',
        evidence + '/private-id/finalize',
      ]);
      fireEvent.click(submit);

      const pending = await screen.findByTestId('verification-PENDING_REVIEW');
      expect(pending).toHaveTextContent(t.states.PENDING_REVIEW!.title);
      expect(pending.querySelector('time')).toHaveAttribute('datetime', sentAt);
      expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(t.steps.review);
      expect(screen.getByTestId('axis-workAccessActive')).toHaveAttribute('data-active', 'false');
      expect(screen.queryByRole('button', send)).not.toBeInTheDocument();
      expect(screen.queryByLabelText(UI_COPY[lang].uploadLabel)).not.toBeInTheDocument();
      expect(mock.history.post.filter((req) => req.url === CASE_URL + '/submit')).toHaveLength(1);
    },
  );

  it.each([
    [[], ['VERIFY_IDENTITY']],
    [['MANAGE_VERIFICATION'], ['APPEAL_DECISION']],
  ])(
    'does not open a restricted case with only part of the grant',
    async (allowed, nextActions) => {
      stub({ caps: { ...caps(allowed, 'PROVIDER_SUSPENDED'), nextActions } });
      renderScreen();
      await screen.findByTestId('verification-SUSPENDED');
      expect(mock.history.get.some((req) => req.url === CASE_URL)).toBe(false);
      expect(screen.queryByLabelText(UI_COPY.en.uploadLabel)).not.toBeInTheDocument();
    },
  );

  it('does not reuse a stale draft when the server only permits waiting for review', async () => {
    stub({ caps: renewalCaps('WAIT_FOR_REVIEW'), kase: renewalCase({ documents: [doc()] }) });
    renderScreen();
    await screen.findByTestId('verification-UNAVAILABLE');
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: UI_COPY.en.refresh })).toBeEnabled();
  });

  it.each(['ACTION_REQUIRED', 'DRAFT'])(
    'does not submit a clean renewal without the %s server action',
    async (state) => {
      stub({ kase: renewalCase({ state, documents: [doc()], availableActions: [] }) });
      renderScreen();
      await screen.findByTestId('document-d1');
      expect(screen.queryByRole('button', { name: UI_COPY.en.resubmit })).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: STATE_COPY.en.READY_TO_SUBMIT.cta! }),
      ).not.toBeInTheDocument();
      if (state === 'ACTION_REQUIRED') {
        expect(
          screen.getByRole('button', { name: STATE_COPY.en.CHANGES_REQUESTED.cta! }),
        ).toBeEnabled();
      }
    },
  );

  it('requires a valid renewal checklist before offering submission', async () => {
    stub({ kase: renewalCase({ requirements: { stale: true }, documents: [doc()] }) });
    renderScreen();
    await screen.findByTestId('verification-UNAVAILABLE');
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: UI_COPY.en.refresh })).toBeEnabled();
  });

  it('does not send a picker selection to a different case after a focus refresh', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    stub({ kase: renewalCase() });
    renderScreen('en', client);
    fireEvent.click(
      await screen.findByRole('button', { name: RENEWAL_COPY.en.states.EVIDENCE_REQUIRED!.cta! }),
    );
    mock.onGet(CASE_URL).reply(
      200,
      renewalCase({
        id: 'later-renewal',
        requirements: [{ kind: 'BUSINESS_REGISTRATION', serviceCategoryId: null }],
      }),
    );
    await act(async () => {
      await client.refetchQueries();
    });
    await screen.findByText('Business registration');
    const file = new File(['mock jpeg'], 'new.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText(UI_COPY.en.uploadLabel), { target: { files: [file] } });
    expect(screen.getByRole('alert')).toHaveTextContent(UI_COPY.en.fileChanged);
    expect(mock.history.post).toHaveLength(0);
  });

  it('targets the requested licence in a returned renewal with more than one document', async () => {
    const upload = vi.spyOn(verificationApi, 'uploadEvidence').mockResolvedValue({} as never);
    const licence = { kind: 'CATEGORY_LICENSE', serviceCategoryId: 'plumbing' };
    stub({
      kase: renewalCase({
        state: 'ACTION_REQUIRED',
        availableActions: [],
        latestDecision: { outcome: 'ACTION_REQUIRED', reasonCode: 'LICENSE_EXPIRED' },
        requirements: [{ kind: 'INDIVIDUAL_IDENTITY', serviceCategoryId: null }, licence],
        documents: [doc(), doc({ id: 'licence', ...licence })],
      }),
    });
    renderScreen();
    const target = await screen.findByTestId('verification-upload-target');
    expect(target).toHaveTextContent('Trade licence');
    fireEvent.click(screen.getByRole('button', { name: STATE_COPY.en.CHANGES_REQUESTED.cta! }));
    const file = new File(['mock pdf'], 'new.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(UI_COPY.en.uploadLabel), { target: { files: [file] } });
    await waitFor(() =>
      expect(upload).toHaveBeenCalledWith(expect.objectContaining({ file, ...licence })),
    );
  });

  it('retains the saved target on a failed upload and offers a retry without creating another case', async () => {
    stub({ kase: renewalCase() });
    mock.onPost('/v1/me/provider/verification/evidence/prepare').replyOnce(413);
    renderScreen('ar');
    const upload = await screen.findByRole('button', {
      name: RENEWAL_COPY.ar.states.EVIDENCE_REQUIRED!.cta!,
    });
    const picker = screen.getByLabelText(UI_COPY.ar.uploadLabel);
    fireEvent.click(upload);
    fireEvent.change(picker, {
      target: { files: [new File(['test'], 'id.webp', { type: 'image/webp' })] },
    });
    expect(screen.getByRole('alert')).toHaveTextContent(UI_COPY.ar.fileTypes);
    expect(mock.history.post).toHaveLength(0);
    fireEvent.click(upload);
    fireEvent.change(picker, {
      target: { files: [new File(['test'], 'id.jpg', { type: 'image/jpeg' })] },
    });
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(UI_COPY.ar.fileTooLarge),
    );
    expect(upload).toBeEnabled();
    expect(mock.history.post).toHaveLength(1);
    expect(screen.queryByText(RENEWAL_COPY.ar.suspended)).not.toBeInTheDocument();
  });
});

describe('starting and submitting', () => {
  it.each([
    ['REJECTED', 'REJECTED'],
    ['EXPIRED', 'REVERIFICATION_REQUIRED'],
  ] as const)(
    'creates a fresh case after %s and reaches the document upload step',
    async (state, viewState) => {
      stub({ kase: kase({ state, documents: [doc()] }) });
      mock.onPost(CASE_URL).reply(() => {
        mock.onGet(CASE_URL).reply(200, kase({ id: 'renewed-case' }));
        return [201, { ...kase({ id: 'renewed-case' }), created: true }];
      });
      renderScreen();
      fireEvent.click(
        await screen.findByRole('button', { name: STATE_COPY.en[viewState].cta as string }),
      );
      await screen.findByTestId('verification-EVIDENCE_REQUIRED');
      expect(screen.getByLabelText(UI_COPY.en.uploadLabel)).toBeInTheDocument();
      expect(mock.history.post.map((request) => request.url)).toEqual([CASE_URL]);
      expect(
        screen.queryByRole('button', { name: UI_COPY.en.contactSupport }),
      ).not.toBeInTheDocument();
    },
  );

  it('starts missing identity verification after an admin returns the application for correction', async () => {
    stub({
      caps: caps(['MANAGE_VERIFICATION', 'COMPLETE_ONBOARDING'], 'ONBOARDING_INCOMPLETE'),
    });
    mock.onPost(CASE_URL).reply(() => {
      mock.onGet(CASE_URL).reply(200, kase());
      return [201, { ...kase(), created: true }];
    });
    renderScreen();

    fireEvent.click(
      await screen.findByRole('button', { name: STATE_COPY.en.NOT_STARTED.cta as string }),
    );
    await screen.findByTestId('verification-EVIDENCE_REQUIRED');
    expect(screen.getByLabelText(UI_COPY.en.uploadLabel)).toBeInTheDocument();
    expect(screen.getByTestId('axis-onboardingComplete')).toHaveAttribute('data-active', 'false');
    expect(screen.getByTestId('axis-workAccessActive')).toHaveAttribute('data-active', 'false');
  });

  it.each([
    ['case creation', { case: null }],
    ['upload', kase()],
    ['submission', kase({ documents: [doc()] })],
    ['resubmission', kase({ state: 'ACTION_REQUIRED', documents: [doc()] })],
  ])(
    'offers no %s action when the server withholds MANAGE_VERIFICATION',
    async (_action, response) => {
      stub({ caps: caps([]), kase: response });
      renderScreen();
      await screen.findByTestId('verification-axes');
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByLabelText(UI_COPY.en.uploadLabel)).not.toBeInTheDocument();
    },
  );

  it('starts a case from the not-started screen', async () => {
    let started = false;
    stub({ kase: { case: null } });
    mock.onPost(CASE_URL).reply(() => {
      started = true;
      return [200, kase()];
    });
    renderScreen();

    fireEvent.click(
      await screen.findByRole('button', { name: STATE_COPY.en.NOT_STARTED.cta as string }),
    );
    await waitFor(() => expect(started).toBe(true));
  });

  it('submits when everything is supplied', async () => {
    let submitted = false;
    stub({ kase: kase({ documents: [doc()] }) });
    mock.onPost(`${CASE_URL}/submit`).reply(() => {
      submitted = true;
      return [200, {}];
    });
    renderScreen();

    fireEvent.click(
      await screen.findByRole('button', { name: STATE_COPY.en.READY_TO_SUBMIT.cta as string }),
    );
    await waitFor(() => expect(submitted).toBe(true));
  });

  it.each(['en', 'ar'] as const)(
    'resubmits corrected identity evidence with the reviewer reason still visible in %s',
    async (lang) => {
      let submitted = false;
      stub({
        caps: caps(['MANAGE_VERIFICATION', 'COMPLETE_ONBOARDING'], 'ONBOARDING_INCOMPLETE'),
        kase: kase({
          state: 'ACTION_REQUIRED',
          documents: [doc({ superseded: true }), doc({ id: 'replacement' })],
          latestDecision: {
            outcome: 'ACTION_REQUIRED',
            reasonCode: 'DOCUMENT_ILLEGIBLE',
            decidedAt: '2026-08-02T00:00:00.000Z',
          },
        }),
      });
      mock.onPost(`${CASE_URL}/submit`).reply(() => {
        submitted = true;
        mock
          .onGet(CASE_URL)
          .reply(200, kase({ state: 'SUBMITTED', documents: [doc({ id: 'replacement' })] }));
        return [200, {}];
      });
      renderScreen(lang);

      const submit = await screen.findByRole('button', { name: UI_COPY[lang].resubmit });
      expect(screen.getByTestId('verification-reason')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: STATE_COPY[lang].CHANGES_REQUESTED.cta as string }),
      ).toBeInTheDocument();
      fireEvent.click(submit);
      await waitFor(() => expect(submitted).toBe(true));
      await screen.findByTestId('verification-PENDING_REVIEW');
      expect(screen.queryByLabelText(UI_COPY[lang].uploadLabel)).not.toBeInTheDocument();
      expect(screen.getByTestId('axis-workAccessActive')).toHaveAttribute('data-active', 'false');
      expect(screen.getByRole('link', { name: UI_COPY[lang].returnToApplication })).toHaveAttribute(
        'href',
        '/provider/profile',
      );
    },
  );

  describe.each(['DRAFT', 'ACTION_REQUIRED'] as const)(
    'required-slot submission from %s',
    (state) => {
      it.each(['PENDING', 'SCAN_FAILED', 'QUARANTINED', 'REJECTED'] as const)(
        'submits required clean evidence while keeping an optional %s file restricted',
        async (scanState) => {
          const documents = [
            doc(),
            doc({
              id: 'optional',
              kind: 'CATEGORY_LICENSE',
              serviceCategoryId: 'optional-category',
              scanState,
            }),
          ];
          stub({ kase: kase({ state, documents }) });
          mock.onPost(`${CASE_URL}/submit`).reply(() => {
            mock.onGet(CASE_URL).reply(200, kase({ state: 'SUBMITTED', documents }));
            return [200, {}];
          });
          renderScreen();
          await screen.findByTestId('verification-axes');
          expect(screen.getByTestId('document-optional')).toHaveAttribute('data-scan', scanState);
          const submit = screen.queryByRole('button', {
            name:
              state === 'DRAFT'
                ? (STATE_COPY.en.READY_TO_SUBMIT.cta as string)
                : UI_COPY.en.resubmit,
          });
          expect(submit).toBeEnabled();
          fireEvent.click(submit!);
          await screen.findByTestId('verification-PENDING_REVIEW');
          expect(
            mock.history.post.filter((request) => request.url === `${CASE_URL}/submit`),
          ).toHaveLength(1);
          expect(screen.getByTestId('document-optional')).toHaveAttribute('data-scan', scanState);
          expect(screen.getByTestId('axis-workAccessActive')).toHaveAttribute(
            'data-active',
            'false',
          );
        },
      );

      it.each(['PENDING', 'SCAN_FAILED', 'QUARANTINED', 'REJECTED'] as const)(
        'keeps required %s evidence blocked even when submit appears in a stale action list',
        async (scanState) => {
          stub({
            kase: kase({ state, availableActions: ['submit'], documents: [doc({ scanState })] }),
          });
          renderScreen();
          await screen.findByTestId('verification-axes');
          expect(
            screen.queryByRole('button', { name: STATE_COPY.en.READY_TO_SUBMIT.cta as string }),
          ).not.toBeInTheDocument();
          expect(
            screen.queryByRole('button', { name: UI_COPY.en.resubmit }),
          ).not.toBeInTheDocument();
          expect(screen.getByTestId('document-d1')).toHaveAttribute('data-scan', scanState);
          expect(mock.history.post).toHaveLength(0);
        },
      );

      it.each([
        ['superseded', doc({ superseded: true })],
        [
          'another category',
          doc({ kind: 'CATEGORY_LICENSE', serviceCategoryId: 'optional-category' }),
        ],
      ])(
        'does not substitute %s clean evidence for the current requirement',
        async (_label, document) => {
          stub({ kase: kase({ state, availableActions: ['submit'], documents: [document] }) });
          renderScreen();
          await screen.findByTestId('verification-axes');
          expect(
            screen.queryByRole('button', { name: STATE_COPY.en.READY_TO_SUBMIT.cta as string }),
          ).not.toBeInTheDocument();
          expect(
            screen.queryByRole('button', { name: UI_COPY.en.resubmit }),
          ).not.toBeInTheDocument();
          expect(mock.history.post).toHaveLength(0);
        },
      );
    },
  );

  it('does not offer resubmission when the server action list is empty', async () => {
    stub({ kase: kase({ state: 'ACTION_REQUIRED', documents: [doc()], availableActions: [] }) });
    renderScreen();
    await screen.findByTestId('verification-CHANGES_REQUESTED');
    expect(screen.queryByRole('button', { name: UI_COPY.en.resubmit })).not.toBeInTheDocument();
    expect(screen.getByLabelText(UI_COPY.en.uploadLabel)).toBeInTheDocument();
  });

  it('shows a failed start and can retry without exposing the server error', async () => {
    stub({});
    mock.onPost(CASE_URL).replyOnce(500, { message: 'private storage path' });
    mock.onPost(CASE_URL).reply(() => {
      mock.onGet(CASE_URL).reply(200, kase());
      return [201, { ...kase(), created: true }];
    });
    renderScreen();

    fireEvent.click(
      await screen.findByRole('button', { name: STATE_COPY.en.NOT_STARTED.cta as string }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(UI_COPY.en.startFailed);
    expect(screen.queryByText('private storage path')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: STATE_COPY.en.NOT_STARTED.cta as string }));
    await screen.findByTestId('verification-EVIDENCE_REQUIRED');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a failed submission and retains the uploaded documents', async () => {
    stub({ kase: kase({ documents: [doc()] }) });
    mock.onPost(`${CASE_URL}/submit`).reply(422, { message: 'internal policy details' });
    renderScreen();

    fireEvent.click(
      await screen.findByRole('button', { name: STATE_COPY.en.READY_TO_SUBMIT.cta as string }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(UI_COPY.en.submitFailed);
    expect(screen.getByTestId('document-d1')).toBeInTheDocument();
    expect(screen.queryByText('internal policy details')).not.toBeInTheDocument();
  });

  it.each([
    ['en', false, ['ONBOARDING_INCOMPLETE'], 'profileRequired'],
    ['en', true, ['TERMS_NOT_ACCEPTED'], 'termsRequired'],
    ['ar', false, ['ONBOARDING_INCOMPLETE', 'TERMS_NOT_ACCEPTED'], 'profileAndTermsRequired'],
    ['ar', true, ['ONBOARDING_INCOMPLETE'], 'profileRequired'],
  ] as const)(
    'explains server application blockers in %s with V2=%s',
    async (lang, enabled, codes, copyKey) => {
      window.localStorage.setItem('hsm.ff.providerOnboardingV2', String(enabled));
      stub({ kase: kase({ documents: [doc()] }) });
      mock.onPost(`${CASE_URL}/submit`).reply(422, {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'private server explanation',
          details: { blockers: codes.map((code) => ({ code, field: 'private field detail' })) },
        },
      });
      renderScreen(lang);

      fireEvent.click(
        await screen.findByRole('button', { name: STATE_COPY[lang].READY_TO_SUBMIT.cta as string }),
      );
      expect(await screen.findByRole('alert')).toHaveTextContent(UI_COPY[lang][copyKey]);
      expect(screen.getByRole('link', { name: UI_COPY[lang].returnToApplication })).toHaveAttribute(
        'href',
        enabled ? '/provider/onboarding' : '/provider/profile',
      );
      expect(screen.getByTestId('document-d1')).toBeInTheDocument();
      expect(
        screen.queryByText(/private server explanation|private field detail/),
      ).not.toBeInTheDocument();
    },
  );

  it.each([
    [403, [{ code: 'ONBOARDING_INCOMPLETE' }]],
    [422, { code: 'ONBOARDING_INCOMPLETE' }],
    [422, [{ code: 'UNKNOWN_SERVER_RULE' }, null, 'ONBOARDING_INCOMPLETE']],
  ])(
    'keeps the safe generic failure for unrecognized application errors: %s %s',
    async (status, blockers) => {
      stub({ kase: kase({ documents: [doc()] }) });
      mock.onPost(`${CASE_URL}/submit`).reply(status as number, {
        success: false,
        error: { code: 'VALIDATION_ERROR', details: { blockers } },
      });
      renderScreen();

      fireEvent.click(
        await screen.findByRole('button', { name: STATE_COPY.en.READY_TO_SUBMIT.cta as string }),
      );
      expect(await screen.findByRole('alert')).toHaveTextContent(UI_COPY.en.submitFailed);
      expect(
        screen.queryByRole('link', { name: UI_COPY.en.returnToApplication }),
      ).not.toBeInTheDocument();
    },
  );

  it.each([false, true])(
    'returns pending identity review to the unfinished application with V2=%s',
    async (enabled) => {
      window.localStorage.setItem('hsm.ff.providerOnboardingV2', String(enabled));
      stub({
        caps: caps(['MANAGE_VERIFICATION', 'COMPLETE_ONBOARDING'], 'ONBOARDING_INCOMPLETE'),
        kase: kase({ state: 'SUBMITTED', documents: [doc()] }),
      });
      renderScreen();

      await screen.findByTestId('verification-PENDING_REVIEW');
      expect(screen.getByRole('status')).toHaveTextContent(UI_COPY.en.applicationNext);
      expect(screen.getByRole('link', { name: UI_COPY.en.returnToApplication })).toHaveAttribute(
        'href',
        enabled ? '/provider/onboarding' : '/provider/profile',
      );
      expect(screen.getByTestId('axis-workAccessActive')).toHaveAttribute('data-active', 'false');
    },
  );

  it('refreshes a pending required scan and exposes submission when it clears', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    stub({});
    let reads = 0;
    mock.onGet(CASE_URL).reply(() => [
      200,
      kase({
        documents: [doc({ scanState: reads++ === 0 ? 'PENDING' : 'CLEAN' })],
      }),
    ]);
    renderScreen();

    await screen.findByTestId('verification-SCANNING');
    expect(screen.queryByLabelText(UI_COPY.en.uploadLabel)).not.toBeInTheDocument();
    await screen.findByTestId('verification-READY_TO_SUBMIT', {}, { timeout: 3500 });
    expect(
      screen.getByRole('button', { name: STATE_COPY.en.READY_TO_SUBMIT.cta as string }),
    ).toBeInTheDocument();
  });

  it('explains the security check without a time promise and provides refresh and support', async () => {
    stub({ kase: kase({ documents: [doc({ scanState: 'PENDING' })] }) });
    renderScreen('ar');
    const section = await screen.findByTestId('verification-SCANNING');
    expect(section).toHaveTextContent(STATE_COPY.ar.SCANNING.body);
    expect(section).not.toHaveTextContent('لحظات');
    expect(section).not.toHaveTextContent('لا حاجة لفعل أي شيء');
    expect(screen.queryByLabelText(UI_COPY.ar.uploadLabel)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: STATE_COPY.ar.READY_TO_SUBMIT.cta as string }),
    ).not.toBeInTheDocument();

    mock.onGet(CASE_URL).reply(200, kase({ documents: [doc()] }));
    fireEvent.click(screen.getByRole('button', { name: UI_COPY.ar.refresh }));
    await screen.findByTestId('verification-READY_TO_SUBMIT');
    expect(mock.history.post).toHaveLength(0);
  });

  it('opens support for a pending scan without altering or submitting the document', async () => {
    stub({ kase: kase({ documents: [doc({ scanState: 'PENDING' })] }) });
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: UI_COPY.en.contactSupport }));
    expect(screen.getByTestId('verification-test-location')).toHaveTextContent('/provider/support');
    expect(mock.history.post).toHaveLength(0);
  });

  it.each([
    ['en', 'DRAFT', 'READY_TO_SUBMIT'],
    ['ar', 'DRAFT', 'READY_TO_SUBMIT'],
    ['en', 'ACTION_REQUIRED', 'CHANGES_REQUESTED'],
    ['ar', 'ACTION_REQUIRED', 'CHANGES_REQUESTED'],
  ] as const)(
    'recovers the same document from a technical scan failure in %s/%s without another upload',
    async (lang, state, recoveredState) => {
      const upload = vi.spyOn(verificationApi, 'uploadEvidence').mockResolvedValue({} as never);
      stub({ kase: kase({ state, documents: [doc({ scanState: 'SCAN_FAILED' })] }) });
      renderScreen(lang);
      const section = await screen.findByTestId('verification-SCAN_RETRY_PENDING');
      expect(section).toHaveTextContent(STATE_COPY[lang].SCAN_RETRY_PENDING.body);
      expect(screen.getByTestId('document-d1')).toHaveAttribute('data-scan', 'SCAN_FAILED');
      expect(screen.getByRole('button', { name: UI_COPY[lang].refresh })).toBeEnabled();
      expect(screen.getByRole('button', { name: UI_COPY[lang].contactSupport })).toBeEnabled();
      expect(screen.queryByLabelText(UI_COPY[lang].uploadLabel)).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: STATE_COPY[lang].EVIDENCE_UNUSABLE.cta as string }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: STATE_COPY[lang].READY_TO_SUBMIT.cta as string }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: UI_COPY[lang].resubmit }),
      ).not.toBeInTheDocument();
      expect(mock.history.post).toHaveLength(0);

      mock.onGet(CASE_URL).reply(200, kase({ state, documents: [doc()] }));
      fireEvent.click(screen.getByRole('button', { name: UI_COPY[lang].refresh }));
      await screen.findByTestId(`verification-${recoveredState}`);
      expect(screen.getByTestId('document-d1')).toHaveAttribute('data-scan', 'CLEAN');
      expect(
        screen.getByRole('button', {
          name:
            state === 'DRAFT'
              ? (STATE_COPY[lang].READY_TO_SUBMIT.cta as string)
              : UI_COPY[lang].resubmit,
        }),
      ).toBeEnabled();
      expect(upload).not.toHaveBeenCalled();
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it('observes an automatic scan retry completing while the provider keeps the page open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    stub({ kase: kase({ documents: [doc({ scanState: 'SCAN_FAILED' })] }) });
    renderScreen();
    await screen.findByTestId('verification-SCAN_RETRY_PENDING');
    mock.onGet(CASE_URL).reply(200, kase({ documents: [doc()] }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    await screen.findByTestId('verification-READY_TO_SUBMIT');
    expect(screen.getByTestId('document-d1')).toHaveAttribute('data-scan', 'CLEAN');
    expect(mock.history.post).toHaveLength(0);
  });

  it('explains a technical failure while allowing an unrelated missing document to be added', async () => {
    stub({
      kase: kase({
        requirements: [
          { kind: 'INDIVIDUAL_IDENTITY', serviceCategoryId: null },
          { kind: 'BUSINESS_REGISTRATION', serviceCategoryId: null },
        ],
        documents: [doc({ scanState: 'SCAN_FAILED' })],
      }),
    });
    renderScreen();
    await screen.findByTestId('verification-EVIDENCE_REQUIRED');
    expect(screen.getByTestId('verification-documents')).toHaveTextContent(
      UI_COPY.en.scanRetryNote,
    );
    expect(
      within(screen.getByTestId('verification-documents')).queryByRole('button'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: STATE_COPY.en.EVIDENCE_REQUIRED.cta as string }),
    ).toBeEnabled();
    expect(
      screen.queryByRole('button', { name: STATE_COPY.en.READY_TO_SUBMIT.cta as string }),
    ).not.toBeInTheDocument();
  });

  it('does not invent an evidence or submit operation for an unknown case state', async () => {
    stub({
      kase: kase({ state: 'FUTURE_STATE', documents: [doc()], availableActions: ['submit'] }),
    });
    renderScreen();
    await screen.findByTestId('verification-UNAVAILABLE');
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: UI_COPY.en.refresh })).toBeEnabled();
    expect(screen.queryByLabelText(UI_COPY.en.uploadLabel)).not.toBeInTheDocument();
    expect(mock.history.post).toHaveLength(0);
  });

  it('replaces the selected business document using its real kind', async () => {
    const upload = vi.spyOn(verificationApi, 'uploadEvidence').mockResolvedValue({} as never);
    stub({
      kase: kase({
        state: 'ACTION_REQUIRED',
        requirements: [
          { kind: 'BUSINESS_REGISTRATION', serviceCategoryId: null },
          { kind: 'AUTHORIZED_REPRESENTATIVE_IDENTITY', serviceCategoryId: null },
        ],
        documents: [
          doc({ id: 'registration', kind: 'BUSINESS_REGISTRATION' }),
          doc({ id: 'representative', kind: 'AUTHORIZED_REPRESENTATIVE_IDENTITY' }),
        ],
      }),
    });
    renderScreen();
    const list = await screen.findByTestId('verification-documents');
    const replacementButtons = within(list).getAllByRole('button');
    fireEvent.click(replacementButtons[1]);
    const file = new File(['replacement'], 'representative.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText(UI_COPY.en.uploadLabel), { target: { files: [file] } });
    await waitFor(() =>
      expect(upload).toHaveBeenCalledWith(
        expect.objectContaining({
          file,
          kind: 'AUTHORIZED_REPRESENTATIVE_IDENTITY',
          serviceCategoryId: null,
        }),
      ),
    );
  });

  it.each([
    ['DRAFT', 'EVIDENCE_REQUIRED'],
    ['ACTION_REQUIRED', 'CHANGES_REQUESTED'],
  ] as const)(
    'opens the hidden picker through the visible %s action',
    async (caseState, viewState) => {
      stub({ kase: kase({ state: caseState, documents: [] }) });
      renderScreen();
      await screen.findByTestId(`verification-${viewState}`);

      const input = screen.getByLabelText(UI_COPY.en.uploadLabel);
      expect(input).toHaveAttribute('type', 'file');
      // Identity evidence has a narrower allowlist than the public profile photo.
      // Advertising WebP here lets providers choose a file the upload API refuses.
      expect(input).toHaveAttribute('accept', 'image/jpeg,image/png,application/pdf');
      expect(input).toHaveAttribute('hidden');
      expect(input).not.toBeVisible();
      const opener = screen.getByRole('button', { name: STATE_COPY.en[viewState].cta as string });
      expect(opener).toBeVisible();
      expect(opener).toBeEnabled();
      const openPicker = vi.spyOn(input, 'click');
      fireEvent.click(opener);
      expect(openPicker).toHaveBeenCalledOnce();
    },
  );
});

describe('Arabic', () => {
  it('renders the Arabic copy and marks the direction', async () => {
    stub({ kase: kase({ documents: [] }) });
    renderScreen('ar');

    const section = await screen.findByTestId('verification-EVIDENCE_REQUIRED');
    expect(section).toHaveTextContent(STATE_COPY.ar.EVIDENCE_REQUIRED.title);
    expect(section).toHaveAttribute('dir', 'rtl');
  });

  it('translates the axis labels too', async () => {
    stub({ profile: PROFILE({ topPro: true }) });
    renderScreen('ar');

    const axes = await screen.findByTestId('verification-axes');
    expect(within(axes).getByTestId('axis-identityVerified')).toHaveTextContent(
      AXIS_COPY.ar.identityVerified,
    );
    expect(screen.getByTestId('axis-featured')).toHaveTextContent(AXIS_COPY.ar.featured);
  });

  it('translates the reviewer reason', async () => {
    stub({
      kase: kase({
        state: 'ACTION_REQUIRED',
        latestDecision: {
          outcome: 'ACTION_REQUIRED',
          reasonCode: 'DOCUMENT_ILLEGIBLE',
          decidedAt: '2026-08-02T00:00:00.000Z',
        },
      }),
    });
    renderScreen('ar');

    const reason = await screen.findByTestId('verification-reason');
    expect(reason.textContent ?? '').toMatch(/[؀-ۿ]/);
  });
});

describe('the file picker exists only where it can be used', () => {
  it.each([
    ['SCAN_RETRY_PENDING', { kase: kase({ documents: [doc({ scanState: 'SCAN_FAILED' })] }) }],
    ['PENDING_REVIEW', { kase: kase({ state: 'SUBMITTED' }) }],
    [
      'VERIFIED_ACTIVE',
      { caps: caps(['SUBMIT_BID', 'MANAGE_VERIFICATION']), kase: kase({ state: 'VERIFIED' }) },
    ],
    ['SUSPENDED', { caps: caps([], 'PROVIDER_SUSPENDED') }],
    ['SCANNING', { kase: kase({ documents: [doc({ scanState: 'PENDING' })] }) }],
  ])('is absent in %s', async (state, options) => {
    // A file input is exposed as a BUTTON to assistive technology. Leaving it
    // mounted puts a "choose a file" control in the tab order of a screen
    // where uploading does nothing.
    stub(options as Parameters<typeof stub>[0]);
    renderScreen();
    await screen.findByTestId(`verification-${state}`);

    expect(screen.queryByLabelText(UI_COPY.en.uploadLabel)).not.toBeInTheDocument();
  });

  it.each([
    ['EVIDENCE_REQUIRED', { kase: kase({ documents: [] }) }],
    ['EVIDENCE_UNUSABLE', { kase: kase({ documents: [doc({ scanState: 'QUARANTINED' })] }) }],
    ['CHANGES_REQUESTED', { kase: kase({ state: 'ACTION_REQUIRED' }) }],
  ])('is present in %s', async (state, options) => {
    stub(options as Parameters<typeof stub>[0]);
    renderScreen();
    await screen.findByTestId(`verification-${state}`);

    expect(screen.getByLabelText(UI_COPY.en.uploadLabel)).toBeInTheDocument();
  });
});
