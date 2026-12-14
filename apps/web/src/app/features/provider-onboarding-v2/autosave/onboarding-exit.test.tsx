import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { api } from '../../../../lib/api';
import {
  mockWorkAreaCities,
  WORK_AREA_MARKETS_FIXTURE,
} from '../../../../test-support/work-area-fixtures';
import { providerQueryKeys } from '../../../../lib/provider/query-keys';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { OnboardingTaskScreen } from '../components/OnboardingTaskScreen';
import { ProviderOnboardingAutosaveProvider } from './ProviderOnboardingAutosaveProvider';
import { EXIT_COPY } from '../copy/exit-copy';

// Sprint 9B.28 — every exit control flushes.
//
// docs/sprint-09b28/PROVIDER_ONBOARDING_PERSISTENCE_MOBILE_FIRST.md
//
// This is the file that would have caught the original bug, and the reason the
// previous suites did not is worth stating: they asserted the CHIP. A test
// that waits for "Saved" and then clicks Close passes on the broken build,
// because the chip was left over from an earlier write and the click navigated
// before the debounce fired. So nothing here reads a label. Each case makes an
// edit, leaves IMMEDIATELY — inside the debounce window, with no waiting — and
// asserts against `mock.history.patch`: what actually reached the wire, and
// that it reached it BEFORE the route changed.

const HUB_URL = '/v1/me/provider/onboarding/hub';
const PATCH = /\/v1\/me\/provider\/onboarding\/steps\/([A-Z_]+)$/;

const hubTask = (id: string, group: string) => ({
  id,
  group,
  status: 'AVAILABLE',
  title: id,
  description: id,
});

const HUB = {
  tasks: [
    hubTask('BASICS_IDENTITY', 'BASICS'),
    hubTask('SERVICES_EXPERIENCE', 'SERVICES'),
    hubTask('WORK_AREA', 'COVERAGE'),
    hubTask('WORKING_HOURS', 'COVERAGE'),
    hubTask('PORTFOLIO', 'PROFILE'),
    hubTask('REVIEW_SUBMISSION', 'REVIEW'),
  ],
  progress: { complete: 0, total: 6 },
  nextAction: { kind: 'COMPLETE_TASK', taskId: 'BASICS_IDENTITY' },
  status: 'DRAFT',
};

const DRAFT = (version = 3) => ({
  state: 'DRAFT',
  currentStep: 'IDENTITY',
  steps: [],
  completedSteps: [],
  percentComplete: 0,
  nextAction: { kind: 'COMPLETE_STEP', step: 'IDENTITY' },
  complete: false,
  missing: [],
  version,
  policyVersion: 'p',
  lastSavedAt: null,
  editable: true,
  data: {
    providerType: 'INDIVIDUAL',
    legalBusinessName: null,
    displayName: 'Pat Provider',
    profileImageUrl: null,
    phoneNumber: null,
    headline: null,
    bio: null,
    serviceAreaCity: null,
    serviceAreaCountry: null,
    serviceAreaRadiusKm: null,
    serviceAreaLat: null,
    serviceAreaLng: null,
    availability: [],
    timezone: null,
    yearsOfExperience: null,
    specialties: [],
    serviceCategoryIds: [],
    serviceAreaCountryCode: 'SY',
    radiusPolicy: { suggestedKm: 25, minKm: 1, maxKm: 100, basedOn: 'CAR' },
    serviceAreaExpansion: {
      show: false,
      allowedMaxKm: 100,
      baseMaxKm: 100,
      currentTier: null,
      nextTier: null,
      progress: [],
      reasonCodes: ['FEATURE_DISABLED'],
      policyVersion: null,
    },
    resolvedTimezone: { resolved: null, display: null, needsConfirmation: false },
    equipment: [],
    transportModes: [],
    primaryServiceCategoryId: null,
    professionSince: null,
  },
});

/** The public projection the portfolio screen previews. Served by the SERVER,
 *  so it has to be mocked as its own resource rather than derived here. */
const PREVIEW = {
  profile: {
    displayName: 'Pat Provider',
    initials: 'PP',
    avatarUrl: null,
    about: { headline: null, bio: null },
    area: { city: 'Damascus', country: 'Syria' },
    standing: { ratingAvg: null, reviewCount: 0, completedJobs: 0, verified: false },
    portfolio: [],
    services: [],
  },
  awaitingReviewCount: 0,
  publicProfileRouteAvailable: false,
  moderationReviewAvailable: false,
};

