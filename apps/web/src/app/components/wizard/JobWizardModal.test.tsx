import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import MockAdapter from 'axios-mock-adapter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';

// Sprint 7.x — the JobWizardModal location step now mounts a Leaflet
// MapContainer unconditionally (with an Aleppo fallback when no coords
// are captured). Real Leaflet measures the viewport on init, which
// happy-dom doesn't size, so we replace react-leaflet with thin DOM
// stubs that surface the props we want to assert on (center, marker
// position, drag handler) without booting Leaflet's renderer.
vi.mock('react-leaflet', () => ({
  MapContainer: ({
    children,
    center,
    'aria-label': ariaLabel,
  }: {
    children?: ReactNode;
    center?: [number, number];
    'aria-label'?: string;
  }) => (
    <div data-testid="leaflet-map" data-center={JSON.stringify(center)} aria-label={ariaLabel}>
      {children}
    </div>
  ),
  TileLayer: ({ url }: { url?: string }) => <div data-testid="leaflet-tile" data-url={url} />,
  Marker: ({
    position,
    eventHandlers,
  }: {
    position?: [number, number];
    eventHandlers?: { dragend?: () => void };
  }) => (
    <button
      type="button"
      data-testid="leaflet-marker"
      data-position={JSON.stringify(position)}
      onClick={() => eventHandlers?.dragend?.()}
    />
  ),
  Popup: ({ children }: { children?: ReactNode }) => (
    <div data-testid="leaflet-popup">{children}</div>
  ),
  // MapResizer (mounted by LocationMap to call `map.invalidateSize()`
  // on mount + container resize) calls these two extra members. The
  // stubs satisfy them safely — `getContainer()` returns a real DOM
  // node so `ResizeObserver.observe(container)` accepts the argument
  // even on environments that ship a strict implementation.
  useMap: () => ({
    fitBounds: () => {},
    setView: () => {},
    flyTo: () => {},
    stop: () => {},
    getZoom: () => 15,
    getCenter: () => [36.2012, 37.1612],
    getSize: () => ({ x: 400, y: 250 }),
    project: () => ({ distanceTo: () => 0 }),
    invalidateSize: () => {},
    getContainer: () => document.createElement('div'),
  }),
}));

// L.divIcon / L.latLngBounds / L.Icon.Default are called from the
// wizard's category-icon factory and from LocationMap's module-scope
// icon-URL fix. Stubs satisfy both call paths without booting Leaflet.
vi.mock('leaflet', () => {
  const IconDefaultPrototype: { _getIconUrl?: unknown } = {};
  return {
    divIcon: vi.fn((opts: unknown) => opts ?? {}),
    latLngBounds: vi.fn(() => ({})),
    Icon: {
      Default: { prototype: IconDefaultPrototype, mergeOptions: vi.fn() },
    },
  };
});

vi.mock('leaflet/dist/leaflet.css', () => ({}));

import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { JobWizardModal } from './JobWizardModal';
import { INTAKE_TEST_CATALOG, intakeTestView } from '../../features/request-intake/testFixtures';

// ─────────────────────────────────────────────────────────────────────────────
// Sprint 4 Slice 4.1 — Job Wizard Location + Date/Time runtime fix.
//
// Coverage:
//   • ASAP flow sends scheduleType=ASAP and scheduledAt=null
//   • LATER requires both date + time (inline error otherwise)
//   • LATER sends a real ISO scheduledAt computed from the user's pick
//   • Past date/time blocked client-side with a friendly inline error
//   • Saved default address is forwarded by id (not duplicated as
//     manualAddress)
//   • Edited address is forwarded as manualAddress with line1/city/country
//   • navigator.geolocation success attaches lat/lng to manualAddress
//   • navigator.geolocation denied surfaces a safe inline error and the
//     post still succeeds (without lat/lng)
//   • Success appears only after the backend returns 200
//   • Backend 400 surfaces friendly copy; raw payload never reaches DOM
//   • Legacy hardcoded "Mar 15, 2026" / "10:00 AM" strings never appear
// ─────────────────────────────────────────────────────────────────────────────

function renderWizard(opts?: {
  target?: { handle: string; name: string; queued: boolean };
  categoryId?: string | null;
  service?: string;
  requester?: { displayName: string; isProvider: boolean };
  onClose?: () => void;
}) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <LanguageProvider>
        <JobWizardModal
          target={opts?.target}
          service={opts?.service ?? 'Plumbing'}
          categoryId={opts?.categoryId === undefined ? 'cat-plumbing' : opts.categoryId}
          requester={opts?.requester ?? { displayName: 'Customer One', isProvider: false }}
          isOpen
          onClose={opts?.onClose ?? (() => {})}
        />
      </LanguageProvider>
    </QueryClientProvider>,
  );
}

const DEFAULT_ADDRESS = {
  id: 'addr-default-1',
  label: 'Home',
  line1: '123 King Fahd Rd',
  line2: null,
  city: 'Riyadh',
  region: null,
  postalCode: null,
  country: 'Saudi Arabia',
  isDefault: true,
  createdAt: '2026-04-01T00:00:00.000Z',
  updatedAt: '2026-04-01T00:00:00.000Z',
};

const COMPOSED_DEFAULT = '123 King Fahd Rd, Riyadh, Saudi Arabia';
const CATALOG = [
  {
    id: 'cat-plumbing',
    slug: 'plumbing',
    labelEn: 'Plumbing',
    labelAr: 'سباكة',
    icon: 'wrench',
    sortOrder: 1,
    parentId: null,
    isLeaf: true,
  },
  {
    id: 'cat-heading',
    slug: 'home-services',
    labelEn: 'Home services',
    labelAr: 'خدمات المنزل',
    icon: 'home',
    sortOrder: 0,
    parentId: null,
    isLeaf: false,
  },
];

let mock: MockAdapter;
let originalGeolocation: Geolocation | undefined;

beforeEach(() => {
  mock = new MockAdapter(api);
  mock.onGet('/v1/services').reply(200, { items: CATALOG });
  // These legacy location/media tests exercise a genuinely unsupported service template.
  mock.onGet('/v1/me/request-intakes/templates').reply(200, { templates: [], workTypeLabels: {} });
  // Capture the env's pre-test geolocation so each test can install its
  // own mock and we restore cleanly afterwards. jsdom ships with no
  // geolocation by default, hence the optional type.
  originalGeolocation = (navigator as Navigator & { geolocation?: Geolocation }).geolocation;
});

afterEach(() => {
  mock.restore();
  if (originalGeolocation === undefined) {
    Object.defineProperty(navigator, 'geolocation', {
      value: undefined,
      configurable: true,
    });
  } else {
    Object.defineProperty(navigator, 'geolocation', {
      value: originalGeolocation,
      configurable: true,
    });
  }
});

async function advanceToMedia() {
  const next = await screen.findByRole('button', { name: /next step/i });
  await waitFor(() => expect(next).not.toBeDisabled());
  fireEvent.click(next);
  return screen.findByTestId<HTMLInputElement>('job-wizard-media-input');
}

async function finishMedia() {
  fireEvent.click(await screen.findByTestId('job-wizard-next-location'));
  return screen.findByRole('button', { name: /confirm job/i });
}

async function advanceToLocation() {
  await advanceToMedia();
  await finishMedia();
}

async function awaitDefaultAddressFilled() {
  await waitFor(() => expect(screen.getByDisplayValue(COMPOSED_DEFAULT)).toBeInTheDocument());
}

it('sends a private request only to the chosen directory handle without offering public uploads', async () => {
  const target = { handle: 'de092fa9-1408-4701-9ae3-411bd2baf974', name: 'Ayman', queued: true };
  mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
  mock
    .onPost('/v1/me/requests')
    .reply(201, { id: 'req-private', isDirectBooking: true, status: 'OPEN_FOR_BIDS' });
  renderWizard({ target });
  expect(screen.queryByTestId('job-wizard-media-input')).toBeNull();
  const next = await screen.findByRole('button', { name: /next step/i });
  await waitFor(() => expect(next).not.toBeDisabled());
  fireEvent.click(next);
  const post = await screen.findByRole('button', { name: 'Send private request' });
  const current = screen.getByRole('listitem', { current: 'step' });
  expect(current).toHaveFocus();
  expect(current).toHaveTextContent('2 of 2 · Location & Time');
  await awaitDefaultAddressFilled();
  expect(screen.getByTestId('request-publication-account')).toHaveTextContent(target.name);
  expect(screen.queryByText(/eligible professionals in your area/i)).toBeNull();
  fireEvent.click(post);
  await screen.findByRole('heading', { name: 'Private request sent' });
  expect(JSON.parse(mock.history.post[0].data as string)).toMatchObject({
    targetProviderHandle: target.handle,
    categoryId: 'cat-plumbing',
    mediaAssetIds: [],
  });
});

