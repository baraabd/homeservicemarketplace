import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { api } from '../../../../lib/api';
import * as portfolioApi from '../../../../lib/provider/provider-portfolio-api';
import { observeHandledFailures } from '../../../../lib/technical/technical-handled';
import { providerQueryKeys } from '../../../../lib/provider/query-keys';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { PublicProfileTaskScreen } from './PublicProfileTaskScreen';
import { PUBLIC_PROFILE_COPY } from '../copy/public-profile-copy';
import { ProviderOnboardingAutosaveProvider } from '../autosave/ProviderOnboardingAutosaveProvider';
import { PORTFOLIO_COPY } from '../../../components/provider/portfolio/portfolio-copy';

// Sprint 9B.22 — V2 Task 5.
//
// What this file pins:
//
//   - the preview renders the SERVER's public projection, never the draft
//   - a title carrying contact details or a link is refused before it is saved
//   - the bio counter is truthful, localised, and matches what the server
//     measures
//   - the honest notices appear while the platform cannot publish or review
//   - the portfolio is the existing component, not a second one

const PATCH = /\/v1\/me\/provider\/onboarding\/steps\/PROFILE/;
const PREVIEW = /\/v1\/me\/provider\/public-profile\/preview/;
const PORTFOLIO = '/v1/me/provider/portfolio';
const EN = PUBLIC_PROFILE_COPY.en;

const DRAFT = (over: Record<string, unknown> = {}) => {
  const { data: dataOver, ...rest } = over;
  return {
    state: 'DRAFT',
    currentStep: 'PROFILE',
    steps: [],
    completedSteps: [],
    version: 7,
    editable: true,
    lastSavedAt: null,
    policyVersion: 'sprint-08',
    missing: [],
    ...rest,
    data: {
      headline: null,
      bio: null,
      additionalInformation: null,
      suggestedTitle: { en: 'Electrician', ar: 'كهربائي' },
      ...((dataOver as Record<string, unknown>) ?? {}),
    },
  };
};

const PREVIEW_RESPONSE = (over: Record<string, unknown> = {}) => ({
  profile: {
    displayName: 'Ada Lovelace Services',
    initials: 'AL',
    avatarUrl: null,
    about: { headline: 'Electrician', bio: 'I do electrical work.' },
    area: { city: 'Damascus', country: 'Syria' },
    standing: { ratingAvg: 4.8, reviewCount: 12, completedJobs: 30, verified: true },
    portfolio: [],
    services: ['Fault finding'],
    ...((over.profile as Record<string, unknown>) ?? {}),
  },
  awaitingReviewCount: 0,
  publicProfileRouteAvailable: false,
  moderationReviewAvailable: false,
  ...over,
});

let mock: MockAdapter;

beforeEach(() => {
  mock = new MockAdapter(api);
  mock.onGet(PREVIEW).reply(200, PREVIEW_RESPONSE());
  mock.onGet(PORTFOLIO).reply(200, { items: [], remainingSlots: 10, maxItems: 10 });
  mock.onPatch(PATCH).reply(200, DRAFT());
});

