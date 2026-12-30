import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { api } from '../../../../lib/api';
import { providerQueryKeys } from '../../../../lib/provider/query-keys';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { AutosaveStatus } from './AutosaveStatus';
import { BasicsTaskScreen } from './BasicsTaskScreen';
import { BASICS_COPY, IDENTITY_COPY } from '../copy/basics-copy';
import {
  SCAN_STATE_LABELS,
  UI_COPY,
} from '../../provider-verification/copy/provider-verification-copy';
import { AUTOSAVE_COPY } from '../copy/autosave-copy';
import {
  useOnboardingAutosave,
  useOnboardingStepAutosave,
  ProviderOnboardingAutosaveProvider,
} from '../autosave/ProviderOnboardingAutosaveProvider';

// Sprint 9B.17 — V2 Task 1.
//
// The acceptance criteria this file exists to pin, in the order they matter:
//
//   - no image URL input survives anywhere on this screen
//   - no exact address is asked for
//   - phone verification is neither faked nor demanded
//   - individual and business are asked DIFFERENT questions
//   - changing type warns before it changes, and does not claim data is lost

const PATCH = /\/v1\/me\/provider\/onboarding\/steps\/(PROVIDER_TYPE|IDENTITY)/;

const DRAFT = (over: Record<string, unknown> = {}) => ({
  state: 'DRAFT',
  currentStep: 'PROVIDER_TYPE',
  steps: [],
  completedSteps: [],
  percentComplete: 0,
  nextAction: { kind: 'COMPLETE_STEP', step: 'PROVIDER_TYPE' },
  complete: false,
  missing: [],
  version: 3,
  policyVersion: 'sprint-08',
  lastSavedAt: null,
  editable: true,
  data: {
    providerType: null,
    legalBusinessName: null,
    displayName: 'Pat Provider',
    profileImageUrl: null,
    phoneNumber: null,
    ...((over.data as Record<string, unknown>) ?? {}),
  },
  ...over,
});

let mock: MockAdapter;

beforeEach(() => {
  mock = new MockAdapter(api);
  mock.onPatch(PATCH).reply(200, DRAFT());
});