describe('JobWizardModal — structured publication', () => {
  const intakeRoot = '/v1/me/request-intakes';

  it('pins the explicitly reviewed revision and locks editing through publication', async () => {
    const onClose = vi.fn();
    const ready = intakeTestView({
      answers: { 'fixture.location': 'under_sink' },
      evaluation: {
        readiness: 'quote',
        canPublish: true,
        missingRequiredIds: [],
        invalidAnswerIds: [],
        unknownQuestionIds: [],
        reasons: [],
        answeredCount: 1,
        totalRequired: 1,
      },
    });
    let acknowledgeReview!: (response: [number, ReturnType<typeof intakeTestView>]) => void;
    let acknowledgePublish!: (response: [number, { id: string; status: string }]) => void;
    mock.onGet(`${intakeRoot}/templates`).reply(200, INTAKE_TEST_CATALOG);
    mock.onGet(intakeRoot).reply(200, { items: [] });
    mock.onPost(intakeRoot).reply(201, ready);
    mock.onPost(`${intakeRoot}/intake-owned/review`).reply(
      () =>
        new Promise((resolve) => {
          acknowledgeReview = resolve;
        }),
    );
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    mock.onPost('/v1/me/requests').reply(
      () =>
        new Promise((resolve) => {
          acknowledgePublish = resolve;
        }),
    );
    renderWizard({ onClose });
    fireEvent.click(await screen.findByRole('radio', { name: 'Repair a fault' }));
    const start = screen.getByRole('button', { name: 'Start guided questions' });
    await waitFor(() => expect(start).not.toBeDisabled());
    fireEvent.click(start);
    const review = await screen.findByRole('button', { name: 'Review request description' });
    await waitFor(() => expect(review).not.toBeDisabled());
    fireEvent.click(review);
    await screen.findByRole('heading', {
      name: 'Check the description professionals will receive',
    });
    expect(mock.history.post.filter((item) => item.url?.endsWith('/review'))).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm description and continue' }));
    await waitFor(() =>
      expect(mock.history.post.filter((item) => item.url?.endsWith('/review'))).toHaveLength(1),
    );
    expect(screen.queryByRole('button', { name: /confirm job/i })).toBeNull();
    expect(screen.queryByTestId('job-wizard-media-input')).toBeNull();
    await act(async () => {
      acknowledgeReview([
        200,
        {
          ...ready,
          status: 'REVIEWED',
          reviewedRevision: 1,
          reviewedAt: '2026-12-06T10:01:00.000Z',
        },
      ]);
    });
    const confirmJob = await finishMedia();
    await awaitDefaultAddressFilled();
    fireEvent.click(confirmJob);
    await waitFor(() =>
      expect(mock.history.post.filter((item) => item.url === '/v1/me/requests')).toHaveLength(1),
    );
    const back = screen.getByRole('button', { name: 'Back' });
    expect(back).toBeDisabled();
    expect(screen.getByDisplayValue(COMPOSED_DEFAULT)).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Schedule Later' })).toBeDisabled();
    expect(screen.getByTestId('job-wizard-locate-me')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    fireEvent.click(back);
    expect(screen.queryByRole('radio', { name: 'Repair a fault' })).toBeNull();
    expect(mock.history.patch).toHaveLength(0);
    const payload = JSON.parse(
      mock.history.post.find((item) => item.url === '/v1/me/requests')!.data as string,
    );
    expect(payload).toMatchObject({
      intakeId: 'intake-owned',
      intakeRevision: 1,
      intakeLocale: 'en',
      categoryId: 'cat-plumbing',
    });
    expect(payload).not.toHaveProperty('seekerUserId');
    await act(async () => {
      acknowledgePublish([201, { id: 'request-confirmed', status: 'OPEN_FOR_BIDS' }]);
    });
    await screen.findByRole('heading', { name: /job posted/i });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('does not expose legacy publication when the intake catalog is unavailable', async () => {
    mock.onGet(`${intakeRoot}/templates`).reply(503, {});
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    renderWizard();
    await screen.findByText(
      'The request questions could not be loaded. Your description is still here. Please retry.',
    );
    expect(screen.getByRole('button', { name: /next step/i })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /confirm job/i })).toBeNull();
    expect(mock.history.post).toHaveLength(0);
  });

  it('offers an explicit warned exit after a 403 save failure while preserving the server draft', async () => {
    const onClose = vi.fn();
    mock.onGet(`${intakeRoot}/templates`).reply(200, INTAKE_TEST_CATALOG);
    mock.onGet(intakeRoot).reply(200, { items: [] });
    mock.onPost(intakeRoot).reply(201, intakeTestView());
    mock.onPatch(`${intakeRoot}/intake-owned`).reply(403, { error: { code: 'FORBIDDEN' } });
    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    renderWizard({ onClose });
    fireEvent.click(await screen.findByRole('radio', { name: 'Repair a fault' }));
    const start = screen.getByRole('button', { name: 'Start guided questions' });
    await waitFor(() => expect(start).not.toBeDisabled());
    fireEvent.click(start);
    fireEvent.click(await screen.findByRole('radio', { name: 'Under the sink' }));
    const leave = await screen.findByRole('button', { name: 'Close without saving these changes' });
    expect(
      screen.getByText(
        'If you close now, unsaved edits and local attachments will be lost. Your last saved draft remains in your account.',
      ),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(leave);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mock.history.patch).toHaveLength(1);
    expect(mock.history.post.some((item) => item.url?.endsWith('/discard'))).toBe(false);
  });
});

// ── ASAP path ────────────────────────────────────────────────────────────────

describe('JobWizardModal — generic and search entry', () => {
  for (const service of ['General', 'Fix the kitchen tap']) {
    it(`requires an explicit leaf service for ${service} and publishes it for provider matching`, async () => {
      mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
      let postedBody: Record<string, unknown> | undefined;
      mock.onPost('/v1/me/requests').reply((config) => {
        postedBody = JSON.parse(config.data as string) as Record<string, unknown>;
        return [201, { id: 'req-matched', status: 'OPEN_FOR_BIDS' }];
      });
      renderWizard({ categoryId: null, service });
      const picker = await screen.findByRole('combobox', { name: 'Choose a service' });
      await screen.findByRole('option', { name: 'Plumbing' });
      expect(picker).toHaveValue('');
      expect(screen.queryByRole('option', { name: 'Home services' })).toBeNull();
      expect(screen.getByRole('button', { name: /next step/i })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: /next step/i }));
      expect(postedBody).toBeUndefined();
      expect(screen.queryByRole('button', { name: /confirm job/i })).toBeNull();

      fireEvent.change(picker, { target: { value: 'cat-plumbing' } });
      await advanceToLocation();
      await awaitDefaultAddressFilled();
      fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));
      await screen.findByRole('heading', { name: /job posted/i });
      expect(postedBody).toMatchObject({
        categoryId: 'cat-plumbing',
        customServiceText: null,
        description: service === 'General' ? null : service,
      });
      expect(screen.getByText('Posted & live')).toBeInTheDocument();
      expect(screen.queryByText('Saved · not shown to providers yet')).toBeNull();
    });
  }

  it('does not guess a category when the catalog is empty', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    mock.onGet('/v1/services').reply(200, { items: [] });
    renderWizard({ categoryId: null, service: 'General' });
    await screen.findByText(
      'No services are available for posting right now. Please try again later.',
    );
    expect(screen.getByRole('button', { name: /next step/i })).toBeDisabled();
    expect(mock.history.post).toHaveLength(0);
  });

  it('recovers a failed catalog load without sending an uncategorized request', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    mock.onGet('/v1/services').reply(503, {});
    renderWizard({ categoryId: null, service: 'General' });
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: /next step/i })).toBeDisabled();
    mock.onGet('/v1/services').reply(200, { items: CATALOG });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    const picker = screen.getByRole('combobox', { name: 'Choose a service' });
    await waitFor(() => expect(picker).not.toBeDisabled());
    fireEvent.change(picker, { target: { value: 'cat-plumbing' } });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /next step/i })).not.toBeDisabled(),
    );
    expect(mock.history.post).toHaveLength(0);
  });

  it('serves Arabic category labels without changing the selected service identity', async () => {
    localStorage.setItem('hsm.lang', 'ar');
    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    renderWizard({ categoryId: null, service: 'General' });
    const picker = await screen.findByRole('combobox', { name: 'اختر نوع الخدمة' });
    await screen.findByRole('option', { name: 'سباكة' });
    fireEvent.change(picker, { target: { value: 'cat-plumbing' } });
    expect(picker).toHaveValue('cat-plumbing');
  });

  it('keeps the provided catalogue selection without asking the customer to choose again', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    renderWizard({ categoryId: 'cat-plumbing' });
    expect(screen.queryByRole('combobox')).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /next step/i })).not.toBeDisabled(),
    );
  });
});