let mock: MockAdapter;

beforeEach(() => {
  mock = new MockAdapter(api);
  mockWorkAreaCities(mock);
  mock.onGet('/v1/me/provider/onboarding/markets').reply(200, {
    markets: WORK_AREA_MARKETS_FIXTURE,
    selectedCountryCode: 'SY',
    locationSuggestionAvailable: false,
  });
  mock.onGet(HUB_URL).reply(200, HUB);
  mock.onGet(/\/onboarding\/draft$/).reply(200, DRAFT());
  mock
    .onGet(/\/onboarding\/review/)
    .reply(200, { groups: [], draftVersion: 3, deferredSteps: [], canSubmit: false });
  mock.onGet(/\/service-categories|\/equipment/).reply(200, []);
  // The side resources the portfolio screen needs. Given their REAL shapes:
  // a blanket `{}` satisfies the request and then crashes the component that
  // destructures the response, which looks like a component bug.
  mock.onGet(/\/public-profile\/preview/).reply(200, PREVIEW);
  mock.onGet(/\/portfolio/).reply(200, { items: [], remainingSlots: 10, maxItems: 10 });
  mock.onPatch(PATCH).reply(200, DRAFT(4));
});

afterEach(() => {
  mock.restore();
  window.localStorage.clear();
  vi.useRealTimers();
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderTask(taskId: string, lang: 'en' | 'ar' = 'en', hash = '') {
  window.localStorage.setItem('hsm.lang', lang);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(providerQueryKeys.onboarding.draft(), DRAFT());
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
          { index: true, element: <LocationProbe /> },
          { path: ':taskId', element: <OnboardingTaskScreen /> },
        ],
      },
      { path: '*', element: <LocationProbe /> },
    ],
    { initialEntries: ['/provider/onboarding', `/provider/onboarding/${taskId}${hash}`] },
  );
  render(
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <RouterProvider router={router} />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  return { client, router };
}

const patchesFor = (step: string) =>
  mock.history.patch.filter((r) => (r.url ?? '').endsWith(`/steps/${step}`));

const onHub = () => screen.queryByTestId('location')?.textContent === '/provider/onboarding';

/** Each task, the control that edits it, and the step that edit belongs to.
 *
 *  The controls are the REAL ones — `field-displayName`, `radius-slider`,
 *  `title-input` — committed the way the screen commits them (blur for text,
 *  change for the slider). A synthetic control here would prove the
 *  coordinator works and leave the screens' own exit wiring untested, which is
 *  the gap that let this ship. */
const TASKS = [
  {
    id: 'BASICS_IDENTITY',
    step: 'IDENTITY',
    edit: async () => {
      const field = await screen.findByTestId('field-displayName');
      fireEvent.change(field, { target: { value: 'Edited Immediately' } });
      fireEvent.blur(field);
    },
  },
  {
    id: 'WORK_AREA',
    step: 'LOCATION',
    edit: async () => {
      // SUPERSEDED: the radius slider. The approved screen STATES the radius
      // and explains that it follows the transport answer, so the one field
      // left to protect is the city — and it is the one with half-typed state,
      // which is exactly what the exit contract exists for.
      const city = await screen.findByTestId('service-area-city');
      await waitFor(() => expect(city).toBeEnabled());
      fireEvent.change(city, { target: { value: 'sy-aleppo' } });
    },
  },
  {
    id: 'PORTFOLIO',
    step: 'PROFILE',
    edit: async () => {
      // SUPERSEDED: the title input. It is server-owned under ruling C1 and the
      // approved profile screen shows it rather than editing it, so the bio is
      // the field with half-typed state to protect here.
      const bio = await screen.findByTestId('bio-input');
      fireEvent.change(bio, { target: { value: 'A long enough bio to be worth protecting.' } });
    },
  },
  {
    id: 'WORKING_HOURS',
    step: 'AVAILABILITY',
    edit: async () => {
      // SUPERSEDED: the timezone picker, which the approved screen does not
      // draw. Applying a window to the selected days is the write this screen
      // makes now, and it commits through the same coordinator.
      fireEvent.click(await screen.findByTestId('day-toggle-1'));
      fireEvent.click(screen.getByTestId('apply-to-selected'));
    },
  },
  {
    id: 'SERVICES_EXPERIENCE',
    step: 'EXPERIENCE',
    // Sprint 09B.29 Phase 5A — this task is TWO approved screens, and the
    // EXPERIENCE step belongs to the second. The exit contract is unchanged;
    // the test simply has to open the half that owns the edit it is making.
    hash: '#experience',
    edit: async () => {
      // The approved screen replaced the start-year field with a stepper, which
      // commits on PRESS: there is no half-typed state to protect, which is
      // the same reason the timezone picker above commits on change.
      const increase = await screen.findByTestId('experience-years-increase');
      fireEvent.click(increase);
    },
  },
] as const;