afterEach(() => {
  mock.restore();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

type Part = 'profile' | 'portfolio';

function renderScreen(
  view = DRAFT(),
  lang: 'en' | 'ar' = 'en',
  editable = true,
  part: Part = 'profile',
) {
  window.localStorage.setItem('hsm.lang', lang);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(providerQueryKeys.onboarding.draft(), view);
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <ProviderOnboardingAutosaveProvider>
            <PublicProfileTaskScreen
              view={view as never}
              lang={lang}
              editable={editable}
              part={part}
            />
          </ProviderOnboardingAutosaveProvider>
        </LanguageProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

// ─────────────────────────────────────────────────────────────────────────────

describe('portfolio image recovery', () => {
  it.each(['en', 'ar'] as const)(
    'offers a usable image retry outside reorder controls in %s',
    async (lang) => {
      const resource = '/v1/me/provider/portfolio/unavailable/media';
      mock.resetHandlers();
      mock.onGet('/v1/me/provider/portfolio').reply(200, {
        items: [
          {
            id: 'unavailable',
            title: 'Kitchen',
            media: { url: resource, contentType: 'image/png' },
            position: 0,
            moderationState: 'APPROVED',
          },
        ],
        remainingSlots: 9,
        maxItems: 10,
      });
      mock.onGet(resource).reply(404);
      const result = renderScreen(DRAFT(), lang, true, 'portfolio');
      const unavailable = await screen.findByRole('img', {
        name: `Kitchen: ${PORTFOLIO_COPY[lang].imageUnavailable}`,
      });
      expect(unavailable).toHaveTextContent(PORTFOLIO_COPY[lang].imageUnavailableShort);
      expect(result.container.querySelector('button button')).toBeNull();
      mock.onGet(resource).reply(503);
      fireEvent.click(screen.getByRole('button', { name: PORTFOLIO_COPY[lang].retryImages }));
      const failed = await screen.findByRole('img', {
        name: `Kitchen: ${PORTFOLIO_COPY[lang].imageLoadFailed}`,
      });
      expect(failed).toHaveTextContent(PORTFOLIO_COPY[lang].imageLoadFailedShort);
      expect(mock.history.get.filter((request) => request.url === resource)).toHaveLength(2);
    },
  );
});

// Sprint 09B.29 Phase 5A — Task 5 is TWO approved screens: `profile` (the bio
// and a preview of what a customer reads) and `portfolio` (the uploader, the
// tiles and the moderation notice).
//
// SUPERSEDED, and recorded rather than deleted:
//
//   the title input   and with it the client-side sanitisation that refused a
//                     phone number, an email or a link inside it. Ruling C1
//                     makes the generated title SERVER-owned and the approved
//                     screen shows it without an editor, so nothing
//                     unverifiable can be typed there at all — which is
//                     stricter than sanitising what was typed. The absence of
//                     an editor is asserted below and in the Task 2 suite.
//   the bio counter   and the minimum-length hint. The server still enforces
//                     the minimum; the ceiling is now an input cap rather than
//                     a number on screen. RECORDED FOR PHASE 5B: a provider
//                     learns about the minimum at submission rather than while
//                     writing.
//   the examples      the prompts panel is not on the approved screen.

describe('the bio', () => {
  it('is the one thing the approved profile screen asks for', async () => {
    renderScreen();

    expect(await screen.findByTestId('bio-input')).toBeInTheDocument();
    // No editor for a server-owned title, anywhere on this screen.
    expect(screen.queryByTestId('title-input')).toBeNull();
    expect(screen.queryByTestId('title-use-suggestion')).toBeNull();
    expect(screen.queryByTestId('bio-examples')).toBeNull();
  });

  it('saves to the PROFILE step as it is typed', async () => {
    renderScreen();

    fireEvent.change(await screen.findByTestId('bio-input'), {
      target: { value: 'Painting professional with 14 years of experience.' },
    });

    await waitFor(() => expect(mock.history.patch.length).toBeGreaterThan(0));
    const sent = mock.history.patch.find((r) => r.url?.includes('PROFILE'));
    expect(sent, 'the write goes to the PROFILE step').toBeTruthy();
    expect(JSON.parse(sent!.data).bio).toBe('Painting professional with 14 years of experience.');
  });

  it('clears to null rather than saving an empty string', async () => {
    renderScreen(DRAFT({ data: { bio: 'Something already said.' } }));

    fireEvent.change(await screen.findByTestId('bio-input'), { target: { value: '   ' } });
    fireEvent.blur(screen.getByTestId('bio-input'));

    await waitFor(() => expect(mock.history.patch.length).toBeGreaterThan(0));
    const sent = mock.history.patch[mock.history.patch.length - 1]!;
    expect(JSON.parse(sent.data).bio).toBeNull();
  });

  it('caps the length at the input, so the server never has to refuse it', async () => {
    renderScreen();
    // The counter is gone with the approved design; the ceiling is not.
    expect(await screen.findByTestId('bio-input')).toHaveAttribute('maxLength', '2000');
  });

  it('carries the privacy guidance as the field’s own hint', async () => {
    renderScreen();

    const hint = screen.getByText(EN.bioApprovedHint);
    const bio = await screen.findByTestId('bio-input');
    expect(bio.getAttribute('aria-describedby')).toContain(hint.id);
  });
});

describe('a missing title has an actionable recovery', () => {
  it.each(['en', 'ar'] as const)(
    'names the missing field in %s and persists it through PROFILE',
    async (lang) => {
      renderScreen(
        DRAFT({
          missing: [{ field: 'headline', code: 'REQUIRED' }],
          data: {
            bio: 'A long saved biography with all the requested details already entered.',
            minHeadlineLength: 2,
          },
        }),
        lang,
      );
      const copy = PUBLIC_PROFILE_COPY[lang];
      const title = await screen.findByRole('textbox', { name: copy.titleLabel });
      expect(title).toHaveAttribute('data-review-field', 'headline');
      expect(title).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByTestId('profile-completion-hint')).toHaveTextContent(copy.completionHint);
      fireEvent.change(title, { target: { value: lang === 'ar' ? 'سبّاك' : 'Plumber' } });
      expect(screen.getByTestId('preview-title')).toHaveTextContent(
        lang === 'ar' ? 'سبّاك' : 'Plumber',
      );
      fireEvent.blur(title);
      await waitFor(() =>
        expect(
          mock.history.patch.some(
            (request) =>
              JSON.parse(request.data).headline === (lang === 'ar' ? 'سبّاك' : 'Plumber'),
          ),
        ).toBe(true),
      );
      expect(title).not.toHaveAttribute('aria-invalid');
    },
  );

  it('uses the served minimum instead of hiding a still-incomplete title', async () => {
    renderScreen(
      DRAFT({
        missing: [{ field: 'headline', code: 'TOO_SHORT' }],
        data: { headline: 'x', minHeadlineLength: 2 },
      }),
    );
    expect(await screen.findByText(EN.titleTooShort('2'))).toBeVisible();
    fireEvent.change(screen.getByTestId('headline-recovery-input'), {
      target: { value: 'Plumber' },
    });
    expect(screen.queryByText(EN.titleTooShort('2'))).toBeNull();
  });

  it('keeps an existing valid title out of recovery and previews the stored wording', async () => {
    renderScreen(
      DRAFT({
        data: { headline: 'My own trade name', suggestedTitle: { en: 'Plumber', ar: 'سبّاك' } },
      }),
    );
    expect(await screen.findByTestId('preview-title')).toHaveTextContent('My own trade name');
    expect(screen.queryByTestId('headline-recovery-input')).toBeNull();
  });
});

// ── G-07: the bio minimum, said at the input ────────────────────────────────
//
// The server has always refused a bio under its minimum, and the provider used
// to meet that rule for the first time as a blocker on the review screen —
// several screens after the field, having been told "Saved" in between.
describe('the bio minimum', () => {
  it('says the minimum once what is typed falls under it', async () => {
    renderScreen(DRAFT({ data: { minBioLength: 40 } }));

    const field = await screen.findByTestId('bio-input');
    fireEvent.change(field, { target: { value: 'Too short.' } });

    expect(await screen.findByText(EN.bioTooShort('40'))).toBeInTheDocument();
  });

  it('says NOTHING on an empty field — that is not a mistake yet', async () => {
    // Also why the approved screen at rest is unchanged: the message exists only
    // when there is something to correct.
    renderScreen(DRAFT({ data: { minBioLength: 40 } }));

    await screen.findByTestId('bio-input');
    expect(screen.queryByText(EN.bioTooShort('40'))).toBeNull();
  });

  it('clears once the bio is long enough', async () => {
    renderScreen(DRAFT({ data: { minBioLength: 40 } }));

    const field = await screen.findByTestId('bio-input');
    fireEvent.change(field, { target: { value: 'short' } });
    expect(await screen.findByText(EN.bioTooShort('40'))).toBeInTheDocument();

    fireEvent.change(field, {
      target: { value: 'I have wired houses and rewired workshops for nine years in Aleppo.' },
    });
    await waitFor(() => expect(screen.queryByText(EN.bioTooShort('40'))).toBeNull());
  });

  it('claims no minimum when the server did not serve one', async () => {
    // The field is optional on the contract so an older server still parses.
    // Inventing 40 here is the drift the served value exists to prevent.
    renderScreen(DRAFT());

    const field = await screen.findByTestId('bio-input');
    fireEvent.change(field, { target: { value: 'x' } });
    await waitFor(() => expect(screen.queryByText(/at least/i)).toBeNull());
  });
});

describe('the customer preview', () => {
  const populated = DRAFT({
    data: {
      suggestedTitle: { en: 'Painting professional', ar: 'فني دهانات' },
      serviceAreaCity: 'Aleppo, Al-Furqan',
      serviceAreaRadiusKm: 15,
      yearsOfExperience: 14,
    },
  });

  it('shows the draft bio immediately and keeps contact and precise location private', async () => {
    const photo = 'https://cdn.example.test/avatars/customer-card.jpg';
    renderScreen(
      DRAFT({
        data: {
          displayName: 'نور علي',
          profileImageUrl: photo,
          serviceAreaCity: 'حلب، الفرقان',
          phoneNumber: '+963991234567',
          workshopAddressLine: 'شارع خاص',
          bio: 'نص سابق',
        },
      }),
      'ar',
    );
    const preview = await screen.findByRole('region', {
      name: PUBLIC_PROFILE_COPY.ar.previewTitle,
    });
    expect(preview).toHaveAttribute('dir', 'rtl');
    expect(preview).toHaveTextContent('نور علي');
    expect(preview).toHaveTextContent('كهربائي');
    expect(preview).toHaveTextContent('حلب');
    expect(preview).not.toHaveTextContent(/الفرقان|شارع خاص|963991234567/);
    const avatar = preview.querySelector('img')!;
    expect(avatar).toHaveAttribute('src', photo);
    fireEvent.error(avatar);
    expect(preview.querySelector('img')).toBeNull();
    expect(preview).toHaveTextContent('نع');
    const input = screen.getByTestId('bio-input');
    fireEvent.change(input, { target: { value: 'تركيب إنارة LED\nوصيانة كهربائية' } });
    expect(preview).toHaveTextContent('تركيب إنارة LED وصيانة كهربائية');
    expect(preview).not.toHaveTextContent('نص سابق');
    fireEvent.change(input, { target: { value: ' ' } });
    expect(preview).toHaveTextContent(PUBLIC_PROFILE_COPY.ar.previewEmptyAbout);
    expect(preview).not.toHaveTextContent('LED');
  });

  it('previews the current plan range even if a wider preference was stored', async () => {
    renderScreen(
      DRAFT({
        data: {
          serviceAreaCity: 'Aleppo',
          matchingRadiusKm: 3,
          serviceAreaRadiusKm: 100,
          yearsOfExperience: 6,
        },
      }),
    );
    expect(await screen.findByTestId('preview-line')).toHaveTextContent('Aleppo • 3 km radius');
  });

  it('reads back what the provider already told the server', async () => {
    renderScreen(populated);

    expect(await screen.findByTestId('preview-title')).toHaveTextContent('Painting professional');
    expect(screen.getByTestId('preview-line')).toHaveTextContent(
      'Aleppo • 15 km radius • 14 years of experience',
    );
  });

  it('offers nothing to edit — the title is the server’s', async () => {
    renderScreen(populated);
    await screen.findByTestId('preview-title');

    expect(screen.queryByTestId('title-input')).toBeNull();
    expect(screen.queryByTestId('title-edit')).toBeNull();
    expect(screen.queryByTestId('title-accept')).toBeNull();
  });

  it('keeps the city visible when the radius or years are missing', async () => {
    renderScreen(DRAFT({ data: { serviceAreaCity: 'Aleppo', serviceAreaRadiusKm: null } }));
    expect(await screen.findByTestId('customer-preview')).toHaveTextContent('Aleppo');
    expect(screen.queryByTestId('preview-line')).toBeNull();
  });
});

describe('the portfolio', () => {
  const blobPrefix = `blob:${window.location.origin}/`;
  function stubPreviews() {
    const revokeObjectURL = vi.fn();
    let sequence = 0;
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = vi.fn(() => `${blobPrefix}selection-${++sequence}`);
        static revokeObjectURL = revokeObjectURL;
      },
    );
    return revokeObjectURL;
  }

  it('previews locally before consent and releases every selection on replacement, cancellation and exit', async () => {
    const revoke = stubPreviews();
    const view = renderScreen(DRAFT(), 'ar', true, 'portfolio');
    const input = await screen.findByTestId('portfolio-file-input');
    await waitFor(() => expect(input).toBeEnabled());
    const select = () =>
      fireEvent.change(input, {
        target: { files: [new File(['image'], 'private-name.jpg', { type: 'image/jpeg' })] },
      });
    select();
    expect(screen.getByAltText(PUBLIC_PROFILE_COPY.ar.selectedPhoto)).toHaveAttribute(
      'src',
      `${blobPrefix}selection-1`,
    );
    fireEvent.click(screen.getByRole('checkbox'));
    select();
    expect(revoke).toHaveBeenCalledWith(`${blobPrefix}selection-1`);
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(screen.getByTestId('portfolio-consent-agree')).toBeDisabled();
    expect(screen.getByTestId('portfolio-selected-preview')).toHaveAttribute(
      'src',
      `${blobPrefix}selection-2`,
    );
    fireEvent.click(screen.getByTestId('portfolio-consent-cancel'));
    expect(revoke).toHaveBeenCalledWith(`${blobPrefix}selection-2`);
    select();
    expect(view.container).not.toHaveTextContent('private-name');
    expect(mock.history.post).toHaveLength(0);
    view.unmount();
    expect(revoke).toHaveBeenCalledWith(`${blobPrefix}selection-3`);
    expect(revoke).toHaveBeenCalledTimes(3);
  });

  it.each([
    'https://outside.invalid/photo',
    'blob:https://outside.invalid/id',
    'data:text/html,test',
  ])('keeps a non-local preview source out of the DOM (%s)', async (source) => {
    stubPreviews();
    vi.mocked(URL.createObjectURL).mockReturnValueOnce(source);
    renderScreen(DRAFT(), 'en', true, 'portfolio');
    const input = await screen.findByTestId('portfolio-file-input');
    await waitFor(() => expect(input).toBeEnabled());
    fireEvent.change(input, {
      target: { files: [new File(['image'], 'work.jpg', { type: 'image/jpeg' })] },
    });
    expect(screen.queryByTestId('portfolio-selected-preview')).toBeNull();
    expect(screen.getByText(EN.previewLoadFailed)).toBeVisible();
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(mock.history.post).toHaveLength(0);
  });

  it('reports a local object URL failure without exposing selected file data or starting an upload', async () => {
    stubPreviews();
    vi.mocked(URL.createObjectURL).mockImplementationOnce(() => {
      throw new Error('private');
    });
    renderScreen(DRAFT(), 'en', true, 'portfolio');
    const input = await screen.findByTestId('portfolio-file-input');
    await waitFor(() => expect(input).toBeEnabled());
    const observe = vi.fn();
    const detach = observeHandledFailures(observe);
    try {
      fireEvent.change(input, {
        target: { files: [new File(['private'], 'private.jpg', { type: 'image/jpeg' })] },
      });
    } finally {
      detach();
    }
    expect(screen.getByText(EN.previewLoadFailed)).toBeVisible();
    expect(mock.history.post).toHaveLength(0);
    expect(observe).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'asset_load' }),
      expect.any(Object),
    );
    expect(JSON.stringify(observe.mock.calls)).not.toContain('private');
  });

  it('shows transfer progress and releases the local preview only after attachment succeeds', async () => {
    const revoke = stubPreviews();
    let finishTransfer!: () => void;
    let finishAttach!: () => void;
    const transfer = new Promise<void>((resolve) => {
      finishTransfer = resolve;
    });
    mock.onPost('/v1/media/presigned-url').reply(200, {
      items: [
        {
          uploadUrl: 'https://test.invalid/upload',
          fileUrl: 'https://test.invalid/v1/media/files/portfolio-staging/owner/photo.png',
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        },
      ],
    });
    mock.onPost(PORTFOLIO).reply(
      () =>
        new Promise<[number, object]>((resolve) => {
          finishAttach = () => resolve([201, { id: 'saved' }]);
        }),
    );
    vi.spyOn(portfolioApi, 'uploadPortfolioFile').mockImplementation((_url, _file, progress) => {
      progress?.(53);
      return transfer;
    });
    renderScreen(DRAFT(), 'en', true, 'portfolio');
    const input = await screen.findByTestId('portfolio-file-input');
    await waitFor(() => expect(input).toBeEnabled());
    fireEvent.change(input, {
      target: { files: [new File(['image'], 'work.png', { type: 'image/png' })] },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByTestId('portfolio-consent-agree'));
    await waitFor(() =>
      expect(
        screen.getByRole('progressbar', { name: PORTFOLIO_COPY.en.uploading }),
      ).toHaveAttribute('value', '53'),
    );
    expect(screen.getByTestId('portfolio-consent-cancel')).toBeDisabled();
    await act(async () => finishTransfer());
    expect(await screen.findByText(EN.saving)).toBeVisible();
    expect(revoke).not.toHaveBeenCalled();
    await act(async () => finishAttach());
    await waitFor(() => expect(screen.queryByTestId('portfolio-consent')).toBeNull());
    expect(revoke).toHaveBeenCalledWith(`${blobPrefix}selection-1`);
  });

  it('explains that photos are optional and does not announce uploads when none exist', async () => {
    renderScreen(DRAFT(), 'en', true, 'portfolio');
    expect(await screen.findByTestId('portfolio-optional-hint')).toHaveTextContent(
      EN.portfolioOptional,
    );
    expect(screen.queryByTestId('portfolio-moderation-notice')).toBeNull();
  });
  /**
   * Replace the gallery answer for one test.
   *
   * `beforeEach` already registered an empty gallery, and axios-mock-adapter
   * matches handlers in REGISTRATION order — so adding a second one inside a
   * test never runs. Resetting and re-registering is the only way to change
   * the answer, and doing it in one helper keeps the other handlers intact.
   */
  function withGallery(items: unknown[]) {
    mock.reset();
    mock.onGet(PREVIEW).reply(200, PREVIEW_RESPONSE());
    mock.onPatch(PATCH).reply(200, DRAFT());
    mock.onGet(PORTFOLIO).reply(200, { items, remainingSlots: 7, maxItems: 10 });
  }

  // ── Reordering: the promise this screen makes in words ────────────────────
  //
  // The reference draws no handle, no arrows and no button, so the tile itself
  // is the control and the keys are the affordance. That is also why these
  // tests press keys rather than clicking something: there is nothing to click,
  // deliberately, and a keyboard path is the one an assistive technology user
  // actually has.
  const THREE = [
    { id: 'p1', moderationState: 'APPROVED', media: { url: 'https://cdn/1.jpg' }, title: 'one' },
    { id: 'p2', moderationState: 'APPROVED', media: { url: 'https://cdn/2.jpg' }, title: 'two' },
    { id: 'p3', moderationState: 'APPROVED', media: { url: 'https://cdn/3.jpg' }, title: 'three' },
  ];

  it('keeps saved photos visible and refuses another selection when the server limit is reached', async () => {
    withGallery(THREE);
    mock.onGet(PORTFOLIO).reply(200, { items: THREE, remainingSlots: 0, maxItems: 3 });
    renderScreen(DRAFT(), 'en', true, 'portfolio');

    await screen.findByTestId('portfolio-item-p1');
    expect(screen.getByTestId('portfolio-add-photo')).toBeDisabled();
    expect(screen.getByTestId('portfolio-file-input')).toBeDisabled();
    expect(screen.getByText('You have reached the maximum number of photos.')).toBeInTheDocument();
    expect(screen.getByTestId('portfolio-item-p3')).toBeInTheDocument();
  });

  it('shows a retry when saved photos fail to load instead of presenting an empty gallery', async () => {
    mock.reset();
    mock.onGet(PORTFOLIO).replyOnce(503, { error: { code: 'DEPENDENCY_UNAVAILABLE' } });
    mock.onGet(PORTFOLIO).reply(200, { items: THREE, remainingSlots: 7, maxItems: 10 });
    renderScreen(DRAFT(), 'en', true, 'portfolio');

    expect(await screen.findByRole('alert')).toHaveTextContent('We could not load your photos.');
    expect(screen.getByTestId('portfolio-add-photo')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByTestId('portfolio-item-p1');
    expect(screen.getByTestId('portfolio-add-photo')).not.toBeDisabled();
  });

  /** The order the server was asked to store, or null if it was never asked. */
  function reorderRequest(): string[] | null {
    const call = mock.history.post?.find((c) => c.url?.includes('/portfolio/reorder'));
    if (!call) return null;
    return (JSON.parse(String(call.data)) as { itemIds: string[] }).itemIds;
  }

  it('moves a photo later, and sends the whole new order', async () => {
    withGallery(THREE);
    mock.onPost(/\/v1\/me\/provider\/portfolio\/reorder/).reply(200, {
      items: [THREE[1], THREE[0], THREE[2]],
      remainingSlots: 7,
      maxItems: 10,
    });
    renderScreen(DRAFT(), 'en', true, 'portfolio');

    const first = await screen.findByTestId('portfolio-reorder-p1');
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });

    // The whole order, not a delta: the endpoint's contract is the new list, and
    // sending a pair would let the server guess at the rest.
    await waitFor(() => expect(reorderRequest()).toEqual(['p2', 'p1', 'p3']));
  });

  it('makes a photo the cover with Home', async () => {
    withGallery(THREE);
    mock.onPost(/\/v1\/me\/provider\/portfolio\/reorder/).reply(200, {
      items: [THREE[2], THREE[0], THREE[1]],
      remainingSlots: 7,
      maxItems: 10,
    });
    renderScreen(DRAFT(), 'en', true, 'portfolio');

    const third = await screen.findByTestId('portfolio-reorder-p3');
    third.focus();
    fireEvent.keyDown(third, { key: 'Home' });

    await waitFor(() => expect(reorderRequest()).toEqual(['p3', 'p1', 'p2']));
  });

  it('refuses to move the first photo earlier or the last one later', async () => {
    withGallery(THREE);
    mock.onPost(/\/v1\/me\/provider\/portfolio\/reorder/).reply(200, {
      items: THREE,
      remainingSlots: 7,
      maxItems: 10,
    });
    renderScreen(DRAFT(), 'en', true, 'portfolio');

    const first = await screen.findByTestId('portfolio-reorder-p1');
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowLeft' });

    const last = screen.getByTestId('portfolio-reorder-p3');
    last.focus();
    fireEvent.keyDown(last, { key: 'ArrowRight' });

    // No request at all, rather than a no-op request the server has to absorb.
    await waitFor(() => expect(screen.getByTestId('portfolio-grid')).toBeInTheDocument());
    expect(reorderRequest()).toBeNull();
  });

  it('reverses the arrows in Arabic, because the first tile is on the right', async () => {
    withGallery(THREE);
    mock.onPost(/\/v1\/me\/provider\/portfolio\/reorder/).reply(200, {
      items: [THREE[1], THREE[0], THREE[2]],
      remainingSlots: 7,
      maxItems: 10,
    });
    renderScreen(DRAFT(), 'ar', true, 'portfolio');

    const first = await screen.findByTestId('portfolio-reorder-p1');
    first.focus();
    // LEFT in an RTL document moves a photo LATER. Mapping the key to a screen
    // direction rather than a logical one would move it the wrong way for every
    // Arabic provider, and the pixel gate cannot see a wrong direction.
    fireEvent.keyDown(first, { key: 'ArrowLeft' });

    await waitFor(() => expect(reorderRequest()).toEqual(['p2', 'p1', 'p3']));
  });

  it('does not offer reordering once the application is locked', async () => {
    withGallery(THREE);
    renderScreen(DRAFT({ editable: false }), 'en', false, 'portfolio');

    const first = await screen.findByTestId('portfolio-reorder-p1');
    expect(first).toBeDisabled();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(reorderRequest()).toBeNull();
  });

  it('names each tile by its position, and explains the keys to a screen reader', async () => {
    withGallery(THREE);
    renderScreen(DRAFT(), 'en', true, 'portfolio');

    const second = await screen.findByTestId('portfolio-reorder-p2');
    expect(second).toHaveAccessibleName(EN.photoPosition(2, 3));
    // The instruction must REACH assistive technology — arrow-key reordering
    // that nobody is told about is not an affordance — while being drawn
    // nowhere, because the reference does not draw it.
    expect(second).toHaveAccessibleDescription(EN.reorderHint);
  });

  it('draws the upload surface and the moderation notice for actual pending photos', async () => {
    withGallery(THREE.map((item) => ({ ...item, moderationState: 'PENDING' })));
    renderScreen(DRAFT(), 'en', true, 'portfolio');

    expect(await screen.findByTestId('portfolio-add-photo')).toBeInTheDocument();
    expect(await screen.findByTestId('portfolio-moderation-notice')).toHaveTextContent(
      EN.photosCheckingTitle,
    );
  });

  it('reads pending photos only through their authenticated owner route and labels them in Arabic', async () => {
    const revoke = stubPreviews();
    const url = PORTFOLIO + '/own/media';
    withGallery([
      { id: 'own', media: { url }, title: 'Kitchen', moderationState: 'PENDING' },
      { id: 'other', media: { url }, moderationState: 'PENDING' },
      { id: 'removed', media: { url: PORTFOLIO + '/removed/media' }, moderationState: 'REJECTED' },
    ]);
    mock.onGet(url).reply(200, new Blob(['image'], { type: 'image/png' }));
    const view = renderScreen(DRAFT(), 'ar', true, 'portfolio');
    expect(await screen.findByAltText('Kitchen')).toHaveAttribute(
      'src',
      `${blobPrefix}selection-1`,
    );
    expect(screen.getByTestId('portfolio-item-own')).toHaveTextContent(
      PORTFOLIO_COPY.ar.moderationPending,
    );
    expect(screen.getByTestId('portfolio-item-other').querySelector('img')).toBeNull();
    expect(screen.getByTestId('portfolio-item-removed').querySelector('img')).toBeNull();
    expect(mock.history.get.filter((r) => r.url?.endsWith('/media')).map((r) => r.url)).toEqual([
      url,
    ]);
    view.unmount();
    expect(revoke).toHaveBeenCalledWith(`${blobPrefix}selection-1`);
  });

  it('never sends a pending photo preview to an external URL', async () => {
    withGallery([
      {
        id: 'pf-1',
        media: { url: 'https://cdn.test/one.jpg' },
        title: null,
        description: null,
        serviceCategoryId: null,
        position: 0,
        moderationState: 'PENDING',
        moderationReason: null,
        createdAt: '2026-09-01T00:00:00.000Z',
      },
    ]);

    renderScreen(DRAFT(), 'en', true, 'portfolio');

    const tile = await screen.findByTestId('portfolio-item-pf-1');
    expect(tile).toHaveAttribute('data-moderation', 'PENDING');
    expect(tile.querySelector('img')).toBeNull();
  });

  it('shows a cleared photo', async () => {
    withGallery([
      {
        id: 'pf-2',
        media: { url: 'https://cdn.test/two.jpg' },
        title: 'Finished wall',
        description: null,
        serviceCategoryId: null,
        position: 0,
        moderationState: 'APPROVED',
        moderationReason: null,
        createdAt: '2026-09-01T00:00:00.000Z',
      },
    ]);

    renderScreen(DRAFT(), 'en', true, 'portfolio');

    const tile = await screen.findByTestId('portfolio-item-pf-2');
    expect(tile.querySelector('img')).toHaveAttribute('src', 'https://cdn.test/two.jpg');
  });

  it('shows a rejected-photo explanation and lets its owner remove it before replacing it', async () => {
    withGallery([
      {
        id: 'rejected',
        media: { url: '/v1/me/provider/portfolio/rejected/media' },
        title: null,
        moderationState: 'REJECTED',
        moderationReason: 'Please remove the customer address.',
        position: 0,
      },
    ]);
    let removed = false;
    mock.onDelete('/v1/me/provider/portfolio/rejected').reply(() => {
      removed = true;
      withGallery([]);
      return [204];
    });
    renderScreen(DRAFT(), 'en', true, 'portfolio');
    const feedback = await screen.findByTestId('portfolio-review-feedback-rejected');
    expect(feedback).toHaveTextContent('Please remove the customer address.');
    fireEvent.click(within(feedback).getByRole('button', { name: EN.removeRejectedPhoto }));
    await waitFor(() => expect(removed).toBe(true));
    await waitFor(() => expect(screen.queryByTestId('portfolio-item-rejected')).toBeNull());
    expect(screen.getByTestId('portfolio-add-photo')).toBeEnabled();
  });

  it('keeps the rejection visible but disables removal for a locked application', async () => {
    withGallery([
      {
        id: 'rejected',
        media: { url: '/v1/me/provider/portfolio/rejected/media' },
        moderationState: 'REJECTED',
        moderationReason: 'Remove the address.',
        position: 0,
      },
    ]);
    renderScreen(DRAFT(), 'ar', false, 'portfolio');
    expect(await screen.findByText('Remove the address.')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: PUBLIC_PROFILE_COPY.ar.removeRejectedPhoto }),
    ).toBeDisabled();
  });

  it('will not upload until the publication wording has been agreed to', async () => {
    renderScreen(DRAFT(), 'en', true, 'portfolio');

    const input = (await screen.findByLabelText(EN.choosePhotoFile)) as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File([new Uint8Array([1])], 'w.jpg', { type: 'image/jpeg' })] },
    });

    // The server records WHICH wording was agreed to and refuses a stale
    // version, so a create sent without showing the sentence would be
    // recording agreement to text nobody saw.
    const gate = await screen.findByTestId('portfolio-consent');
    expect(gate).toBeInTheDocument();
    expect(screen.getByTestId('portfolio-consent-agree')).toBeDisabled();

    fireEvent.click(within(gate).getByRole('checkbox'));
    expect(screen.getByTestId('portfolio-consent-agree')).toBeEnabled();
  });
});

describe('Arabic', () => {
  it('renders the approved Arabic copy on both halves', async () => {
    renderScreen(DRAFT(), 'ar');
    expect(await screen.findByText(PUBLIC_PROFILE_COPY.ar.bioApprovedLabel)).toBeInTheDocument();
    expect(screen.queryByText(EN.bioApprovedLabel)).toBeNull();
  });

  it('renders the portfolio half in Arabic', async () => {
    renderScreen(DRAFT(), 'ar', true, 'portfolio');
    expect(await screen.findByText(PUBLIC_PROFILE_COPY.ar.uploadPrompt)).toBeInTheDocument();
  });
});

describe('a locked application', () => {
  it('disables the bio', async () => {
    renderScreen(DRAFT(), 'en', false);
    expect(await screen.findByTestId('bio-input')).toBeDisabled();
  });

  it('disables the uploader', async () => {
    renderScreen(DRAFT(), 'en', false, 'portfolio');
    expect(await screen.findByTestId('portfolio-add-photo')).toBeDisabled();
  });
});