afterEach(() => {
  mock.restore();
  window.localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The chrome's save line, mounted exactly as `OnboardingTaskScreen` mounts it. */
function SaveStatusProbe({ lang }: { lang: 'en' | 'ar' }) {
  const { status } = useOnboardingStepAutosave('IDENTITY');
  const { uploadStatus } = useOnboardingAutosave();
  return (
    <>
      <AutosaveStatus status={status} lang={lang} testIdPrefix="basics" />
      <output data-testid="tracked-uploads">{uploadStatus}</output>
    </>
  );
}

function renderScreen(
  view: ReturnType<typeof DRAFT> = DRAFT(),
  lang: 'en' | 'ar' = 'en',
  editable = true,
  account?: { phoneNumber: string | null; phoneVerifiedAt: string | null },
) {
  window.localStorage.setItem('hsm.lang', lang);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // The autosave hook reads the CURRENT version from the cache rather than
  // from a prop, so that a save started before another write landed still
  // sends the version the client last actually saw. In the app the container
  // fetches the draft into this slot; here the harness seeds it, because
  // without it every save correctly refuses to send an unversioned write.
  client.setQueryData(providerQueryKeys.onboarding.draft(), view);
  if (account) client.setQueryData(['auth', 'me'], { id: 'u-1', ...account });
  const result = render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <ProviderOnboardingAutosaveProvider>
            <BasicsTaskScreen view={view as never} lang={lang} editable={editable} />
            {/* Sprint 09B.29 Phase 5A — the save status moved OUT of the form
                and into the approved sticky action bar, which this component
                does not own. It is still driven by the same step of the same
                coordinator, so the harness renders it the way the task route
                does; the assertions below are about the coordinator's
                behaviour, and that is unchanged. */}
            <SaveStatusProbe lang={lang} />
          </ProviderOnboardingAutosaveProvider>
        </LanguageProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { ...result, client };
}

describe('BasicsTaskScreen — what it must NOT ask', () => {
  it('has no image URL input anywhere', async () => {
    renderScreen();
    // The Sprint 8 wizard asked providers to paste a hosted image URL. The
    // acceptance criterion is that nothing like it survives here.
    const inputs = Array.from(document.querySelectorAll('input'));
    for (const input of inputs) {
      expect(input.type).not.toBe('url');
    }
    expect(screen.queryByLabelText(/image url/i)).toBeNull();
    expect(screen.queryByPlaceholderText(/https?:/i)).toBeNull();
    expect(document.body.textContent ?? '').not.toMatch(/https?:\/\//);
  });

  it('does not ask for an address', async () => {
    renderScreen();
    const text = document.body.textContent ?? '';
    for (const word of [/street/i, /address/i, /postcode/i, /post code/i, /zip/i]) {
      expect(text).not.toMatch(word);
    }
  });
});

describe('BasicsTaskScreen — phone', () => {
  it.each([
    ['SY', '٠٩١٢٣٤٥٦٧٨', '+963912345678'],
    ['SA', '0501234567', '+966501234567'],
    ['SE', '0701234567', '+46701234567'],
    ['IT', '0612345678', '+390612345678'],
  ])(
    'adds the %s calling code and normalizes national digits without retyping the prefix',
    async (country, number, expected) => {
      renderScreen(DRAFT({ data: { phoneNumber: null, serviceAreaCountryCode: country } }), 'ar');
      expect(screen.getByTestId('dial-code-select')).toHaveValue(country);
      expect(mock.history.patch).toHaveLength(0);
      fireEvent.change(screen.getByTestId('field-phoneNumber'), { target: { value: number } });
      fireEvent.blur(screen.getByTestId('field-phoneNumber'));
      await waitFor(() => expect(mock.history.patch).toHaveLength(1));
      expect(JSON.parse(mock.history.patch[0].data).phoneNumber).toBe(expected);
    },
  );

  it('saves one coherent phone value when a pasted international number changes country', async () => {
    renderScreen(DRAFT({ data: { phoneNumber: null, serviceAreaCountryCode: 'SE' } }));
    fireEvent.change(screen.getByTestId('field-phoneNumber'), {
      target: { value: '\u2066+٩٦٣ ٩١٢ ٣٤٥ ٦٧٨\u2069' },
    });
    expect(screen.getByTestId('dial-code-select')).toHaveValue('SY');
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(JSON.parse(mock.history.patch[0].data).phoneNumber).toBe('+963912345678');
  });

  it('changing an unverified phone country updates the prefix without duplicating it', async () => {
    renderScreen(DRAFT({ data: { phoneNumber: '0701234567', serviceAreaCountryCode: 'SE' } }));
    fireEvent.change(screen.getByTestId('dial-code-select'), { target: { value: 'SE' } });
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(JSON.parse(mock.history.patch[0].data).phoneNumber).toBe('+46701234567');
    expect(screen.getByTestId('field-phoneNumber')).toHaveValue('0701234567');
  });

  it('keeps the verified login country independent of the selected work country', () => {
    renderScreen(
      DRAFT({
        data: { phoneNumber: '+46701234567', phoneVerified: true, serviceAreaCountryCode: 'SY' },
      }),
      'ar',
    );
    expect(screen.getByTestId('field-phoneNumber')).toHaveValue('+46701234567');
    expect(screen.getByTestId('selected-country-flag')).toHaveAttribute('data-country', 'SE');
    expect(screen.queryByTestId('dial-code-select')).toBeNull();
    expect(screen.getByText(BASICS_COPY.ar.phoneCountryIndependent)).toBeInTheDocument();
    expect(mock.history.patch).toHaveLength(0);
  });

  it('displays the exact WhatsApp-verified login phone as immutable, without a PATCH', async () => {
    renderScreen(DRAFT({ data: { phoneNumber: '+46701234567', phoneVerified: true } }));
    const field = screen.getByTestId('field-phoneNumber');
    expect(field).toHaveValue('+46701234567');
    expect(field).toHaveAttribute('readonly');
    expect(screen.getByText(BASICS_COPY.en.phoneVerified)).toBeInTheDocument();
    fireEvent.change(field, { target: { value: '+46709999999' } });
    fireEvent.blur(field);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mock.history.patch).toHaveLength(0);
  });

  it.each(['en', 'ar'] as const)(
    'prefills the authenticated phone over a stale draft contact and prevents edits in %s',
    async (lang) => {
      renderScreen(
        DRAFT({ data: { phoneNumber: '+46709999999', phoneVerified: false } }),
        lang,
        true,
        { phoneNumber: '+46701234567', phoneVerifiedAt: '2026-12-03T08:00:00Z' },
      );
      const field = screen.getByTestId('field-phoneNumber');
      expect(field).toHaveValue('+46701234567');
      expect(field).toHaveAttribute('readonly');
      expect(field).not.toBeDisabled();
      expect(screen.getByText(BASICS_COPY[lang].phoneVerified)).toBeInTheDocument();
      fireEvent.change(field, { target: { value: '+46709999999' } });
      fireEvent.blur(field);
      expect(field).toHaveValue('+46701234567');
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(mock.history.patch).toHaveLength(0);
    },
  );

  it('updates from account restoration without waiting for the draft to refetch', async () => {
    const { client } = renderScreen(DRAFT({ data: { phoneNumber: null, phoneVerified: false } }));
    expect(screen.getByTestId('field-phoneNumber')).toHaveValue('');
    act(() => {
      client.setQueryData(['auth', 'me'], {
        id: 'u-1',
        phoneNumber: '+46701234567',
        phoneVerifiedAt: '2026-12-03T08:00:00Z',
      });
    });
    expect(screen.getByTestId('field-phoneNumber')).toHaveValue('+46701234567');
    expect(screen.getByTestId('field-phoneNumber')).toHaveAttribute('readonly');
    expect(mock.history.patch).toHaveLength(0);
  });

  it('does not use an unverified account number as the locked login identity', async () => {
    renderScreen(DRAFT(), 'en', true, {
      phoneNumber: '+46701234567',
      phoneVerifiedAt: null,
    });
    const field = screen.getByTestId('field-phoneNumber');
    expect(field).toHaveValue('');
    expect(field).not.toHaveAttribute('readonly');
    fireEvent.change(field, { target: { value: '+963912345678' } });
    fireEvent.blur(field);
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(JSON.parse(mock.history.patch[0].data).phoneNumber).toBe('+963912345678');
  });

  it('collects a number without demanding verification', () => {
    renderScreen();
    // Neither falsely passed nor unsatisfiably required: the note says the
    // number will be confirmed later and that continuing does not need it.
    // Sprint 09B.29 Phase 5A — it is the phone field's HINT now rather than a
    // paragraph beside it, so the assertion is stronger than it was: the
    // sentence must be present AND wired to the input it qualifies.
    const note = screen.getByText(BASICS_COPY.en.phoneNotVerified);
    const phone = screen.getByTestId('field-phoneNumber');
    expect(phone.getAttribute('aria-describedby')).toContain(note.id);
    expect(screen.queryByRole('button', { name: /verify/i })).toBeNull();
  });

  it('rejects a malformed number inline, and does not send it', async () => {
    renderScreen();
    const field = screen.getByTestId('field-phoneNumber');
    fireEvent.change(field, { target: { value: '12345' } });
    fireEvent.blur(field);

    expect(await screen.findByText(BASICS_COPY.en.phoneInvalid)).toBeInTheDocument();
    // A round-trip whose only outcome is a 400 teaches nothing the inline
    // message has not already said.
    await new Promise((r) => setTimeout(r, 50));
    expect(mock.history.patch).toHaveLength(0);
  });

  it('accepts and saves a well-formed international number', async () => {
    renderScreen();
    const field = screen.getByTestId('field-phoneNumber');
    fireEvent.change(field, { target: { value: '+963912345678' } });
    fireEvent.blur(field);

    await waitFor(() => expect(mock.history.patch.length).toBeGreaterThan(0));
    const body = JSON.parse(mock.history.patch[0].data);
    expect(body.phoneNumber).toBe('+963912345678');
    // The version handshake travels with every write.
    expect(body.version).toBe(3);
  });
});

describe('BasicsTaskScreen — the questions ruling C1 removed', () => {
  // SUPERSEDED CONTRACT, recorded rather than deleted.
  //
  // This block previously asserted that the screen ASKED for provider type
  // (individual/business), confirmed a change through an alert dialog, and
  // asked a business for its legal name. Every one of those assertions was
  // correct for the Sprint 9B.17 design.
  //
  // Ruling C1 supersedes it: providerType is a SERVER-side default written
  // only when absent while creating a new V2 draft, and the business path
  // belongs to a later approved surface. The ruling says in terms that
  // provider-type, legal-business-name and duplicate professional-title
  // controls must not appear on the approved onboarding screens.
  //
  // The replacement assertions are STRICTER than the ones they replace: the
  // old block proved the controls behaved correctly when present, this one
  // proves they cannot appear at all — in either provider type, and in either
  // language.
  it('never asks an INDIVIDUAL for a provider type or a business name', () => {
    renderScreen(DRAFT({ data: { providerType: 'INDIVIDUAL' } }));

    expect(screen.queryByTestId('field-legalBusinessName')).toBeNull();
    expect(screen.queryByTestId('provider-type-INDIVIDUAL')).toBeNull();
    expect(screen.queryByTestId('provider-type-BUSINESS')).toBeNull();
    expect(screen.queryByTestId('provider-type-change-dialog')).toBeNull();
  });

  it('never asks a BUSINESS either — the stored value is untouched, not re-asked', () => {
    // A business keeps its existing legal details on the server.
    renderScreen(DRAFT({ data: { providerType: 'BUSINESS', legalBusinessName: 'ACME' } }));

    expect(screen.queryByTestId('field-legalBusinessName')).toBeNull();
    expect(screen.queryByTestId('provider-type-BUSINESS')).toBeNull();
    expect(screen.queryByText(BASICS_COPY.en.typeLegend)).toBeNull();
    expect(screen.queryByText('ACME')).toBeNull();
  });

  it('shows the photo first and keeps the private document separate from the public photo', () => {
    const { container } = renderScreen();
    expect(screen.getByTestId('avatar-uploader')).not.toContainElement(
      screen.getByTestId('identity-uploader'),
    );

    expect(screen.getByTestId('field-displayName')).toBeInTheDocument();
    expect(screen.getByTestId('field-phoneNumber')).toBeInTheDocument();

    const name = screen.getByTestId('field-displayName');
    const phone = screen.getByTestId('field-phoneNumber');
    expect(name.compareDocumentPosition(phone) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // The photo comes before both, which is what "photo first" means in DOM
    // order and therefore in both reading order and tab order.
    const uploader = container.querySelector('input[type="file"]');
    if (uploader) {
      expect(
        uploader.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });
});

describe('BasicsTaskScreen — saving', () => {
  it('writes every field to IDENTITY, the one step that owns this screen', async () => {
    // Was: displayName to IDENTITY and legalBusinessName to PROVIDER_TYPE.
    // With the business name gone (ruling C1), IDENTITY owns everything here —
    // so the assertion is now that NOTHING is written to PROVIDER_TYPE, which
    // is stricter than checking that one write landed on it.
    renderScreen(DRAFT({ data: { providerType: 'BUSINESS' } }));

    fireEvent.change(screen.getByTestId('field-displayName'), { target: { value: 'New Name' } });
    fireEvent.blur(screen.getByTestId('field-displayName'));
    await waitFor(() => expect(mock.history.patch.length).toBeGreaterThan(0));

    fireEvent.change(screen.getByTestId('field-phoneNumber'), {
      target: { value: '+963912345678' },
    });
    fireEvent.blur(screen.getByTestId('field-phoneNumber'));
    await waitFor(() => expect(mock.history.patch.length).toBeGreaterThan(1));

    const urls = mock.history.patch.map((r) => r.url ?? '');
    expect(urls.every((u) => u.includes('/steps/IDENTITY'))).toBe(true);
    expect(urls.some((u) => u.includes('/steps/PROVIDER_TYPE'))).toBe(false);
  });

  it('never sends an empty display name', async () => {
    // The column is NOT NULL, so sending it turns a blank field into an error
    // banner the provider cannot act on.
    renderScreen();
    const field = screen.getByTestId('field-displayName');
    fireEvent.change(field, { target: { value: '   ' } });
    fireEvent.blur(field);

    await new Promise((r) => setTimeout(r, 50));
    expect(mock.history.patch).toHaveLength(0);
  });

  it('shows a truthful failure with a retry, not a silent drop', async () => {
    mock.reset();
    mock.onPatch(PATCH).reply(500);
    renderScreen();

    fireEvent.change(screen.getByTestId('field-displayName'), { target: { value: 'New Name' } });
    fireEvent.blur(screen.getByTestId('field-displayName'));

    const status = await screen.findByTestId('basics-save-status', {}, { timeout: 4000 });
    await waitFor(() => expect(status).toHaveAttribute('data-status', 'error'));
    expect(screen.getByTestId('basics-save-retry')).toBeInTheDocument();
  });

  it('surfaces a conflict as a conflict, not as a generic error', async () => {
    // Another tab won. Telling the provider to "try again" would invite them
    // to overwrite work they have not seen.
    mock.reset();
    mock.onPatch(PATCH).reply(409, { error: { details: { expectedVersion: 9 } } });
    renderScreen();

    fireEvent.change(screen.getByTestId('field-displayName'), { target: { value: 'New Name' } });
    fireEvent.blur(screen.getByTestId('field-displayName'));

    const status = await screen.findByTestId('basics-save-status', {}, { timeout: 4000 });
    await waitFor(() => expect(status).toHaveAttribute('data-status', 'conflict'));
    // Sprint 9B.25 — the conflict sentence now lives in the shared autosave copy,
    // so all five task screens say the same thing about the same event.
    expect(screen.getByText(AUTOSAVE_COPY.en.conflict)).toBeInTheDocument();
  });

  it('renders read-only when the server says the application is locked', () => {
    renderScreen(DRAFT(), 'en', false);
    expect(screen.getByTestId('field-displayName')).toBeDisabled();
  });
});

describe('BasicsTaskScreen — Arabic', () => {
  it('renders Arabic copy, not English', () => {
    // The type legend it used to assert on no longer exists, so this asserts
    // on the copy the approved screen actually shows.
    renderScreen(DRAFT({ data: { providerType: 'BUSINESS' } }), 'ar');

    expect(screen.getByText(BASICS_COPY.ar.phoneNotVerified)).toBeInTheDocument();
    expect(screen.getByText(BASICS_COPY.ar.displayName)).toBeInTheDocument();
    expect(screen.queryByText(BASICS_COPY.en.phoneNotVerified)).toBeNull();
    expect(screen.queryByText(BASICS_COPY.en.displayName)).toBeNull();
  });

  it('offers no type-change dialog in Arabic either', async () => {
    // Same superseding ruling, asserted in the second language so a
    // regression cannot reappear behind a locale branch.
    renderScreen(DRAFT({ data: { providerType: 'INDIVIDUAL' } }), 'ar');

    expect(screen.queryByTestId('provider-type-BUSINESS')).toBeNull();
    expect(screen.queryByTestId('provider-type-change-dialog')).toBeNull();
    expect(screen.queryByText(BASICS_COPY.ar.typeChangeTitle)).toBeNull();
  });
});

describe('BasicsTaskScreen — private identity photo', () => {
  const capabilities = '/v1/me/provider/capabilities';
  const caseUrl = '/v1/me/provider/verification/case';
  const evidence = '/v1/me/provider/verification/evidence';
  const identity = { kind: 'INDIVIDUAL_IDENTITY', serviceCategoryId: null };
  const draftCase = {
    id: 'case-1',
    state: 'DRAFT',
    verificationRequired: true,
    requirements: [identity],
    documents: [],
    availableActions: ['submit'],
  };
  const photo = new File(['test bytes'], 'my-private-id.jpg', { type: 'image/jpeg' });
  const pick = (file = photo) =>
    fireEvent.change(screen.getByTestId('identity-input-gallery'), { target: { files: [file] } });

  beforeEach(() => {
    mock.onGet(capabilities).reply(200, {
      primaryReason: 'ONBOARDING_INCOMPLETE',
      allowed: ['COMPLETE_ONBOARDING', 'MANAGE_VERIFICATION'],
    });
    mock.onGet(caseUrl).reply(200, { case: null });
    mock.onPost(`${evidence}/prepare`).reply(200, { assetId: 'private' });
    mock.onPut(`${evidence}/private/content`).reply(200);
  });

  it.each(['en', 'ar'] as const)(
    'offers two explicit sources per photo before upload in %s',
    async (lang) => {
      renderScreen(DRAFT(), lang);
      await screen.findByTestId('identity-input-gallery');
      for (const purpose of ['avatar', 'identity']) {
        const camera = screen.getByTestId(`${purpose}-input-camera`);
        const gallery = screen.getByTestId(`${purpose}-input-gallery`);
        expect(camera).toHaveAttribute('capture', purpose === 'identity' ? 'environment' : 'user');
        expect(gallery).not.toHaveAttribute('capture');
        const openCamera = vi.spyOn(camera, 'click');
        const openGallery = vi.spyOn(gallery, 'click');
        fireEvent.click(screen.getByTestId(`${purpose}-take-photo`));
        expect(openCamera).toHaveBeenCalledOnce();
        expect(openGallery).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId(`${purpose}-choose-file`));
        expect(openGallery).toHaveBeenCalledOnce();
      }
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it('opens the case only when selected, uses the required identity slot and keeps document bytes private', async () => {
    const representative = { ...identity, kind: 'AUTHORIZED_REPRESENTATIVE_IDENTITY' };
    const current = {
      ...draftCase,
      requirements: [{ ...identity, kind: 'BUSINESS_REGISTRATION' }, representative],
    };
    mock.onPost(caseUrl).reply(201, { case: current, created: true });
    mock.onPost(`${evidence}/private/finalize`).reply(() => {
      const uploaded = {
        ...representative,
        id: 'document',
        scanState: 'PENDING',
        superseded: false,
      };
      mock.onGet(caseUrl).reply(200, { case: { ...current, documents: [uploaded] } });
      return [201, { documentId: uploaded.id, scanState: uploaded.scanState }];
    });
    const { client } = renderScreen(DRAFT(), 'ar');
    const camera = await screen.findByTestId('identity-input-camera');
    expect(mock.history.post).toHaveLength(0);
    fireEvent.change(camera, { target: { files: [photo] } });
    expect(await screen.findByText(SCAN_STATE_LABELS.ar.PENDING)).toBeInTheDocument();
    expect(mock.history.post.map((request) => request.url)).toEqual([
      caseUrl,
      `${evidence}/prepare`,
      `${evidence}/private/finalize`,
    ]);
    expect(JSON.parse(mock.history.post[1].data)).toMatchObject({
      ...representative,
      declaredMimeType: 'image/jpeg',
      sizeBytes: photo.size,
    });
    expect(mock.history.put.map((request) => request.url)).toEqual([`${evidence}/private/content`]);
    expect(mock.history.patch).toHaveLength(0);
    expect(screen.queryByTestId('identity-input-gallery')).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
    expect(document.body.textContent).not.toContain(photo.name);
    expect(JSON.stringify(client.getQueriesData({}))).not.toContain(photo.name);
  });

  it('does not send an ID to a different requirement when the server does not ask for it', async () => {
    const current = {
      ...draftCase,
      requirements: [{ kind: 'CATEGORY_LICENSE', serviceCategoryId: 'a' }],
    };
    mock.onPost(caseUrl).reply(() => {
      mock.onGet(caseUrl).reply(200, { case: current });
      return [201, { case: current, created: true }];
    });
    renderScreen();
    await screen.findByTestId('identity-input-gallery');
    pick();
    expect(await screen.findByText(IDENTITY_COPY.en.notRequired)).toBeInTheDocument();
    expect(mock.history.post.map((request) => request.url)).toEqual([caseUrl]);
    expect(mock.history.put).toHaveLength(0);
  });

  it('does not load or offer restricted documents without permission', async () => {
    mock.onGet(capabilities).reply(200, { allowed: ['COMPLETE_ONBOARDING'] });
    renderScreen();
    expect(await screen.findByText(IDENTITY_COPY.en.unavailable)).toBeInTheDocument();
    expect(screen.queryByTestId('identity-take-photo')).toBeNull();
    expect(mock.history.get.some((request) => request.url === caseUrl)).toBe(false);
  });

  it('disables both pickers on a locked application', async () => {
    renderScreen(DRAFT(), 'en', false);
    expect(await screen.findByTestId('identity-take-photo')).toBeDisabled();
    expect(screen.getByTestId('identity-choose-file')).toBeDisabled();
    pick();
    expect(mock.history.post).toHaveLength(0);
  });

  it('keeps the picker active while returning from the camera triggers a status refresh', async () => {
    const { client } = renderScreen();
    const camera = await screen.findByTestId('identity-input-camera');
    let release!: () => void;
    mock.onGet(caseUrl).reply(
      () =>
        new Promise<[number, unknown]>((resolve) => {
          release = () => resolve([200, { case: null }]);
        }),
    );
    mock.onPost(caseUrl).reply(() => {
      const current = { ...draftCase, verificationRequired: false, requirements: [] };
      mock.onGet(caseUrl).reply(200, { case: current });
      return [201, { case: current, created: true }];
    });
    const fetching = client.refetchQueries({ queryKey: ['provider', 'verification', 'case'] });
    await waitFor(() => expect(release).toBeDefined());
    expect(camera).toBeEnabled();
    fireEvent.change(camera, { target: { files: [photo] } });
    await waitFor(() => expect(mock.history.post[0]?.url).toBe(caseUrl));
    release();
    await fetching;
  });

  it('rejects invalid images before opening a case', async () => {
    renderScreen();
    await screen.findByTestId('identity-input-gallery');
    pick(new File(['video'], 'id.mp4', { type: 'video/mp4' }));
    expect(screen.getByRole('alert')).toHaveTextContent(IDENTITY_COPY.en.invalid);
    expect(mock.history.post).toHaveLength(0);
  });

  it('does not request another image when a saved ID exists, unless replacement is explicit', async () => {
    const saved = { ...identity, id: 'existing', scanState: 'CLEAN', superseded: false };
    mock.onGet(caseUrl).reply(200, { case: { ...draftCase, documents: [saved] } });
    renderScreen(DRAFT(), 'ar');
    expect(await screen.findByText(IDENTITY_COPY.ar.scanned)).toBeInTheDocument();
    expect(screen.queryByTestId('identity-input-gallery')).toBeNull();
    fireEvent.click(screen.getByTestId('identity-replace'));
    expect(screen.getByTestId('identity-input-gallery')).toBeEnabled();
    expect(mock.history.post).toHaveLength(0);
  });

  it('reconciles an interrupted finalize against the saved document before offering a retry', async () => {
    mock.onGet(caseUrl).reply(200, { case: draftCase });
    mock.onPost(`${evidence}/private/finalize`).reply(() => {
      const uploaded = { ...identity, id: 'saved', scanState: 'PENDING', superseded: false };
      mock.onGet(caseUrl).reply(200, { case: { ...draftCase, documents: [uploaded] } });
      return [503, {}];
    });
    renderScreen();
    await screen.findByTestId('identity-input-gallery');
    pick();
    expect(await screen.findByText(SCAN_STATE_LABELS.en.PENDING)).toBeInTheDocument();
    expect(screen.getByTestId('tracked-uploads')).toHaveTextContent('idle');
    expect(screen.queryByTestId('identity-retry')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mock.history.put).toHaveLength(1);
  });

  it('retries the same private image once after a storage outage during PUT', async () => {
    mock.onPost(caseUrl).reply(() => {
      mock.onGet(caseUrl).reply(200, { case: draftCase });
      return [201, { case: draftCase, created: true }];
    });
    const put = vi.spyOn(api, 'put');
    let count = 0;
    mock.onPut(`${evidence}/private/content`).reply(() => {
      if (++count === 1)
        return [
          503,
          {
            error: { message: 'internal path', details: { reason: 'MEDIA_STORAGE_UNAVAILABLE' } },
          },
        ];
      return [200, {}];
    });
    mock.onPost(`${evidence}/private/finalize`).reply(() => {
      const uploaded = { ...identity, id: 'saved', scanState: 'PENDING', superseded: false };
      mock.onGet(caseUrl).reply(200, { case: { ...draftCase, documents: [uploaded] } });
      return [201, { documentId: uploaded.id, scanState: 'PENDING' }];
    });
    renderScreen(DRAFT(), 'ar');
    await screen.findByTestId('identity-input-gallery');
    pick();
    expect(await screen.findByRole('alert')).toHaveTextContent(UI_COPY.ar.uploadUnavailable);
    expect(document.body.textContent).not.toContain('internal path');
    expect(mock.history.put).toHaveLength(1);
    expect(mock.history.post.filter((r) => r.url?.endsWith('/finalize'))).toHaveLength(0);
    fireEvent.click(screen.getByTestId('identity-retry'));
    expect(await screen.findByText(SCAN_STATE_LABELS.ar.PENDING)).toBeInTheDocument();
    expect(mock.history.post.filter((r) => r.url === caseUrl)).toHaveLength(1);
    expect(mock.history.put).toHaveLength(2);
    expect(put.mock.calls[1][1]).toBe(photo);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('identity-input-gallery')).toBeNull();
  });

  it.each(['NO_POLICY_IN_FORCE', 'AMBIGUOUS_POLICY', 'INVALID_POLICY'])(
    'explains a verification policy outage (%s) before any identity bytes are sent',
    async (reason) => {
      mock.onPost(caseUrl).replyOnce(503, {
        error: {
          code: 'DEPENDENCY_UNAVAILABLE',
          message: 'private configuration detail',
          details: { reason },
        },
      });
      renderScreen(DRAFT(), 'ar');
      await screen.findByTestId('identity-input-gallery');
      pick();
      expect(await screen.findByRole('alert')).toHaveTextContent(UI_COPY.ar.policyUnavailable);
      expect(document.body.textContent).not.toContain('private configuration detail');
      expect(document.body.textContent).not.toContain(photo.name);
      expect(mock.history.post.map((request) => request.url)).toEqual([caseUrl]);
      expect(mock.history.get.filter((request) => request.url === caseUrl)).toHaveLength(1);
      expect(mock.history.put).toHaveLength(0);

      mock.onPost(caseUrl).reply(201, { case: draftCase, created: true });
      mock.onPost(`${evidence}/private/finalize`).reply(() => {
        const document = { ...identity, id: 'saved', scanState: 'PENDING', superseded: false };
        mock.onGet(caseUrl).reply(200, { case: { ...draftCase, documents: [document] } });
        return [201, { documentId: document.id, scanState: 'PENDING' }];
      });
      fireEvent.click(screen.getByTestId('identity-retry'));
      expect(await screen.findByText(SCAN_STATE_LABELS.ar.PENDING)).toBeInTheDocument();
      expect(mock.history.put).toHaveLength(1);
      expect(mock.history.post.filter((request) => request.url === caseUrl)).toHaveLength(2);
    },
  );

  it('keeps failure visible until a successful retry and never presents a clean scan as approval', async () => {
    mock.onGet(caseUrl).reply(200, { case: draftCase });
    mock.onPost(`${evidence}/private/finalize`).replyOnce(503);
    mock.onPost(`${evidence}/private/finalize`).reply(() => {
      const uploaded = { ...identity, id: 'document', scanState: 'CLEAN', superseded: false };
      mock.onGet(caseUrl).reply(200, { case: { ...draftCase, documents: [uploaded] } });
      return [201, { documentId: uploaded.id, scanState: 'PENDING' }];
    });
    renderScreen();
    await screen.findByTestId('identity-input-gallery');
    pick();
    await waitFor(() => expect(screen.getByTestId('tracked-uploads')).toHaveTextContent('failed'));
    expect(screen.getByRole('alert')).toHaveTextContent(UI_COPY.en.uploadUnavailable);
    const retry = screen.getByTestId('identity-retry');
    await waitFor(() => expect(retry).toBeEnabled());
    fireEvent.click(retry);
    expect(await screen.findByText(IDENTITY_COPY.en.scanned)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('tracked-uploads')).toHaveTextContent('idle'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mock.history.put).toHaveLength(2);
  });
});
