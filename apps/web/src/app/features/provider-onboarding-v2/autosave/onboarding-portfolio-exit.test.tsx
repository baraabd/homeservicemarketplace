import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import { AxiosError } from 'axios';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ProviderPortfolioItem } from '@homeservicemarketplace/contracts';

import { api } from '../../../../lib/api';
import { providerQueryKeys } from '../../../../lib/provider/query-keys';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { OnboardingTaskScreen } from '../components/OnboardingTaskScreen';
import { ProviderOnboardingAutosaveProvider } from './ProviderOnboardingAutosaveProvider';

// Sprint 09B.29 Phase 4 — THE PORTFOLIO UPLOAD IS UNSAVED WORK TOO.
//
// The avatar was taught to register with the exit contract first; the
// portfolio was left behind, and it is the WORSE of the two. An avatar upload
// interrupted mid-flight loses a photo the provider can pick again. A
// portfolio upload interrupted between the PUT and the attach leaves an object
// in the bucket that no row references and, before the reservation ledger,
// nothing could ever find (O-4).
//
// The same six interruptions apply, and for the same reasons:
//
//   component unmount     leaving the task unmounts PortfolioSection
//   route navigation      unmounts the task; the exit path never waited
//   hard reload           `beforeunload` was armed from queued text only
//   tab close             same as reload
//   logout                purges caches and unmounts
//   network interruption  already handled — the PUT rejects and the section
//                         renders its own retryable failure
//
// These tests fail with `trackWork` removed from the PortfolioSection mount.

const HUB_URL = '/v1/me/provider/onboarding/hub';

const preparePortfolioUpload = vi.fn();
const uploadPortfolioFile = vi.fn();

vi.mock('../../../../lib/provider/provider-portfolio-api', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../lib/provider/provider-portfolio-api')>();
  return {
    ...actual,
    preparePortfolioUpload: (...a: unknown[]) => preparePortfolioUpload(...a),
    uploadPortfolioFile: (...a: unknown[]) => uploadPortfolioFile(...a),
  };
});

const HUB = {
  tasks: [
    {
      id: 'PORTFOLIO',
      group: 'PROFILE',
      status: 'AVAILABLE',
      title: 'Public profile',
      description: 'Public profile',
    },
  ],
  progress: { complete: 0, total: 1 },
  nextAction: { kind: 'COMPLETE_TASK', taskId: 'PORTFOLIO' },
  status: 'DRAFT',
};

const DRAFT = (version = 3) => ({
  state: 'DRAFT',
  currentStep: 'PROFILE',
  steps: [],
  completedSteps: [],
  percentComplete: 0,
  nextAction: { kind: 'COMPLETE_STEP', step: 'PROFILE' },
  complete: false,
  missing: [],
  draftId: 'draft-portfolio-exit',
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
    professionalTitle: 'Electrician',
    bio: 'A bio that is comfortably longer than the forty character minimum.',
  },
});

const EMPTY_PORTFOLIO = { items: [], remainingSlots: 8, maxItems: 8 };