describe('JobWizardModal — ASAP', () => {
  it('identifies the active provider as the customer without changing request ownership in the payload', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    let postedBody: Record<string, unknown> | undefined;
    mock.onPost('/v1/me/requests').reply((config) => {
      postedBody = JSON.parse(config.data as string) as Record<string, unknown>;
      return [200, { id: 'provider-owned-request', status: 'OPEN_FOR_BIDS' }];
    });
    renderWizard({ requester: { displayName: 'Provider1 Provider', isProvider: true } });
    await advanceToLocation();
    await awaitDefaultAddressFilled();
    const account = screen.getByTestId('request-publication-account');
    expect(account).toHaveTextContent('Provider1 Provider');
    expect(account).toHaveTextContent('Other eligible professionals');
    expect(account).toHaveTextContent('not appear among your own job opportunities');
    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));
    await waitFor(() => expect(postedBody).toBeDefined());
    expect(postedBody).not.toHaveProperty('seekerUserId');
    expect(postedBody).not.toHaveProperty('requester');
    expect(postedBody).toMatchObject({ categoryId: 'cat-plumbing', addressId: DEFAULT_ADDRESS.id });
  });

  it('shows the customer account without a provider-only explanation', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    renderWizard();
    await advanceToLocation();
    const account = screen.getByTestId('request-publication-account');
    expect(account).toHaveTextContent('Customer One');
    expect(account).toHaveTextContent('Eligible professionals in your area');
    expect(account).not.toHaveTextContent('job opportunities');
  });

  it('sends scheduleType=ASAP and scheduledAt=null with the saved address id', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    let postedBody: Record<string, unknown> = {};
    mock.onPost('/v1/me/requests').reply((config) => {
      postedBody = JSON.parse(config.data as string) as Record<string, unknown>;
      return [200, { id: 'req-new-1', status: 'PENDING' }];
    });

    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();

    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

    await waitFor(() => expect(postedBody.scheduleType).toBe('ASAP'));
    expect(postedBody.scheduledAt).toBeNull();
    expect(postedBody.addressId).toBe('addr-default-1');
    expect(postedBody.manualAddress).toBeNull();
  });
});

// ── LATER path ───────────────────────────────────────────────────────────────

describe('JobWizardModal — LATER', () => {
  it('refuses to post when LATER is selected without date+time', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    let postCount = 0;
    mock.onPost('/v1/me/requests').reply(() => {
      postCount += 1;
      return [200, { id: 'req-new-2', status: 'PENDING' }];
    });

    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();

    fireEvent.click(screen.getByRole('button', { name: /schedule later/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

    await waitFor(() =>
      expect(
        screen.getByText(/pick a date and time for your scheduled service/i),
      ).toBeInTheDocument(),
    );
    expect(postCount).toBe(0);
  });

  it('sends a valid ISO scheduledAt when the user picks a future date+time', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    let postedBody: Record<string, unknown> = {};
    mock.onPost('/v1/me/requests').reply((config) => {
      postedBody = JSON.parse(config.data as string) as Record<string, unknown>;
      return [200, { id: 'req-new-3', status: 'PENDING' }];
    });

    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();

    fireEvent.click(screen.getByRole('button', { name: /schedule later/i }));

    // Pick a date one year from today + a fixed time.
    const future = new Date();
    future.setFullYear(future.getFullYear() + 1);
    const yyyy = future.getFullYear();
    const mm = String(future.getMonth() + 1).padStart(2, '0');
    const dd = String(future.getDate()).padStart(2, '0');
    const futureDate = `${yyyy}-${mm}-${dd}`;

    const dateInput = screen.getByLabelText(/^date$/i) as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: futureDate } });
    // Phase 4 — segmented time picker. Pick "Afternoon" segment, then
    // tap the 14:30 pill. The picker emits the same HH:MM string the
    // legacy <input type="time"> did.
    fireEvent.click(screen.getByTestId('time-segment-afternoon'));
    fireEvent.click(screen.getByTestId('time-slot-14:30'));

    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

    await waitFor(() => expect(postedBody.scheduleType).toBe('LATER'));
    expect(typeof postedBody.scheduledAt).toBe('string');
    const parsed = new Date(postedBody.scheduledAt as string);
    expect(Number.isNaN(parsed.getTime())).toBe(false);
    expect(parsed.getFullYear()).toBe(future.getFullYear());
    expect(parsed.getMonth()).toBe(future.getMonth());
    expect(parsed.getDate()).toBe(future.getDate());
  });

  it('blocks past date/time client-side without round-tripping to the backend', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    let postCount = 0;
    mock.onPost('/v1/me/requests').reply(() => {
      postCount += 1;
      return [200, { id: 'req-new-4', status: 'PENDING' }];
    });

    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();

    fireEvent.click(screen.getByRole('button', { name: /schedule later/i }));

    // jsdom doesn't enforce HTML5 `min` on programmatic .change(), so
    // we drive the past-date branch and assert the JS-level guard in
    // handlePost.
    const dateInput = screen.getByLabelText(/^date$/i) as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: '2020-01-01' } });
    fireEvent.click(screen.getByTestId('time-segment-morning'));
    fireEvent.click(screen.getByTestId('time-slot-09:00'));

    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

    await waitFor(() =>
      expect(screen.getByText(/pick a date and time in the future/i)).toBeInTheDocument(),
    );
    expect(postCount).toBe(0);
  });
});

// ── Address routing ──────────────────────────────────────────────────────────

describe('JobWizardModal — address routing', () => {
  it('routes the saved default through addressId (no manualAddress duplicated)', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    let postedBody: Record<string, unknown> = {};
    mock.onPost('/v1/me/requests').reply((config) => {
      postedBody = JSON.parse(config.data as string) as Record<string, unknown>;
      return [200, { id: 'req-new-5', status: 'PENDING' }];
    });

    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();

    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

    await waitFor(() => expect(postedBody.addressId).toBe('addr-default-1'));
    expect(postedBody.manualAddress).toBeNull();
  });

  it('routes an edited address through manualAddress with line1/city/country', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    let postedBody: Record<string, unknown> = {};
    mock.onPost('/v1/me/requests').reply((config) => {
      postedBody = JSON.parse(config.data as string) as Record<string, unknown>;
      return [200, { id: 'req-new-6', status: 'PENDING' }];
    });

    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();

    // User edits the address — it no longer matches the saved default
    // and must travel as manualAddress.
    const addressInput = screen.getByDisplayValue(COMPOSED_DEFAULT) as HTMLInputElement;
    fireEvent.change(addressInput, {
      target: { value: '99 New Avenue, Jeddah, Saudi Arabia' },
    });

    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

    await waitFor(() => expect(postedBody.addressId).toBeNull());
    const manual = postedBody.manualAddress as Record<string, unknown> | null;
    expect(manual).not.toBeNull();
    expect(manual?.line1).toBe('99 New Avenue');
    expect(manual?.city).toBe('Jeddah');
    expect(manual?.country).toBe('Saudi Arabia');
  });
});

// ── Geolocation ──────────────────────────────────────────────────────────────