describe('leaving a task never loses the edit that was still resting', () => {
  for (const t of TASKS) {
    it(`${t.id}: header Close flushes ${t.step} BEFORE navigating`, async () => {
      renderTask(t.id, 'en', 'hash' in t ? t.hash : '');
      await screen.findByTestId(`task-screen-${t.id}`);
      await t.edit();

      // No waiting. This is the whole point — the debounce is 900ms and the
      // provider is leaving now.
      expect(patchesFor(t.step)).toHaveLength(0);
      fireEvent.click(screen.getByTestId('onboarding-v2-close'));

      await waitFor(() => expect(patchesFor(t.step).length).toBeGreaterThan(0));
      await waitFor(() => expect(onHub()).toBe(true));
    });

    it(`${t.id}: "Back to tasks" flushes ${t.step} BEFORE navigating`, async () => {
      renderTask(t.id, 'en', 'hash' in t ? t.hash : '');
      await screen.findByTestId(`task-screen-${t.id}`);
      await t.edit();

      const back = screen.getByRole('button', { name: /back to tasks/i });
      fireEvent.click(back);

      await waitFor(() => expect(patchesFor(t.step).length).toBeGreaterThan(0));
      await waitFor(() => expect(onHub()).toBe(true));
    });
  }
});

describe('a failed flush keeps the provider on the task', () => {
  it.each(['discard', 'retry'] as const)(
    'recovers a failed Browser Back with %s and preserves the original history entry',
    async (recovery) => {
      let recovered = false;
      mock
        .onPatch(PATCH)
        .reply(() => (recovered ? [200, DRAFT(4)] : [500, { code: 'INTERNAL_ERROR' }]));
      const { router } = renderTask('BASICS_IDENTITY');
      const input = await screen.findByTestId('field-displayName');
      fireEvent.change(input, { target: { value: 'Pending before browser Back' } });
      await act(async () => {
        await router.navigate(-1);
      });
      await screen.findByTestId('onboarding-exit-blocked');
      expect(onHub()).toBe(false);
      const attempts = patchesFor('IDENTITY').length;

      recovered = recovery === 'retry';
      fireEvent.click(
        screen.getByTestId(
          recovery === 'discard' ? 'onboarding-exit-leave-unsaved' : 'onboarding-exit-retry',
        ),
      );
      await waitFor(() => expect(onHub()).toBe(true));
      expect(patchesFor('IDENTITY')).toHaveLength(attempts + (recovery === 'retry' ? 1 : 0));

      // Completing Back must use the pending POP, not push a duplicate hub
      // route: the task must still be the next Forward entry.
      await act(async () => {
        await router.navigate(1);
      });
      await screen.findByTestId('task-screen-BASICS_IDENTITY');
      expect(router.state.location.pathname).toBe('/provider/onboarding/BASICS_IDENTITY');
    },
  );

  it('lets the provider explicitly go back after a permanent 500 without another PATCH', async () => {
    mock.onPatch(PATCH).reply(500, { code: 'INTERNAL_ERROR' });
    renderTask('WORKING_HOURS', 'ar');
    await screen.findByTestId('task-screen-WORKING_HOURS');
    fireEvent.click(await screen.findByTestId('day-toggle-1'));
    fireEvent.click(screen.getByTestId('apply-to-selected'));
    fireEvent.click(screen.getByTestId('onboarding-v2-close'));
    await screen.findByTestId('onboarding-exit-blocked');
    const before = patchesFor('AVAILABILITY').length;
    expect(before).toBeGreaterThan(0);
    const leave = screen.getByTestId('onboarding-exit-leave-unsaved');
    expect(leave).toHaveTextContent(EXIT_COPY.ar.leaveWithoutSaving);
    fireEvent.click(leave);
    await waitFor(() => expect(onHub()).toBe(true));
    expect(patchesFor('AVAILABILITY')).toHaveLength(before);
  });

  it('stays put, explains why, and does NOT claim the data is saved', async () => {
    mock.onPatch(PATCH).reply(500, { code: 'INTERNAL_ERROR' });
    renderTask('BASICS_IDENTITY');
    await screen.findByTestId('task-screen-BASICS_IDENTITY');

    const input = await screen.findByTestId('field-displayName');
    fireEvent.change(input, { target: { value: 'Will not save' } });
    fireEvent.blur(input);
    fireEvent.click(screen.getByTestId('onboarding-v2-close'));

    const notice = await screen.findByTestId('onboarding-exit-blocked');
    expect(notice).toHaveAttribute('data-reason', 'error');
    // Still on the task.
    expect(onHub()).toBe(false);
    expect(screen.getByTestId('task-screen-BASICS_IDENTITY')).toBeInTheDocument();
    // And the notice interrupts rather than waiting to be noticed.
    expect(notice).toHaveAttribute('role', 'alert');
  });

  it.each([400, 422, 500])(
    'an explicit Retry after %s completes the exit once the server recovers',
    async (status) => {
      // Re-register from scratch: axios-mock-adapter keeps the handler that
      // beforeEach installed for this same matcher, and a `replyOnce` added
      // afterwards never gets reached.
      mock.resetHandlers();
      mock.onGet(HUB_URL).reply(200, HUB);
      mock.onGet(/\/onboarding\/draft$/).reply(200, DRAFT());
      let attempt = 0;
      mock.onPatch(PATCH).reply(() => {
        attempt += 1;
        return attempt === 1 ? [status, { code: 'SAVE_REJECTED' }] : [200, DRAFT(4)];
      });

      renderTask('BASICS_IDENTITY');
      await screen.findByTestId('task-screen-BASICS_IDENTITY');
      const input = await screen.findByTestId('field-displayName');
      fireEvent.change(input, { target: { value: 'Retried' } });
      fireEvent.blur(input);
      fireEvent.click(screen.getByTestId('onboarding-v2-close'));

      await screen.findByTestId('onboarding-exit-blocked');
      fireEvent.click(screen.getByTestId('onboarding-exit-retry'));

      await waitFor(() => expect(onHub()).toBe(true));
      // The value that finally landed is the one the provider typed.
      const last = patchesFor('IDENTITY').at(-1);
      expect(last?.data).toContain('Retried');
      expect(attempt).toBe(2);
    },
  );

  it('a 409 offers Reload, not Retry — retrying would overwrite the other writer', async () => {
    mock.onPatch(PATCH).reply(409, { code: 'CONFLICT', details: { expectedVersion: 9 } });
    renderTask('BASICS_IDENTITY');
    await screen.findByTestId('task-screen-BASICS_IDENTITY');
    const input = await screen.findByTestId('field-displayName');
    fireEvent.change(input, { target: { value: 'Conflicting' } });
    fireEvent.blur(input);
    fireEvent.click(screen.getByTestId('onboarding-v2-close'));

    const notice = await screen.findByTestId('onboarding-exit-blocked');
    expect(notice).toHaveAttribute('data-reason', 'conflict');
    expect(screen.getByTestId('onboarding-exit-reload')).toBeInTheDocument();
    expect(screen.queryByTestId('onboarding-exit-retry')).toBeNull();
    expect(onHub()).toBe(false);
  });

  it('"Keep editing" dismisses the notice and stays on the task', async () => {
    mock.onPatch(PATCH).reply(500);
    renderTask('BASICS_IDENTITY');
    await screen.findByTestId('task-screen-BASICS_IDENTITY');
    const input = await screen.findByTestId('field-displayName');
    fireEvent.change(input, { target: { value: 'x' } });
    fireEvent.blur(input);
    fireEvent.click(screen.getByTestId('onboarding-v2-close'));

    await screen.findByTestId('onboarding-exit-blocked');
    fireEvent.click(screen.getByTestId('onboarding-exit-stay'));
    await waitFor(() => expect(screen.queryByTestId('onboarding-exit-blocked')).toBeNull());
    expect(onHub()).toBe(false);
  });

  it('renders the blocked-exit reason in Arabic', async () => {
    mock.onPatch(PATCH).reply(500);
    renderTask('BASICS_IDENTITY', 'ar');
    await screen.findByTestId('task-screen-BASICS_IDENTITY');
    const input = await screen.findByTestId('field-displayName');
    fireEvent.change(input, { target: { value: 'x' } });
    fireEvent.blur(input);
    fireEvent.click(screen.getByTestId('onboarding-v2-close'));

    await screen.findByTestId('onboarding-exit-blocked');
    expect(screen.getByText(EXIT_COPY.ar.blockedTitle)).toBeInTheDocument();
  });
});