// The real `ProviderPublicProfilePreviewResponse` shape. An approximation here
// would be worse than no mock: the screen reads `profile.displayName`, so a
// flat object renders an error boundary and every assertion below becomes a
// test of the boundary rather than of the exit contract.
const PREVIEW = {
  profile: {
    displayName: 'Pat Provider',
    initials: 'PP',
    avatarUrl: null,
    about: { headline: 'Electrician', bio: 'A bio.' },
    area: { city: null, country: null },
    standing: { ratingAvg: 0, reviewCount: 0, completedJobs: 0, verified: false },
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
  mock.onGet(HUB_URL).reply(200, HUB);
  mock.onGet(/\/onboarding\/draft$/).reply(200, DRAFT());
  mock.onGet(/\/onboarding\/review/).reply(200, { groups: [], canSubmit: false });
  mock.onGet(/public-profile\/preview/).reply(200, PREVIEW);
  mock.onGet(/\/portfolio$/).reply(200, EMPTY_PORTFOLIO);
  mock.onPost(/\/portfolio$/).reply(201, EMPTY_PORTFOLIO);
  mock.onPatch(/\/onboarding\/steps\/[A-Z_]+$/).reply(200, DRAFT(4));
  mock.onGet(/\/service-categories|\/equipment/).reply(200, []);

  preparePortfolioUpload.mockResolvedValue({
    uploadUrl: 'http://api.test/v1/media/uploads/portfolio/ref/one.jpg?sig=x',
    fileUrl: 'http://api.test/v1/media/files/portfolio/ref/one.jpg',
    storageKey: 'portfolio/ref/one.jpg',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:preview');
  globalThis.URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  mock.restore();
  vi.clearAllMocks();
  window.localStorage.clear();
  vi.useRealTimers();
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderTask(lastSavedAt: string | null = null) {
  window.localStorage.setItem('hsm.lang', 'en');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(providerQueryKeys.onboarding.draft(), { ...DRAFT(), lastSavedAt });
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
    // Sprint 09B.29 Phase 5A — Task 5 is TWO approved screens, and the
    // uploader is on the second. The exit contract is unchanged; the test has
    // to open the half that owns the upload it starts.
    { initialEntries: ['/provider/onboarding/PORTFOLIO#portfolio'] },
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

/** Pick a file and confirm the publication acknowledgement, which is what
 *  arms the publish button. */
async function startPortfolioUpload(fileName = 'work.jpg') {
  // Sprint 09B.29 Phase 5A — the approved portfolio screen, whose upload
  // surface is one dashed box. The file input behind it is visually hidden and
  // keeps its accessible name, so it is still addressable; the consent gate
  // that follows is unchanged, because the server records WHICH wording was
  // agreed to and a create without it would be recording agreement to text
  // nobody saw.
  const input = (await screen.findByLabelText('Choose a photo file')) as HTMLInputElement;
  const file = new File([new Uint8Array([1, 2, 3])], fileName, { type: 'image/jpeg' });
  fireEvent.change(input, { target: { files: [file] } });

  const consent = await screen.findByRole('checkbox');
  fireEvent.click(consent);

  fireEvent.click(await screen.findByRole('button', { name: 'Add photo' }));
}

describe('Phase 4 — a portfolio upload is unsaved work for the exit contract', () => {
  it('continues after a real 503 only after recording the urgent ticket and durable incomplete photo reminder', async () => {
    preparePortfolioUpload.mockRejectedValue(
      Object.assign(new AxiosError('temporarily unavailable'), {
        response: {
          status: 503,
          data: { error: { code: 'DEPENDENCY_UNAVAILABLE', requestId: 'photo-fault-1' } },
        },
      }),
    );
    const deferred = {
      id: 'defer-photo',
      taskId: 'PORTFOLIO',
      incidentId: 'incident-photo',
      createdAt: '2026-12-12T06:00:00Z',
      pendingData: null,
    };
    const retained = { ...DRAFT(4), deferredSteps: [deferred] };
    mock.onPost('/v1/technical/incidents/report').reply(202, { id: 'incident-photo' });
    mock.onPost('/v1/me/provider/onboarding/deferred-steps').reply(() => {
      mock.onGet(/\/onboarding\/draft$/).reply(200, retained);
      return [200, retained];
    });
    const router = renderTask();
    await startPortfolioUpload();
    expect(await screen.findByTestId('technical-recovery-PORTFOLIO')).toHaveTextContent(
      'The photo was not saved',
    );
    // Reporting happens immediately, even when the user never chooses deferral.
    await waitFor(() =>
      expect(mock.history.post.filter((r) => r.url?.includes('/incidents/report'))).toHaveLength(1),
    );
    expect(mock.history.post.find((r) => r.url?.endsWith('/deferred-steps'))).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Continue and complete later' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/provider/onboarding'));
    const reports = mock.history.post.filter((r) => r.url?.includes('/incidents/report'));
    expect(reports).toHaveLength(1);
    expect(JSON.parse(reports[0].data)).toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      onboardingStep: 'PORTFOLIO',
      requestId: 'photo-fault-1',
    });
    expect(
      JSON.parse(mock.history.post.find((r) => r.url?.endsWith('/deferred-steps'))!.data),
    ).toEqual({ taskId: 'PORTFOLIO', incidentId: 'incident-photo', version: 3 });
    expect(uploadPortfolioFile).not.toHaveBeenCalled();
    await act(async () => {
      await router.navigate('/provider/onboarding/PORTFOLIO#portfolio');
    });
    expect(await screen.findByTestId('onboarding-deferred-steps')).toHaveTextContent(
      'choose and upload the photo again',
    );
    expect(screen.getByTestId('task-save-status')).toHaveAttribute('data-status', 'deferred');
    expect(screen.queryByTestId('portfolio-consent')).toBeNull();
  });

  it('keeps the selected photo and failed-exit guard when saving the follow-up itself fails', async () => {
    preparePortfolioUpload.mockRejectedValue(
      Object.assign(new AxiosError('unavailable'), { response: { status: 503 } }),
    );
    mock.onPost('/v1/technical/incidents/report').reply(503);
    const router = renderTask();
    await startPortfolioUpload();
    fireEvent.click(await screen.findByRole('button', { name: 'Continue and complete later' }));
    expect(
      await screen.findByText(
        'We could not record the follow-up yet. Your values have not been deleted. Keep this page open and retry.',
      ),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/provider/onboarding/PORTFOLIO');
    expect(screen.getByTestId('portfolio-consent')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('onboarding-v2-close'));
    await screen.findByTestId('onboarding-exit-blocked');
  });

  it('lets the provider explicitly skip the optional photo when the technical reminder is unavailable', async () => {
    preparePortfolioUpload.mockRejectedValue(
      Object.assign(new AxiosError('unavailable'), { response: { status: 503 } }),
    );
    mock.onPost('/v1/technical/incidents/report').reply(202, { id: 'photo-reminder' });
    mock.onPost('/v1/me/provider/onboarding/deferred-steps').reply(503);
    const router = renderTask();
    await startPortfolioUpload();
    fireEvent.click(await screen.findByRole('button', { name: 'Continue and complete later' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Continue without a photo reminder' }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/provider/onboarding'));
    expect(mock.history.post.filter((r) => r.url?.includes('/incidents/report'))).toHaveLength(1);
    expect(uploadPortfolioFile).not.toHaveBeenCalled();
  });

  it.each([401, 403, 422])(
    'does not offer technical continuation for an HTTP%s auth or validation failure',
    async (status) => {
      preparePortfolioUpload.mockRejectedValue(
        Object.assign(new AxiosError('refused'), { response: { status } }),
      );
      renderTask();
      await startPortfolioUpload();
      await screen.findByTestId('portfolio-error');
      expect(screen.queryByTestId('technical-recovery-PORTFOLIO')).toBeNull();
      expect(mock.history.post.find((r) => r.url?.includes('/incidents/report'))).toBeUndefined();
    },
  );

  it('replaces the saved footer while a photo uploads or fails, and clears failure on explicit cancellation', async () => {
    const lastSavedAt = '2026-12-07T08:00:00.000Z';
    mock.onGet(/\/onboarding\/draft$/).reply(200, { ...DRAFT(), lastSavedAt });
    let failUpload!: (error: Error) => void;
    uploadPortfolioFile.mockImplementation(
      () =>
        new Promise<void>((_resolve, reject) => {
          failUpload = reject;
        }),
    );
    const router = renderTask(lastSavedAt);
    await screen.findByTestId('task-screen-PORTFOLIO');
    await waitFor(() =>
      expect(screen.getByTestId('task-save-status')).toHaveAttribute('data-status', 'persisted'),
    );
    await startPortfolioUpload();
    await waitFor(() =>
      expect(screen.getByTestId('task-save-status')).toHaveAttribute('data-status', 'uploading'),
    );
    failUpload(new Error('storage unavailable'));
    await waitFor(() =>
      expect(screen.getByTestId('task-save-status')).toHaveAttribute(
        'data-status',
        'upload-failed',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.getByTestId('task-save-status')).toHaveAttribute('data-status', 'persisted'),
    );
    fireEvent.click(screen.getByTestId('onboarding-v2-close'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/provider/onboarding'));
  });

  it('Close WAITS for an in-flight portfolio upload instead of navigating out from under it', async () => {
    let releaseUpload!: () => void;
    uploadPortfolioFile.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          releaseUpload = () => resolve();
        }),
    );

    const router = renderTask();
    await screen.findByTestId('task-screen-PORTFOLIO');
    await startPortfolioUpload();
    await waitFor(() => expect(uploadPortfolioFile).toHaveBeenCalledTimes(1));

    // WHERE THE ROUTER WAS when the attach ran, recorded rather than timed.
    // If the exit did not wait, navigation happens on the click and the attach
    // fires from the hub — with the component already unmounted.
    let routeAtAttach: string | null = null;
    mock.onPost(/\/portfolio$/).reply(() => {
      routeAtAttach = router.state.location.pathname;
      return [201, EMPTY_PORTFOLIO];
    });

    fireEvent.click(screen.getByTestId('onboarding-v2-close'));
    expect(routeAtAttach).toBeNull();

    releaseUpload();

    await waitFor(() => expect(routeAtAttach).toBe('/provider/onboarding/PORTFOLIO'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/provider/onboarding'));
  });

  it('a hard reload during a portfolio upload is warned about', async () => {
    uploadPortfolioFile.mockImplementation(() => new Promise<void>(() => {}));

    renderTask();
    await screen.findByTestId('task-screen-PORTFOLIO');
    await startPortfolioUpload();
    await waitFor(() => expect(uploadPortfolioFile).toHaveBeenCalledTimes(1));

    // `beforeunload` is the ONLY thing that can intervene here: the browser is
    // tearing the page down and the in-flight PUT dies with it.
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('a FAILED portfolio upload is not silently counted as finished', async () => {
    uploadPortfolioFile.mockRejectedValue(new Error('network died'));

    const router = renderTask();
    await screen.findByTestId('task-screen-PORTFOLIO');
    await startPortfolioUpload();
    await waitFor(() => expect(uploadPortfolioFile).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId('onboarding-v2-close'));

    // The exit is BLOCKED rather than allowed. A rejected upload that resolved
    // its tracked promise would look identical to a successful one, and the
    // provider would be released into a navigation having lost the image with
    // nothing said.
    await screen.findByTestId('onboarding-exit-blocked');
    expect(router.state.location.pathname).toBe('/provider/onboarding/PORTFOLIO');
  });

  it('the provider can DISCARD a failed portfolio upload and leave', async () => {
    uploadPortfolioFile.mockRejectedValue(new Error('network died'));

    const router = renderTask();
    await screen.findByTestId('task-screen-PORTFOLIO');
    await startPortfolioUpload();
    await waitFor(() => expect(uploadPortfolioFile).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId('onboarding-v2-close'));
    await screen.findByTestId('onboarding-exit-blocked');

    // Re-queried from the live document rather than from a node captured
    // before the re-render: a stale subtree yields a detached button whose
    // click reaches nothing, which once made this look like a product bug.
    fireEvent.click(screen.getByTestId('onboarding-exit-discard'));

    await waitFor(() => expect(router.state.location.pathname).toBe('/provider/onboarding'));
  });

  it('saves two photos, retries the second attachment without duplicating it, and can continue', async () => {
    let prepared = 0;
    preparePortfolioUpload.mockImplementation(async () => {
      prepared += 1;
      return {
        uploadUrl: `http://api.test/uploads/photo-${prepared}.jpg`,
        storageKey: `portfolio-staging/ref/photo-${prepared}.jpg`,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      };
    });
    uploadPortfolioFile.mockResolvedValue(undefined);
    const saved: ProviderPortfolioItem[] = [];
    mock
      .onGet(/\/portfolio$/)
      .reply(() => [200, { items: saved, remainingSlots: 8 - saved.length, maxItems: 8 }]);
    let failedSecond = false;
    mock.onPost(/\/portfolio$/).reply((request) => {
      const { storageKey } = JSON.parse(request.data) as { storageKey: string };
      const id = storageKey.endsWith('photo-1.jpg') ? 'first' : 'second';
      const existing = saved.find((item) => item.id === id);
      if (existing) return [200, existing];
      const item: ProviderPortfolioItem = {
        id,
        title: null,
        description: null,
        serviceCategoryId: null,
        position: saved.length,
        moderationState: 'PENDING',
        moderationReason: null,
        createdAt: new Date().toISOString(),
        media: { url: `/v1/me/provider/portfolio/${id}/media`, contentType: 'image/jpeg' },
      };
      saved.push(item);
      if (id === 'second' && !failedSecond) {
        // The server committed the photo, but the client lost the response.
        // Retrying must use the SAME key and recover the original item.
        failedSecond = true;
        return [503, { error: { code: 'DEPENDENCY_UNAVAILABLE' } }];
      }
      return [200, item];
    });

    const router = renderTask();
    await startPortfolioUpload('first.jpg');
    await screen.findByTestId('portfolio-item-first');
    await waitFor(() => expect(screen.queryByTestId('portfolio-consent')).toBeNull());
    await startPortfolioUpload('second.jpg');
    expect(await screen.findByTestId('portfolio-error')).toHaveTextContent(
      'Photo storage is temporarily unavailable.',
    );
    expect(screen.getByTestId('portfolio-item-first')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('portfolio-consent-agree'));
    await screen.findByTestId('portfolio-item-second');
    await waitFor(() => expect(screen.queryByTestId('portfolio-consent')).toBeNull());
    expect(preparePortfolioUpload).toHaveBeenCalledTimes(2);
    expect(uploadPortfolioFile).toHaveBeenCalledTimes(2);
    const creates = mock.history.post.filter((request) => request.url?.endsWith('/portfolio'));
    expect(creates).toHaveLength(3);
    expect(JSON.parse(creates[1].data).storageKey).toBe(JSON.parse(creates[2].data).storageKey);
    expect(saved).toHaveLength(2);

    fireEvent.click(screen.getByTestId('onboarding-v2-close'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/provider/onboarding'));
    expect(screen.queryByTestId('onboarding-exit-blocked')).toBeNull();
  });

  it('disables repeated submission, file replacement, and cancellation until PUT settles', async () => {
    let releaseUpload!: () => void;
    uploadPortfolioFile.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          releaseUpload = resolve;
        }),
    );
    renderTask();
    await startPortfolioUpload();
    await waitFor(() => expect(uploadPortfolioFile).toHaveBeenCalledTimes(1));

    const submit = screen.getByTestId('portfolio-consent-agree');
    expect(submit).toBeDisabled();
    expect(submit).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('portfolio-add-photo')).toBeDisabled();
    expect(screen.getByTestId('portfolio-file-input')).toBeDisabled();
    expect(screen.getByTestId('portfolio-consent-cancel')).toBeDisabled();
    fireEvent.click(submit);
    expect(preparePortfolioUpload).toHaveBeenCalledTimes(1);

    releaseUpload();
    await waitFor(() => expect(screen.queryByTestId('portfolio-consent')).toBeNull());
    expect(screen.getByTestId('portfolio-add-photo')).not.toBeDisabled();
    expect(mock.history.post.filter((request) => request.url?.endsWith('/portfolio'))).toHaveLength(
      1,
    );
  });

  it('cancelling the failed photo explicitly releases its exit blocker', async () => {
    uploadPortfolioFile.mockRejectedValue(new Error('network died'));
    const router = renderTask();
    await startPortfolioUpload();
    await screen.findByTestId('portfolio-error');
    fireEvent.click(screen.getByTestId('portfolio-consent-cancel'));
    expect(screen.queryByTestId('portfolio-error')).toBeNull();
    fireEvent.click(screen.getByTestId('onboarding-v2-close'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/provider/onboarding'));
  });
});