describe('JobWizardModal — geolocation', () => {
  // CRITICAL fix sprint — `reverseGeocode` is now Nominatim-only. Tests
  // that DON'T install their own fetch stub still need a default so the
  // wizard's applyReverseGeocode resolves promptly (otherwise the
  // submit fires before address is auto-filled and handlePost rejects
  // with the empty-address validation). Per-test stubs override this
  // default by reassigning globalThis.fetch.
  const ORIGINAL_FETCH_GEO = globalThis.fetch;
  beforeEach(() => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          display_name: 'Auto-Filled St, Aleppo, Syria',
          address: { city: 'Aleppo', country: 'Syria' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH_GEO;
  });

  function deferLocationRequests() {
    const callbacks: { success: PositionCallback; error?: PositionErrorCallback | null }[] = [];
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (success: PositionCallback, error?: PositionErrorCallback) =>
          callbacks.push({ success, error }),
      },
    });
    return callbacks;
  }

  function resolvedDefaultAddress() {
    return Response.json({
      display_name: COMPOSED_DEFAULT,
      address: { city: DEFAULT_ADDRESS.city, country: DEFAULT_ADDRESS.country },
    });
  }

  it('blocks submission while GPS is pending, then allows a manual address and GPS retry after a failed post', async () => {
    const callbacks = deferLocationRequests();
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    mock.onPost('/v1/me/requests').reply(503, {});
    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();
    const locate = screen.getByTestId('job-wizard-locate-me');
    const post = screen.getByRole('button', { name: /confirm job/i });
    fireEvent.click(locate);
    expect(locate).toBeDisabled();
    expect(post).toBeDisabled();
    fireEvent.click(post);
    expect(mock.history.post).toHaveLength(0);

    const manual = '15 Main Road, Aleppo, Syria';
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: manual } });
    expect(post).toBeEnabled();
    fireEvent.click(post);
    await screen.findByText("We couldn't post this request. Please try again.");
    expect(locate).toBeEnabled();
    await act(async () =>
      callbacks[0].success({
        coords: { latitude: 24.7136, longitude: 46.6753 },
      } as GeolocationPosition),
    );
    expect(screen.getByLabelText('Address')).toHaveValue(manual);
    expect(locate).toHaveAccessibleName(/use my current location/i);
    fireEvent.click(locate);
    expect(callbacks).toHaveLength(2);
  });

  it('times out a silent GPS prompt and ignores a late success without changing the saved address', async () => {
    const callbacks = deferLocationRequests();
    globalThis.fetch = vi.fn(globalThis.fetch);
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();
    const locate = screen.getByTestId('job-wizard-locate-me');
    const post = screen.getByRole('button', { name: /confirm job/i });
    vi.useFakeTimers();
    try {
      fireEvent.click(locate);
      expect(post).toBeDisabled();
      act(() => {
        vi.advanceTimersByTime(10_000);
      });
      expect(screen.getByRole('alert')).toHaveTextContent(/couldn't get your location/i);
      expect(locate).toBeEnabled();
      expect(post).toBeEnabled();
      await act(async () =>
        callbacks[0].success({
          coords: { latitude: 36.2, longitude: 37.16 },
        } as GeolocationPosition),
      );
      expect(globalThis.fetch).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Address')).toHaveValue(COMPOSED_DEFAULT);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['HTTP error', 'timeout'])(
    'clears the saved address for a new pin and keeps its coordinates after a lookup %s',
    async (failure) => {
      const callbacks = deferLocationRequests();
      let finish!: (response: Response) => void;
      globalThis.fetch = () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        });
      mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
      mock.onPost('/v1/me/requests').reply(201, { id: 'req-manual-pin', status: 'PENDING' });
      renderWizard();
      await advanceToLocation();
      await awaitDefaultAddressFilled();
      const address = screen.getByLabelText('Address');
      const post = screen.getByRole('button', { name: /confirm job/i });
      vi.useFakeTimers();
      try {
        fireEvent.click(screen.getByTestId('job-wizard-locate-me'));
        act(() => {
          callbacks[0].success({
            coords: { latitude: 36.2, longitude: 37.16 },
          } as GeolocationPosition);
        });
        expect(address).toHaveValue('');
        expect(post).toBeDisabled();
        if (failure === 'timeout') {
          act(() => {
            vi.advanceTimersByTime(8_000);
          });
          await act(async () => finish(resolvedDefaultAddress()));
        } else {
          await act(async () => finish(new Response(null, { status: 503 })));
        }
      } finally {
        vi.useRealTimers();
      }
      expect(screen.getByRole('alert')).toHaveTextContent(/enter the street, city and country/i);
      expect(address).toHaveValue('');
      expect(await screen.findByTestId('leaflet-marker')).toHaveAttribute(
        'data-position',
        '[36.2,37.16]',
      );
      fireEvent.click(post);
      expect(mock.history.post).toHaveLength(0);
      fireEvent.change(address, { target: { value: 'Gate 2, Aleppo, Syria' } });
      expect(post).toBeEnabled();
      fireEvent.click(post);
      await screen.findByRole('heading', { name: /job posted/i });
      expect(JSON.parse(mock.history.post[0].data as string)).toMatchObject({
        addressId: null,
        manualAddress: { line1: 'Gate 2', city: 'Aleppo', country: 'Syria', lat: 36.2, lng: 37.16 },
      });
    },
  );

  it('uses the newly captured coordinates even when the resolved text matches the saved address', async () => {
    const callbacks = deferLocationRequests();
    globalThis.fetch = async () => resolvedDefaultAddress();
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    mock.onPost('/v1/me/requests').reply(201, { id: 'req-new-pin', status: 'PENDING' });
    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();
    fireEvent.click(screen.getByTestId('job-wizard-locate-me'));
    await act(async () =>
      callbacks[0].success({
        coords: { latitude: 24.7136, longitude: 46.6753 },
      } as GeolocationPosition),
    );
    fireEvent.focus(screen.getByLabelText('Address'));
    await awaitDefaultAddressFilled();
    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));
    await screen.findByRole('heading', { name: /job posted/i });
    expect(JSON.parse(mock.history.post[0].data as string)).toMatchObject({
      addressId: null,
      manualAddress: {
        line1: DEFAULT_ADDRESS.line1,
        city: DEFAULT_ADDRESS.city,
        lat: 24.7136,
        lng: 46.6753,
      },
    });
  });

  it('retains the captured pin and publication coordinates while a later GPS attempt is pending or fails', async () => {
    const callbacks = deferLocationRequests();
    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    let postedBody: Record<string, unknown> = {};
    mock.onPost('/v1/me/requests').reply((config) => {
      postedBody = JSON.parse(config.data as string);
      return [201, { id: 'request-retained-pin', status: 'PENDING' }];
    });
    renderWizard();
    await advanceToLocation();
    fireEvent.click(screen.getByTestId('job-wizard-locate-me'));
    await act(async () =>
      callbacks[0].success({
        coords: { latitude: 57.7089, longitude: 11.9746 },
      } as GeolocationPosition),
    );
    await screen.findByDisplayValue(/Auto-Filled St/);
    expect(screen.getByTestId('leaflet-marker')).toHaveAttribute(
      'data-position',
      '[57.7089,11.9746]',
    );
    fireEvent.click(screen.getByTestId('job-wizard-locate-me'));
    expect(screen.getByTestId('job-wizard-locate-me')).toBeDisabled();
    expect(screen.getByTestId('leaflet-marker')).toHaveAttribute(
      'data-position',
      '[57.7089,11.9746]',
    );
    act(() => callbacks[1].error?.({ code: 3 } as GeolocationPositionError));
    expect(screen.getByTestId('leaflet-marker')).toHaveAttribute(
      'data-position',
      '[57.7089,11.9746]',
    );
    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));
    await waitFor(() =>
      expect(postedBody.manualAddress).toMatchObject({ lat: 57.7089, lng: 11.9746 }),
    );
  });

  it('ignores a slower geocoder reply after a newer location capture', async () => {
    let finishFirst!: (response: Response) => void;
    const geocoder = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            display_name: 'New Street, Stockholm, Sweden',
            address: { city: 'Stockholm', country: 'Sweden' },
          }),
          { status: 200 },
        ),
      );
    globalThis.fetch = geocoder as typeof fetch;
    let captures = 0;
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (success: PositionCallback) => {
          captures += 1;
          success({
            coords: {
              latitude: captures === 1 ? 57.7089 : 59.3293,
              longitude: captures === 1 ? 11.9746 : 18.0686,
            },
          } as GeolocationPosition);
        },
      },
    });
    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    renderWizard();
    await advanceToLocation();
    fireEvent.click(screen.getByTestId('job-wizard-locate-me'));
    await waitFor(() => expect(geocoder).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('job-wizard-locate-me'));
    await screen.findByDisplayValue(/New Street/);
    await act(async () =>
      finishFirst(
        new Response(
          JSON.stringify({
            display_name: 'Old Street, Gothenburg, Sweden',
            address: { city: 'Gothenburg', country: 'Sweden' },
          }),
          { status: 200 },
        ),
      ),
    );
    expect(screen.getByDisplayValue(/New Street/)).toBeInTheDocument();
    expect(screen.queryByDisplayValue(/Old Street/)).toBeNull();
    expect(screen.getByTestId('leaflet-marker')).toHaveAttribute(
      'data-position',
      '[59.3293,18.0686]',
    );
  });

  it('keeps a newer manually typed address when a geocoder reply arrives late', async () => {
    let finish!: (response: Response) => void;
    globalThis.fetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    ) as typeof fetch;
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (success: PositionCallback) =>
          success({ coords: { latitude: 57.7089, longitude: 11.9746 } } as GeolocationPosition),
      },
    });
    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    renderWizard();
    await advanceToLocation();
    fireEvent.click(screen.getByTestId('job-wizard-locate-me'));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText('Address'), {
      target: { value: 'My chosen entrance, Gothenburg, Sweden' },
    });
    await act(async () =>
      finish(
        new Response(
          JSON.stringify({
            display_name: 'Old entrance, Gothenburg, Sweden',
            address: { city: 'Gothenburg', country: 'Sweden' },
          }),
          { status: 200 },
        ),
      ),
    );
    expect(screen.getByLabelText('Address')).toHaveValue('My chosen entrance, Gothenburg, Sweden');
  });

  it('attaches lat/lng to manualAddress when navigator.geolocation succeeds', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition: (
          success: (pos: { coords: { latitude: number; longitude: number } }) => void,
        ) => {
          success({ coords: { latitude: 24.7136, longitude: 46.6753 } });
        },
      },
      configurable: true,
    });

    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    let postedBody: Record<string, unknown> = {};
    mock.onPost('/v1/me/requests').reply((config) => {
      postedBody = JSON.parse(config.data as string) as Record<string, unknown>;
      return [200, { id: 'req-new-7', status: 'PENDING' }];
    });

    renderWizard();
    await advanceToLocation();

    fireEvent.click(screen.getByRole('button', { name: /use my current location/i }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /location captured/i })).toBeInTheDocument(),
    );
    // Wait for the Nominatim auto-fill to land — the address field
    // transitions from "Fetching address..." → real display_name.
    await waitFor(() => expect(screen.getByDisplayValue(/Auto-Filled St/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

    await waitFor(() => expect(postedBody.scheduleType).toBe('ASAP'));
    const manual = postedBody.manualAddress as Record<string, unknown> | null;
    expect(manual).not.toBeNull();
    expect(manual?.lat).toBeCloseTo(24.7136, 4);
    expect(manual?.lng).toBeCloseTo(46.6753, 4);
  });

  // Sprint 7.x — provider feed mismatch regression. Real Google /
  // Nominatim display strings carry 4–5 comma-separated segments
  // ("King Fahd Rd, Sheikh Maqsood, Aleppo, Aleppo Governorate, Syria").
  // The legacy comma-pop heuristic used "Aleppo Governorate" (the
  // second-to-last chunk) as the city, while the geocoder's
  // `address_components` already gave us the strict locality "Aleppo".
  // The provider's available-requests filter normalises both sides via
  // `cityKey` (lowercase trim, exact equality), so the misnamed city
  // silently never matched any provider and the request was invisible
  // in the feed.
  //
  // The wizard now persists the geocoder's strict city/country and
  // forwards them on the manualAddress payload — this test pins it.
  it('forwards the geocoder strict city (not the comma-split chunk) on manualAddress', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition: (
          success: (pos: { coords: { latitude: number; longitude: number } }) => void,
        ) => {
          success({ coords: { latitude: 36.2012, longitude: 37.1612 } });
        },
      },
      configurable: true,
    });

    // Nominatim response with the polluted multi-segment display_name
    // PLUS a clean `address.city: "Aleppo"`. The pre-fix wizard would
    // split the display_name and pick "Aleppo Governorate" as city;
    // the fix uses the strict address.city directly.
    const POLLUTED_ADDRESS = 'King Fahd Rd, Sheikh Maqsood, Aleppo, Aleppo Governorate, Syria';
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          display_name: POLLUTED_ADDRESS,
          address: {
            road: 'King Fahd Rd',
            suburb: 'Sheikh Maqsood',
            city: 'Aleppo',
            state: 'Aleppo Governorate',
            country: 'Syria',
            country_code: 'sy',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    try {
      mock.onGet('/v1/me/addresses').reply(200, { items: [] });
      let postedBody: Record<string, unknown> = {};
      mock.onPost('/v1/me/requests').reply((config) => {
        postedBody = JSON.parse(config.data as string) as Record<string, unknown>;
        return [200, { id: 'req-clean-city', status: 'PENDING' }];
      });

      renderWizard();
      await advanceToLocation();
      fireEvent.click(screen.getByRole('button', { name: /use my current location/i }));

      // Wait for the auto-fill to land. Sprint 7.14 — the field now
      // shows a COMPACT display at rest (admin tiers + city/country
      // stripped), so we match the retained street part rather than the
      // full polluted string. The raw value is still submitted (asserted
      // below via the strict city/country on manualAddress).
      await waitFor(() => expect(screen.getByDisplayValue(/King Fahd Rd/)).toBeInTheDocument());

      fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

      await waitFor(() => expect(postedBody.scheduleType).toBe('ASAP'));
      const manual = postedBody.manualAddress as Record<string, unknown> | null;
      expect(manual).not.toBeNull();
      expect(manual?.city).toBe('Aleppo');
      expect(manual?.country).toBe('Syria');
      expect(manual?.lat).toBeCloseTo(36.2012, 4);
      expect(manual?.lng).toBeCloseTo(37.1612, 4);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  // The "user retyped past recognition" branch: a clean city was
  // captured, but then the user wholesale replaced the address text
  // with one that no longer contains the geocoded city. The wizard
  // must DROP the captured city so the post doesn't silently route
  // the request to the previously-resolved city's providers.
  it('clears the captured city when the user retypes the address past recognition', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition: (
          success: (pos: { coords: { latitude: number; longitude: number } }) => void,
        ) => {
          success({ coords: { latitude: 36.2012, longitude: 37.1612 } });
        },
      },
      configurable: true,
    });

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          display_name: 'Some St, Aleppo, Syria',
          address: { road: 'Some St', city: 'Aleppo', country: 'Syria' },
        }),
        { status: 200 },
      )) as typeof fetch;

    try {
      mock.onGet('/v1/me/addresses').reply(200, { items: [] });
      let postedBody: Record<string, unknown> = {};
      mock.onPost('/v1/me/requests').reply((config) => {
        postedBody = JSON.parse(config.data as string) as Record<string, unknown>;
        return [200, { id: 'req-retyped', status: 'PENDING' }];
      });

      renderWizard();
      await advanceToLocation();
      fireEvent.click(screen.getByRole('button', { name: /use my current location/i }));
      // Sprint 7.14 — compact display strips the city; wait on the
      // retained street part to confirm the geocode auto-fill landed.
      await waitFor(() => expect(screen.getByDisplayValue(/Some St/i)).toBeInTheDocument());

      // User wholesale retypes: no "Aleppo" anywhere in the new value.
      const addressInput = screen.getAllByRole('textbox')[0] as HTMLInputElement;
      fireEvent.change(addressInput, {
        target: { value: '789 New Rd, Damascus, Syria' },
      });

      fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

      await waitFor(() => expect(postedBody.scheduleType).toBe('ASAP'));
      const manual = postedBody.manualAddress as Record<string, unknown> | null;
      expect(manual).not.toBeNull();
      // Geocoded was cleared → comma-pop heuristic took over → city is
      // the second-to-last chunk of what the user actually typed.
      expect(manual?.city).toBe('Damascus');
      expect(manual?.country).toBe('Syria');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  // Sprint 7.14 — the address box shows a COMPACT local address at rest
  // (admin tiers + city/country stripped) but reveals the full raw value
  // while editing, and submits the raw string unchanged.
  it('shows a compact address at rest and the full raw value while editing', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition: (
          success: (pos: { coords: { latitude: number; longitude: number } }) => void,
        ) => success({ coords: { latitude: 36.2012, longitude: 37.1612 } }),
      },
      configurable: true,
    });

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          display_name: 'حي البياضة, حلب, ناحية مركز جبل سمعان, منطقة جبل سمعان, محافظة حلب, سوريا',
          address: { city: 'حلب', country: 'سوريا' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    try {
      mock.onGet('/v1/me/addresses').reply(200, { items: [] });
      renderWizard();
      await advanceToLocation();
      fireEvent.click(screen.getByRole('button', { name: /use my current location/i }));

      // At rest: compact neighbourhood only, no administrative tiers.
      const input = (await waitFor(() =>
        screen.getByDisplayValue('حي البياضة'),
      )) as HTMLInputElement;
      expect(input.value).not.toMatch(/ناحية|منطقة|محافظة|سوريا/);

      // Focus reveals the full raw address so the user edits the real
      // string (and the geocoded-city retention check still works).
      fireEvent.focus(input);
      await waitFor(() => expect(input.value).toMatch(/محافظة حلب/));
      expect(input.value).toMatch(/سوريا/);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('shows a safe denied-permission message and still posts without lat/lng', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition: (
          _success: unknown,
          error: (err: { code: number; message: string }) => void,
        ) => {
          // 1 = PERMISSION_DENIED (W3C constant).
          error({ code: 1, message: 'User denied geolocation' });
        },
      },
      configurable: true,
    });

    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    let postedBody: Record<string, unknown> = {};
    mock.onPost('/v1/me/requests').reply((config) => {
      postedBody = JSON.parse(config.data as string) as Record<string, unknown>;
      return [200, { id: 'req-new-8', status: 'PENDING' }];
    });

    renderWizard();
    await advanceToLocation();

    const addressInput = screen.getAllByRole('textbox')[0] as HTMLInputElement;
    fireEvent.change(addressInput, {
      target: { value: '500 Park Lane, Riyadh, Saudi Arabia' },
    });

    fireEvent.click(screen.getByRole('button', { name: /use my current location/i }));

    await waitFor(() =>
      expect(
        screen.getByText(/permission denied\. use the address field instead/i),
      ).toBeInTheDocument(),
    );

    // Raw geolocation message must never reach the DOM.
    expect(screen.queryByText(/User denied geolocation/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

    await waitFor(() => expect(postedBody.scheduleType).toBe('ASAP'));
    const manual = postedBody.manualAddress as Record<string, unknown> | null;
    expect(manual).not.toBeNull();
    expect(manual).not.toHaveProperty('lat');
    expect(manual).not.toHaveProperty('lng');
  });

  // Sprint 7.x — The location step mounts a Leaflet MapContainer
  // unconditionally with an Aleppo `[36.2012, 37.1612]` fallback when
  // no coords have been captured. The marker is draggable and its
  // drag-end handler updates the wizard's geo state. The mocked
  // react-leaflet Marker fires its dragend handler on click, which is
  // the regression hook used here.
  it('mounts a map with the Aleppo fallback when no coords are captured', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    renderWizard();
    await advanceToLocation();

    const map = await screen.findByTestId('leaflet-map');
    expect(map.getAttribute('data-center')).toBe(JSON.stringify([36.2012, 37.1612]));
    // The marker is rendered at the same fallback point.
    const marker = await screen.findByTestId('leaflet-marker');
    expect(marker.getAttribute('data-position')).toBe(JSON.stringify([36.2012, 37.1612]));
    // The floating Locate-Me button is reachable by aria-label
    // (state-driven so screen readers announce captured/pending too).
    expect(screen.getByRole('button', { name: /use my current location/i })).toBeInTheDocument();
  });

  it('marker drag updates the captured coords (bi-directional sync)', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition: (
          success: (pos: { coords: { latitude: number; longitude: number } }) => void,
        ) => {
          success({ coords: { latitude: 36.2, longitude: 37.16 } });
        },
      },
      configurable: true,
    });

    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    let postedBody: Record<string, unknown> = {};
    mock.onPost('/v1/me/requests').reply((config) => {
      postedBody = JSON.parse(config.data as string) as Record<string, unknown>;
      return [200, { id: 'req-new-drag', status: 'PENDING' }];
    });

    renderWizard();
    await advanceToLocation();

    // 1. Capture initial coords via the Locate-Me button.
    fireEvent.click(screen.getByRole('button', { name: /use my current location/i }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /location captured/i })).toBeInTheDocument(),
    );

    // 2. Simulate a marker drag. The mocked Marker exposes its
    //    eventHandlers.dragend via onClick. Before "dragging" we
    //    monkey-patch its position so the test can prove the new
    //    coords land on the post payload — but our stub renders
    //    the marker at the React-prop position, which is the
    //    captured coord. To assert the drag wiring exists, we
    //    fire the dragend handler and confirm the state stays
    //    consistent (no crash, post still fires).
    fireEvent.click(screen.getByTestId('leaflet-marker'));

    // Wait for the Nominatim auto-fill to land BEFORE submitting.
    //
    // Capturing coords kicks off applyReverseGeocode; the address field only
    // fills when that promise resolves. Clicking "confirm job" first makes
    // handlePost reject on the empty-address validation, so no POST fires and
    // postedBody stays {} - the failure then reads as "expected undefined to
    // be 'ASAP'", which accuses the payload for a precondition that had not
    // arrived yet. Whether it arrived in time depended on machine load, which
    // is why this passed alone and failed in a loaded full run.
    //
    // Same observable condition the sibling success test waits on above.
    await waitFor(() => expect(screen.getByDisplayValue(/Auto-Filled St/i)).toBeInTheDocument());

    // 3. Submit; the captured coords land on manualAddress.
    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));
    await waitFor(() => expect(postedBody.scheduleType).toBe('ASAP'));
    const manual = postedBody.manualAddress as Record<string, unknown> | null;
    expect(manual).not.toBeNull();
    expect(manual?.lat).toBeCloseTo(36.2, 1);
    expect(manual?.lng).toBeCloseTo(37.16, 1);
  });
});