describe('repeated taps', () => {
  it('a second Close while the first is draining does not start a second write', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    mock.onPatch(PATCH).reply(async () => {
      await gate;
      return [200, DRAFT(4)];
    });

    renderTask('BASICS_IDENTITY');
    await screen.findByTestId('task-screen-BASICS_IDENTITY');
    const input = await screen.findByTestId('field-displayName');
    fireEvent.change(input, { target: { value: 'Once' } });
    fireEvent.blur(input);

    const close = screen.getByTestId('onboarding-v2-close');
    fireEvent.click(close);
    fireEvent.click(close);
    fireEvent.click(close);

    await waitFor(() => expect(patchesFor('IDENTITY').length).toBeGreaterThan(0));
    await act(async () => {
      release();
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(patchesFor('IDENTITY')).toHaveLength(1);
    await waitFor(() => expect(onHub()).toBe(true));
  });
});

describe('a keystroke reaches the coordinator before the blur does', () => {
  it('goes dirty on the first character, over a previous "Saved"', async () => {
    // Sprint 9B.28 — caught by the real-stack journey, not by a unit test,
    // which is why it is pinned here now.
    //
    // The text fields committed on BLUR only. Between the keystroke and the
    // blur the coordinator knew nothing, so the chip kept showing the PREVIOUS
    // write's "Saved" over text the server had never seen. Every exit control
    // happens to blur the field on its way to being clicked, so the DATA was
    // safe — but the status was not, and a status that lies about saved data
    // is the whole defect this sprint is named after.
    renderTask('BASICS_IDENTITY');
    await screen.findByTestId('task-screen-BASICS_IDENTITY');
    const field = await screen.findByTestId('field-displayName');

    // One complete save, so a real "Saved" exists to go stale.
    fireEvent.change(field, { target: { value: 'First value' } });
    fireEvent.blur(field);
    await waitFor(() =>
      expect(screen.getByTestId('task-save-status')).toHaveAttribute('data-status', 'saved'),
    );

    // Type again and do NOT blur.
    fireEvent.change(field, { target: { value: 'Second value' } });
    expect(screen.getByTestId('task-save-status')).not.toHaveAttribute('data-status', 'saved');
  });

  it('commits the character just typed, not the one before it', async () => {
    // `onCommit` takes the value as an argument for this reason: on a
    // keystroke the render closure still holds the previous value, so a
    // closure-read commit writes the text one character behind the screen.
    renderTask('BASICS_IDENTITY');
    await screen.findByTestId('task-screen-BASICS_IDENTITY');
    const field = await screen.findByTestId('field-displayName');

    fireEvent.change(field, { target: { value: 'Ada' } });
    fireEvent.click(screen.getByTestId('onboarding-v2-close'));

    await waitFor(() => expect(patchesFor('IDENTITY').length).toBeGreaterThan(0));
    expect(patchesFor('IDENTITY').at(-1)?.data).toContain('Ada');
  });
});

describe('REVIEW_SUBMISSION: the task that collects nothing', () => {
  it('exits immediately, with no write, because there is nothing queued', async () => {
    // The sixth task owns no autosaved field — consent is an explicit button,
    // not a form that saves as you go. Its exit must therefore be INSTANT.
    //
    // This is the other half of the guard's contract and the easier half to
    // get wrong: a flush-before-navigate that waits on a clean draft would
    // make every exit feel slow, and gating it on "is anything dirty?" is what
    // keeps it honest.
    renderTask('REVIEW_SUBMISSION');
    await screen.findByTestId('task-screen-REVIEW_SUBMISSION');

    fireEvent.click(screen.getByTestId('onboarding-v2-close'));

    await waitFor(() => expect(onHub()).toBe(true));
    expect(mock.history.patch).toHaveLength(0);
  });
});