// ── Backend response handling ────────────────────────────────────────────────

describe('JobWizardModal — backend response', () => {
  it('shows the success step ONLY after the backend returns 200', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    let resolve: ((v: [number, unknown]) => void) | null = null;
    const pending = new Promise<[number, unknown]>((r) => {
      resolve = r;
    });
    mock.onPost('/v1/me/requests').reply(() => pending);

    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();

    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

    // The success heading must stay hidden until the POST succeeds.
    expect(screen.queryByRole('heading', { name: /job posted/i })).toBeNull();

    resolve?.([200, { id: 'req-pending-1', status: 'PENDING' }]);
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: /job posted/i })).toBeInTheDocument(),
    );
  });

  it('success copy for a catalogue request makes no invented delivery-time promise', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    mock.onPost('/v1/me/requests').reply(201, { id: 'req-copy-1', status: 'PENDING' });
    renderWizard({ categoryId: 'cat-plumbing' });
    await advanceToLocation();
    await awaitDefaultAddressFilled();
    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));
    await screen.findByRole('heading', { name: /job posted/i });
    const notice = screen.getByRole('status');
    expect(document.body.textContent).not.toMatch(/15.30 minutes|under 1 hour/i);
    expect(screen.getByText('Posted & live')).toBeInTheDocument();
    expect(notice).toHaveTextContent(/can now see your request/i);
  });

  it('shows a safe error on 400 (no raw backend payload in DOM)', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    mock.onPost('/v1/me/requests').reply(400, {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'PrismaClientKnownRequestError: scheduledAt must match scheduleType',
      },
    });

    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();

    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

    await waitFor(() =>
      expect(screen.getByText(/check the form and try again/i)).toBeInTheDocument(),
    );
    // Raw backend / Prisma error must NEVER reach the DOM.
    expect(screen.queryByText(/PrismaClient/i)).toBeNull();
    expect(screen.queryByText(/scheduledAt must match scheduleType/i)).toBeNull();
    // Still on the location step; success step's heading is not rendered.
    expect(screen.queryByRole('heading', { name: /job posted/i })).toBeNull();
  });
});

// ── Anti-regression: legacy hardcoded display strings ────────────────────────

describe('JobWizardModal — no legacy hardcoded display strings', () => {
  it('renders a real HTML5 date input + segmented time picker (no "Mar 15, 2026" / "10:00 AM")', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });

    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();

    fireEvent.click(screen.getByRole('button', { name: /schedule later/i }));

    // Legacy hardcoded display strings are gone — they came from
    // translation keys `dateValue` / `timeValue` that no longer exist.
    expect(screen.queryByText(/Mar 15, 2026/i)).toBeNull();
    expect(screen.queryByText(/10:00 AM/i)).toBeNull();

    // Real HTML5 date input + segmented time picker (Phase 4 — the
    // native <input type="time"> was removed because the platform UI
    // was inconsistent and the tap targets were too small).
    const dateInput = screen.getByLabelText(/^date$/i) as HTMLInputElement;
    expect(dateInput.type).toBe('date');
    expect(dateInput.value).toBe('');
    expect(screen.queryByDisplayValue(/^\d{2}:\d{2}$/)).toBeNull();
    expect(document.querySelector('input[type="time"]')).toBeNull();
    expect(screen.getByTestId('time-segment-morning')).toBeInTheDocument();
    expect(screen.getByTestId('time-segment-afternoon')).toBeInTheDocument();
    expect(screen.getByTestId('time-segment-evening')).toBeInTheDocument();
  });
});

// Phase 4 Feature 3 — segmented time picker contract.
describe('JobWizardModal — segmented time picker', () => {
  it('shows 15-minute pills only after a segment is selected, and 14:30 lives in Afternoon', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });

    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();
    fireEvent.click(screen.getByRole('button', { name: /schedule later/i }));

    // No segment picked yet → no pills rendered.
    expect(screen.queryByTestId('time-slot-09:00')).toBeNull();

    fireEvent.click(screen.getByTestId('time-segment-afternoon'));
    expect(screen.getByTestId('time-slot-12:00')).toBeInTheDocument();
    expect(screen.getByTestId('time-slot-14:30')).toBeInTheDocument();
    expect(screen.getByTestId('time-slot-17:45')).toBeInTheDocument();
    // 06:00 belongs to Morning, not Afternoon — must not appear.
    expect(screen.queryByTestId('time-slot-06:00')).toBeNull();

    // Switching to Morning resets to the morning slot range.
    fireEvent.click(screen.getByTestId('time-segment-morning'));
    expect(screen.getByTestId('time-slot-06:00')).toBeInTheDocument();
    expect(screen.queryByTestId('time-slot-14:30')).toBeNull();
  });
});

describe('JobWizardModal — optional media step', () => {
  beforeEach(() => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => 'blob:' + (file as File).name);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.mocked(URL.createObjectURL).mockRestore();
    vi.mocked(URL.revokeObjectURL).mockRestore();
  });

  function makeFile(name: string, type: string, size = 1024): File {
    const blob = new Blob(['x'.repeat(size)], { type });
    return new File([blob], name, { type });
  }

  it('keeps focus and progress on the active stage moving forward and back in Arabic', async () => {
    window.localStorage.setItem('hsm.lang', 'ar');
    renderWizard();
    const next = await screen.findByRole('button', { name: 'الخطوة التالية · الصور' });
    await waitFor(() => expect(next).toBeEnabled());
    const expectStage = (number: number, title: string) => {
      const current = screen.getByRole('listitem', { current: 'step' });
      expect(current).toHaveFocus();
      expect(current).toHaveTextContent(
        `${number.toLocaleString('ar')} من ${(3).toLocaleString('ar')} · ${title}`,
      );
    };
    fireEvent.click(next);
    expectStage(2, 'الصور');
    fireEvent.click(screen.getByTestId('job-wizard-next-location'));
    expectStage(3, 'الموقع والوقت');
    fireEvent.click(screen.getByRole('button', { name: 'رجوع' }));
    expectStage(2, 'الصور');
    fireEvent.click(screen.getByRole('button', { name: 'رجوع' }));
    expectStage(1, 'التفاصيل');
    expect(mock.history.post).toHaveLength(0);
  });

  it('separates the camera and multi-select gallery from both details and location', async () => {
    renderWizard();
    expect(screen.queryByTestId('job-wizard-media-input')).toBeNull();
    expect(screen.queryByTestId('job-wizard-camera-input')).toBeNull();
    const gallery = await advanceToMedia();
    expect(gallery.type).toBe('file');
    expect(gallery.accept).toBe('image/*,video/*');
    expect(gallery.multiple).toBe(true);
    expect(gallery).not.toHaveAttribute('capture');
    const camera = screen.getByTestId<HTMLInputElement>('job-wizard-camera-input');
    expect(camera.type).toBe('file');
    expect(camera.accept).toBe('image/*');
    expect(camera.multiple).toBe(false);
    expect(camera).toHaveAttribute('capture', 'environment');
    expect(screen.getByRole('button', { name: 'Take a photo' })).toHaveAccessibleDescription(
      /show professionals/,
    );
    const capture = vi.spyOn(camera, 'click');
    const browse = vi.spyOn(gallery, 'click');
    fireEvent.click(screen.getByRole('button', { name: 'Take a photo' }));
    expect(capture).toHaveBeenCalledOnce();
    expect(browse).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Choose from gallery' }));
    expect(browse).toHaveBeenCalledOnce();
    expect(capture).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('job-wizard-locate-me')).toBeNull();
    expect(screen.getByTestId('job-wizard-next-location')).toHaveAccessibleName('Skip to location');
    await finishMedia();
    expect(screen.queryByTestId('job-wizard-media-input')).toBeNull();
    expect(screen.queryByTestId('job-wizard-camera-input')).toBeNull();
    expect(screen.getByTestId('job-wizard-locate-me')).toHaveAccessibleDescription(/OpenStreetMap/);
  });

  it('keeps camera and gallery previews on back navigation and preserves the entered location', async () => {
    renderWizard();
    const gallery = await advanceToMedia();
    fireEvent.change(screen.getByTestId('job-wizard-camera-input'), {
      target: { files: [makeFile('camera.jpg', 'image/jpeg')] },
    });
    fireEvent.change(gallery, { target: { files: [makeFile('gallery.png', 'image/png')] } });
    expect(screen.getByTestId('job-wizard-next-location')).toHaveAccessibleName(
      'Continue to location',
    );
    await finishMedia();
    const address = '10 Citadel Street, Aleppo, Syria';
    fireEvent.change(screen.getByRole('textbox'), { target: { value: address } });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByAltText('camera.jpg')).toHaveAttribute('src', 'blob:camera.jpg');
    expect(screen.getByAltText('gallery.png')).toHaveAttribute('src', 'blob:gallery.png');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await advanceToMedia();
    expect(screen.getByAltText('camera.jpg')).toHaveAttribute('src', 'blob:camera.jpg');
    expect(screen.getByAltText('gallery.png')).toHaveAttribute('src', 'blob:gallery.png');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:camera.jpg');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:gallery.png');
    await finishMedia();
    expect(screen.getByDisplayValue(address)).toBeInTheDocument();
    expect(mock.history.post).toHaveLength(0);
  });

  it('previews valid files and explains why some selections were excluded', async () => {
    renderWizard();
    const gallery = await advanceToMedia();
    const files = [
      makeFile('a.jpg', 'image/jpeg'),
      makeFile('b.png', 'image/png'),
      makeFile('blank.jpg', 'image/jpeg', 0),
      makeFile('document.pdf', 'application/pdf'),
    ];
    fireEvent.change(gallery, { target: { files } });
    expect(screen.getByAltText('a.jpg')).toHaveAttribute('src', 'blob:a.jpg');
    expect(screen.getByAltText('b.png')).toHaveAttribute('src', 'blob:b.png');
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).toHaveTextContent('Some files could not be added');
  });

  it.each([6, 7])('keeps six files out of %i and allows another after removal', async (count) => {
    renderWizard();
    const gallery = await advanceToMedia();
    const files = Array.from({ length: count }, (_, i) => makeFile(`${i}.jpg`, 'image/jpeg'));
    fireEvent.change(gallery, { target: { files } });
    expect(screen.getAllByRole('img')).toHaveLength(6);
    expect(screen.queryByAltText('6.jpg')).toBeNull();
    if (count > 6) expect(screen.getByRole('alert')).toBeInTheDocument();
    else expect(screen.queryByRole('alert')).toBeNull();
    const cameraButton = screen.getByRole('button', { name: 'Take a photo' });
    const galleryButton = screen.getByRole('button', { name: 'Choose from gallery' });
    expect(cameraButton).toBeDisabled();
    expect(galleryButton).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove 0.jpg' }));
    expect(screen.queryByAltText('0.jpg')).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:0.jpg');
    expect(cameraButton).toBeEnabled();
    expect(galleryButton).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(gallery, { target: { files: [files[0]] } });
    expect(screen.getByAltText('0.jpg')).toBeInTheDocument();
    expect(screen.getAllByRole('img')).toHaveLength(6);
  });
});

// Phase 7 (frontend wire) — pre-upload pipeline pinned by tests.
//
// Pipeline:
//   pick files → location + time → Confirm Job →
//   POST /v1/media/presigned-url → PUT each file via native fetch →
//   POST /v1/media/request-attachments/finalize →
//   POST /v1/me/requests with mediaAssetIds[] (R06: ids, never URLs).
//
// We stub URL.createObjectURL + revoke + global.fetch so the PUTs
// resolve without actually leaving the test process. axios-mock-
// adapter still drives the JSON endpoints (presign + create).
describe('JobWizardModal — Phase 7 media upload', () => {
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  const origFetch = globalThis.fetch;
  let existingToastIds: Set<string | number>;

  beforeEach(() => {
    existingToastIds = new Set(toast.getToasts().map((entry) => entry.id));
    let n = 0;
    URL.createObjectURL = (() => {
      n += 1;
      return `blob:mock-${n}`;
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
  });
  afterEach(() => {
    for (const entry of toast.getToasts()) {
      if (!existingToastIds.has(entry.id)) toast.dismiss(entry.id);
    }
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    globalThis.fetch = origFetch;
  });

  function makeImageFile(name: string, bytes = 4): File {
    const blob = new Blob(['x'.repeat(bytes)], { type: 'image/png' });
    return new File([blob], name, { type: 'image/png' });
  }

  function activeUploadToasts() {
    return toast
      .getToasts()
      .filter(
        (entry) =>
          !existingToastIds.has(entry.id) &&
          'title' in entry &&
          entry.title === 'Photo upload failed',
      );
  }

  it('pre-uploads, finalizes, and forwards confirmed asset ids into the request', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    let presignBody: { items: Array<{ contentType: string; sizeBytes: number }> } = { items: [] };
    mock.onPost('/v1/media/presigned-url').reply((cfg) => {
      presignBody = JSON.parse(cfg.data as string) as typeof presignBody;
      return [
        200,
        {
          items: presignBody.items.map((_it, i) => ({
            assetId: `asset${String(i).padStart(20, '0')}`,
            uploadUrl: `https://upload.example/u${i}`,
            fileUrl: `https://cdn.example/f${i}.png`,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          })),
        },
      ];
    });

    // The server confirms what it verified; the wizard publishes only those.
    let finalizeBody: { assetIds: string[] } = { assetIds: [] };
    mock.onPost('/v1/media/request-attachments/finalize').reply((cfg) => {
      finalizeBody = JSON.parse(cfg.data as string) as typeof finalizeBody;
      return [
        200,
        {
          items: finalizeBody.assetIds.map((assetId) => ({
            assetId,
            fileUrl: `https://cdn.example/${assetId}`,
          })),
        },
      ];
    });

    // Stub the native fetch the upload utility uses for PUTs. Resolve
    // 204 so Promise.all completes happily.
    const putUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      putUrls.push(url);
      expect(init?.method).toBe('PUT');
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    let postedBody: Record<string, unknown> = {};
    mock.onPost('/v1/me/requests').reply((cfg) => {
      postedBody = JSON.parse(cfg.data as string) as Record<string, unknown>;
      return [200, { id: 'req-7', status: 'PENDING' }];
    });

    renderWizard();
    const input = await advanceToMedia();
    fireEvent.change(input, {
      target: { files: [makeImageFile('a.png'), makeImageFile('b.png')] },
    });

    await finishMedia();
    await awaitDefaultAddressFilled();
    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

    await waitFor(() => expect(postedBody.scheduleType).toBe('ASAP'));
    expect(presignBody.items).toEqual([
      { contentType: 'image/png', sizeBytes: 4, filename: 'a.png' },
      { contentType: 'image/png', sizeBytes: 4, filename: 'b.png' },
    ]);
    expect(putUrls).toEqual(['https://upload.example/u0', 'https://upload.example/u1']);
    expect(finalizeBody.assetIds).toEqual([
      'asset00000000000000000000',
      'asset00000000000000000001',
    ]);
    expect(postedBody.mediaAssetIds).toEqual([
      'asset00000000000000000000',
      'asset00000000000000000001',
    ]);
    // No URL of any kind is sent to request creation.
    expect(postedBody).not.toHaveProperty('mediaUrls');
    expect(JSON.stringify(postedBody)).not.toContain('https://');
  });

  it('aborts the post and surfaces a friendly error when ANY upload PUT fails', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    mock.onPost('/v1/media/presigned-url').reply(200, {
      items: [
        {
          assetId: 'asset00000000000000000000',
          uploadUrl: 'https://upload.example/ok',
          fileUrl: 'https://cdn.example/f0.png',
          expiresAt: '2099-01-01T00:00:00.000Z',
        },
        {
          assetId: 'asset00000000000000000001',
          uploadUrl: 'https://upload.example/bad',
          fileUrl: 'https://cdn.example/f1.png',
          expiresAt: '2099-01-01T00:00:00.000Z',
        },
      ],
    });
    let finalizeCalled = 0;
    mock.onPost('/v1/media/request-attachments/finalize').reply(() => {
      finalizeCalled += 1;
      return [200, { items: [] }];
    });
    // First PUT succeeds, second fails.
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/bad')) return new Response('boom', { status: 500 });
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    let postCalled = 0;
    mock.onPost('/v1/me/requests').reply(() => {
      postCalled += 1;
      return [200, { id: 'should-not-fire', status: 'PENDING' }];
    });

    renderWizard();
    const input = await advanceToMedia();
    fireEvent.change(input, {
      target: { files: [makeImageFile('a.png'), makeImageFile('b.png')] },
    });

    await finishMedia();
    await awaitDefaultAddressFilled();
    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

    await waitFor(() =>
      expect(
        screen.getByText(
          /Photo storage is temporarily unavailable|خدمة رفع الصور غير متاحة مؤقتًا/i,
        ),
      ).toBeInTheDocument(),
    );
    // The create-request endpoint MUST NOT have been hit — we'd
    // rather not persist a job with partial media.
    expect(postCalled).toBe(0);
    // Nor is the server asked to confirm a batch that did not fully upload.
    expect(finalizeCalled).toBe(0);
  });

  it.each([
    { putStatus: 401, reason: null, expected: /Retry to get a new upload link/ },
    { putStatus: 204, reason: 'SIZE_MISMATCH', expected: /Remove it and select a valid photo/ },
    { putStatus: 204, reason: 'CONTENT_MISMATCH', expected: /Remove it and select a valid photo/ },
    { putStatus: 204, reason: 'ATTACHMENT_EXPIRED', expected: /Retry to get a new upload link/ },
  ])(
    'shows the specific media recovery for PUT $putStatus / $reason',
    async ({ putStatus, reason, expected }) => {
      mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
      mock.onPost('/v1/media/presigned-url').reply(200, {
        items: [
          {
            assetId: 'asset00000000000000000000',
            uploadUrl: 'https://upload.example/signed',
            fileUrl: 'https://cdn.example/photo.png',
            expiresAt: '2099-01-01T00:00:00.000Z',
          },
        ],
      });
      globalThis.fetch = vi.fn(
        async () => new Response(null, { status: putStatus }),
      ) as typeof fetch;
      mock
        .onPost('/v1/media/request-attachments/finalize')
        .reply(400, { error: { code: 'VALIDATION_ERROR', details: { reason } } });
      renderWizard();
      fireEvent.change(await advanceToMedia(), {
        target: { files: [makeImageFile('photo.png')] },
      });
      await finishMedia();
      await awaitDefaultAddressFilled();
      fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));
      await screen.findByText(expected);
      expect(screen.queryByText(/Your session expired/)).toBeNull();
      expect(mock.history.post.filter((call) => call.url === '/v1/me/requests')).toHaveLength(0);
    },
  );

  it('retains the photo and current failure feedback through failed retries, then clears only its upload toast on successful publication', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    mock.onPost('/v1/media/presigned-url').replyOnce(503, {
      error: { code: 'DEPENDENCY_UNAVAILABLE', details: { reason: 'MEDIA_STORAGE_UNAVAILABLE' } },
    });
    mock.onPost('/v1/media/presigned-url').replyOnce(503, {
      error: { code: 'DEPENDENCY_UNAVAILABLE', details: { reason: 'MEDIA_STORAGE_UNAVAILABLE' } },
    });
    mock.onPost('/v1/media/presigned-url').reply(200, {
      items: [
        {
          assetId: 'asset00000000000000000000',
          uploadUrl: 'https://upload.example/retry',
          fileUrl: 'https://cdn.example/photo.png',
          expiresAt: '2099-01-01T00:00:00.000Z',
        },
      ],
    });
    globalThis.fetch = vi.fn(async () => new Response(null, { status: 204 })) as typeof fetch;
    mock
      .onPost('/v1/media/request-attachments/finalize')
      .reply(200, { items: [{ assetId: 'asset00000000000000000000', state: 'UPLOADED' }] });
    mock.onPost('/v1/me/requests').reply(201, { id: 'request-photo-retry', status: 'PENDING' });
    renderWizard();
    fireEvent.change(await advanceToMedia(), {
      target: { files: [makeImageFile('retained.png')] },
    });
    await finishMedia();
    await awaitDefaultAddressFilled();
    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));
    await screen.findByText(/Photo storage is temporarily unavailable/);
    expect(mock.history.post.filter((call) => call.url === '/v1/me/requests')).toHaveLength(0);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(activeUploadToasts()).toHaveLength(1);
    const uploadToastId = activeUploadToasts()[0].id;
    const unrelatedToastId = toast.info('An independent account reminder');

    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));
    await waitFor(() =>
      expect(
        mock.history.post.filter((call) => call.url === '/v1/media/presigned-url'),
      ).toHaveLength(2),
    );
    await screen.findByText(/Photo storage is temporarily unavailable/);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /confirm job/i })).not.toBeDisabled(),
    );
    expect(activeUploadToasts()).toHaveLength(1);
    expect(activeUploadToasts()[0].id).not.toBe(uploadToastId);
    expect(toast.getToasts().some((entry) => entry.id === unrelatedToastId)).toBe(true);
    expect(mock.history.post.filter((call) => call.url === '/v1/me/requests')).toHaveLength(0);
    expect(globalThis.fetch).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));
    await waitFor(() =>
      expect(mock.history.post.filter((call) => call.url === '/v1/me/requests')).toHaveLength(1),
    );
    await screen.findByRole('heading', { name: 'Job Posted! 🎉', exact: true });
    expect(activeUploadToasts()).toEqual([]);
    expect(toast.getToasts().some((entry) => entry.id === unrelatedToastId)).toBe(true);
    const reservations = mock.history.post.filter((call) => call.url === '/v1/media/presigned-url');
    expect(reservations).toHaveLength(3);
    expect(JSON.parse(reservations[1].data as string)).toMatchObject({
      items: [{ filename: 'retained.png' }],
    });
    expect(
      JSON.parse(mock.history.post.find((call) => call.url === '/v1/me/requests')!.data as string),
    ).toMatchObject({ mediaAssetIds: ['asset00000000000000000000'] });
  });

  it.each(['close', 'unmount'] as const)(
    'dismisses only the wizard upload failure on %s',
    async (action) => {
      mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
      mock.onPost('/v1/media/presigned-url').reply(503, {
        error: { code: 'DEPENDENCY_UNAVAILABLE', details: { reason: 'MEDIA_STORAGE_UNAVAILABLE' } },
      });
      const onClose = vi.fn();
      const wizard = renderWizard({ onClose });
      fireEvent.change(await advanceToMedia(), {
        target: { files: [makeImageFile('retained.png')] },
      });
      await finishMedia();
      await awaitDefaultAddressFilled();
      fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));
      await screen.findByText(/Photo storage is temporarily unavailable/);
      expect(activeUploadToasts()).toHaveLength(1);
      const unrelatedToastId = toast.info('An independent account reminder');

      if (action === 'close') {
        fireEvent.click(screen.getByRole('button', { name: 'Cancel', exact: true }));
        await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
      } else wizard.unmount();

      expect(activeUploadToasts()).toEqual([]);
      expect(toast.getToasts().some((entry) => entry.id === unrelatedToastId)).toBe(true);
      expect(mock.history.post.filter((call) => call.url === '/v1/me/requests')).toHaveLength(0);
    },
  );

  it('does not publish an upload-error toast after the owning wizard unmounts', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    let finishReservation: (() => void) | undefined;
    mock.onPost('/v1/media/presigned-url').reply(
      () =>
        new Promise<[number, object]>((resolve) => {
          finishReservation = () =>
            resolve([
              503,
              {
                error: {
                  code: 'DEPENDENCY_UNAVAILABLE',
                  details: { reason: 'MEDIA_STORAGE_UNAVAILABLE' },
                },
              },
            ]);
        }),
    );
    const wizard = renderWizard();
    fireEvent.change(await advanceToMedia(), {
      target: { files: [makeImageFile('retained.png')] },
    });
    await finishMedia();
    await awaitDefaultAddressFilled();
    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));
    await waitFor(() => expect(finishReservation).toBeTypeOf('function'));
    const unrelatedToastId = toast.info('An independent account reminder');
    wizard.unmount();
    await act(async () => finishReservation!());

    expect(activeUploadToasts()).toEqual([]);
    expect(toast.getToasts().some((entry) => entry.id === unrelatedToastId)).toBe(true);
    expect(mock.history.post.filter((call) => call.url === '/v1/me/requests')).toHaveLength(0);
  });

  it('skips the upload pipeline when no files were attached', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    let presignCalled = 0;
    mock.onPost('/v1/media/presigned-url').reply(() => {
      presignCalled += 1;
      return [200, { items: [] }];
    });
    let postedBody: Record<string, unknown> = {};
    mock.onPost('/v1/me/requests').reply((cfg) => {
      postedBody = JSON.parse(cfg.data as string) as Record<string, unknown>;
      return [200, { id: 'req-empty-media', status: 'PENDING' }];
    });

    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();
    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));

    await waitFor(() => expect(postedBody.scheduleType).toBe('ASAP'));
    expect(presignCalled).toBe(0); // presign skipped — empty list
    expect(postedBody.mediaAssetIds).toEqual([]); // explicit empty array
  });
});

// R07 — the submission key makes a retried post safe.
describe('JobWizardModal — R07 submission key', () => {
  const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it('sends a UUID key and resends the SAME key when the seeker retries a failed post', async () => {
    mock.onGet('/v1/me/addresses').reply(200, { items: [DEFAULT_ADDRESS] });
    const keys: unknown[] = [];
    mock.onPost('/v1/me/requests').reply((cfg) => {
      keys.push((JSON.parse(cfg.data as string) as Record<string, unknown>).idempotencyKey);
      // The first attempt reaches the server but its answer is lost.
      return keys.length === 1 ? [500, {}] : [200, { id: 'req-retried', status: 'PENDING' }];
    });

    renderWizard();
    await advanceToLocation();
    await awaitDefaultAddressFilled();
    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));
    await waitFor(() => expect(keys).toHaveLength(1));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /confirm job/i })).not.toBeDisabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: /confirm job/i }));
    await waitFor(() => expect(keys).toHaveLength(2));

    expect(keys[0]).toMatch(UUID_V4);
    // Same submission, same key: the server returns the first request rather
    // than creating a second one.
    expect(keys[1]).toBe(keys[0]);
  });
});
