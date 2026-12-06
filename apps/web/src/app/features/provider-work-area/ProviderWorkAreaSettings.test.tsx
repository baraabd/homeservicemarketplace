import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import type {
  ProviderWorkArea,
  ProviderWorkAreaChange,
  ProviderWorkAreaChangeView,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import {
  mockWorkAreaCities,
  WORK_AREA_CITIES_FIXTURE,
} from '../../../test-support/work-area-fixtures';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import { ProviderWorkAreaSettings } from './ProviderWorkAreaSettings';
import { providerWorkAreaKey } from '../../hooks/provider/useProviderWorkAreaChange';

const OWN = '/v1/me/provider/work-area-change';
const CURRENT: ProviderWorkArea = {
  countryCode: 'SA',
  country: 'Saudi Arabia',
  city: 'Riyadh',
  lat: 24.7,
  lng: 46.7,
  radiusKm: 15,
  timezone: 'Asia/Riyadh',
};
const REQUEST: ProviderWorkAreaChange = {
  id: 'change-1',
  providerProfileId: 'provider-1',
  providerDisplayName: 'Test provider',
  status: 'PENDING',
  previous: CURRENT,
  requested: { ...CURRENT, city: 'Jeddah', lat: null, lng: null },
  reason: 'Moving my workplace',
  decisionReason: null,
  createdAt: '2026-12-06T09:00:00.000Z',
  reviewedAt: null,
};
const MARKETS = [
  {
    countryCode: 'SA',
    displayNameKey: 'market.SA',
    radius: { minKm: 1, maxKm: 50, defaultKm: 15 },
    timezone: { kind: 'RESOLVED', id: 'Asia/Riyadh' },
  },
  {
    countryCode: 'SY',
    displayNameKey: 'market.SY',
    radius: { minKm: 1, maxKm: 50, defaultKm: 25 },
    timezone: { kind: 'RESOLVED', id: 'Asia/Damascus' },
  },
  {
    countryCode: 'CA',
    displayNameKey: 'market.CA',
    radius: { minKm: 1, maxKm: 50, defaultKm: 25 },
    timezone: { kind: 'ASK', allowedIds: ['America/Toronto', 'America/Vancouver'] },
  },
];

let mock: MockAdapter;
let client: QueryClient;
let view: ProviderWorkAreaChangeView;

beforeEach(() => {
  view = {
    current: { ...CURRENT },
    currentValidation: 'VERIFIED',
    revision: 3,
    canRequestChange: true,
    pending: null,
    latest: null,
  };
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  mock = new MockAdapter(api);
  mockWorkAreaCities(mock);
  mock.onGet(OWN).reply(() => [200, view]);
  mock.onGet('/v1/me/provider/onboarding/markets').reply(200, {
    markets: MARKETS,
    selectedCountryCode: 'SA',
    locationSuggestionAvailable: false,
  });
});

afterEach(() => {
  mock.restore();
  client.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});

function mount(lang: 'ar' | 'en' = 'en') {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ProviderWorkAreaSettings lang={lang} onBack={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

function deferredReply() {
  let resolve!: (value: [number, ProviderWorkAreaChangeView]) => void;
  const promise = new Promise<[number, ProviderWorkAreaChangeView]>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('provider approved work area settings', () => {
  it('does not describe a contradictory saved حلب and Saudi Arabia pair as approved', async () => {
    view = { ...view, current: { ...CURRENT, city: 'حلب' }, currentValidation: 'REVIEW_REQUIRED' };
    mount('ar');
    expect(
      await screen.findByRole('heading', { name: 'منطقة العمل المحفوظة تحتاج مراجعة' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('saved-work-area-verification')).toHaveTextContent(
      'تعذر التحقق من توافق',
    );
    expect(screen.queryByTestId('approved-work-area')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'منطقة العمل المعتمدة' })).toBeNull();
    expect(screen.queryByText(/حلب.*السعودية/)).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'دولة العمل' })).toHaveValue('SA'),
    );
    expect(mock.history.patch).toHaveLength(0);
    expect(mock.history.post).toHaveLength(0);
  });

  it('does not infer approval when an older API omits current-area validation', async () => {
    view = { ...view, currentValidation: undefined };
    mount();
    expect(
      await screen.findByRole('heading', { name: 'Saved work area', exact: true }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('saved-work-area-verification')).toHaveTextContent(
      'We could not verify your saved work area.',
    );
    expect(screen.queryByTestId('approved-work-area')).toBeNull();
    expect(screen.getByRole('button', { name: 'Refresh status' })).toBeEnabled();
    expect(mock.history.patch).toHaveLength(0);
    expect(mock.history.post).toHaveLength(0);
  });

  it('only offers cities in the chosen country and clears the old city and pin before review', async () => {
    mock.onPost(OWN).reply((config) => {
      expect(JSON.parse(config.data)).toMatchObject({
        countryCode: 'SY',
        cityId: 'sy-aleppo',
        city: 'Aleppo',
        lat: null,
        lng: null,
      });
      return [200, { ...view, pending: REQUEST, latest: REQUEST }];
    });
    mount();
    const city = await screen.findByRole('combobox', { name: 'City of work' });
    await waitFor(() => expect(city).toHaveValue('sa-riyadh'));
    expect(within(city).queryByRole('option', { name: 'Aleppo' })).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Country of work' }), {
      target: { value: 'SY' },
    });
    expect(city).toHaveValue('');
    await waitFor(() =>
      expect(within(city).getByRole('option', { name: 'Aleppo' })).toBeInTheDocument(),
    );
    expect(within(city).queryByRole('option', { name: 'Riyadh' })).toBeNull();
    expect(screen.getByTestId('approved-work-area')).toHaveTextContent('Riyadh');
    expect(mock.history.patch).toHaveLength(0);
    expect(mock.history.post).toHaveLength(0);
    fireEvent.change(city, { target: { value: 'sy-aleppo' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Reason for changing the work area' }), {
      target: { value: 'Moving to Aleppo for work' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Request administrator approval' }));
    await screen.findByRole('heading', { name: 'Awaiting administrator approval' });
    expect(mock.history.post).toHaveLength(1);
    expect(screen.getByTestId('approved-work-area')).toHaveTextContent('Riyadh');
  });

  it('does not infer a different country from an invalid legacy city name', async () => {
    view = { ...view, current: { ...CURRENT, city: 'Aleppo' } };
    mount();
    const city = await screen.findByRole('combobox', { name: 'City of work' });
    await screen.findByText('Choose a city in this country to confirm your work area.');
    expect(city).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Country of work' })).toHaveValue('SA');
    expect(within(city).queryByRole('option', { name: 'Aleppo' })).toBeNull();
    expect(mock.history.patch).toHaveLength(0);
    expect(mock.history.post).toHaveLength(0);
  });

  it('refuses a city catalog response for a different country', async () => {
    client.setDefaultOptions({ queries: { retryDelay: 0 } });
    mock.onGet('/v1/me/provider/work-area-cities').reply(200, {
      countryCode: 'SY',
      catalogAvailable: true,
      cities: WORK_AREA_CITIES_FIXTURE.SY,
    });
    mount();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Cities for this country are unavailable',
    );
    expect(screen.getByRole('combobox', { name: 'City of work' })).toBeDisabled();
    expect(screen.queryByRole('option', { name: 'Aleppo' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Request administrator approval' })).toBeDisabled();
    expect(mock.history.post).toHaveLength(0);
  });

  it('keeps a missing review endpoint visible without refetching on focus, reconnect, remount or invalidation', async () => {
    mock.onGet(OWN).reply(404, {
      error: { code: 'NOT_FOUND', message: 'Cannot GET /v1/me/provider/work-area-change' },
    });
    const first = mount();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Work area review is temporarily unavailable',
    );
    expect(screen.queryByRole('button', { name: 'Request administrator approval' })).toBeNull();
    expect(mock.history.get.filter((request) => request.url === OWN)).toHaveLength(1);
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
      await client.invalidateQueries({ queryKey: providerWorkAreaKey });
    });
    first.unmount();
    mount();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Work area review is temporarily unavailable',
    );
    expect(mock.history.get.filter((request) => request.url === OWN)).toHaveLength(1);

    // Restarting/updating the API is followed by an explicit retry. The error
    // is not cached as success and no legacy write endpoint is attempted.
    mock.onGet(OWN).reply(200, view);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    await screen.findByTestId('approved-work-area');
    expect(mock.history.get.filter((request) => request.url === OWN)).toHaveLength(2);
    expect(mock.history.patch).toHaveLength(0);
    expect(mock.history.post).toHaveLength(0);
  });

  it.each(['en', 'ar'] as const)(
    'names the enabled countries from ISO codes in %s',
    async (lang) => {
      mount(lang);
      expect(
        await screen.findByRole('option', { name: lang === 'ar' ? 'سوريا' : 'Syria' }),
      ).toHaveValue('SY');
      expect(screen.getByRole('option', { name: lang === 'ar' ? 'كندا' : 'Canada' })).toHaveValue(
        'CA',
      );
      expect(
        screen.getByRole('combobox', { name: lang === 'ar' ? 'دولة العمل' : 'Country of work' }),
      ).not.toHaveTextContent('market.');
    },
  );

  it.each(['create', 'cancel'] as const)(
    'does not let an older status read overwrite a successful %s response',
    async (action) => {
      if (action === 'cancel') view = { ...view, pending: REQUEST, latest: REQUEST };
      mount();
      await screen.findByTestId('approved-work-area');
      if (action === 'create') {
        await screen.findByRole('option', { name: 'Saudi Arabia' });
        await screen.findByRole('option', { name: 'Jeddah' });
        fireEvent.change(screen.getByRole('combobox', { name: 'City of work' }), {
          target: { value: 'sa-jeddah' },
        });
        fireEvent.change(
          screen.getByRole('textbox', { name: 'Reason for changing the work area' }),
          { target: { value: 'Moving my workplace' } },
        );
      }
      const oldView = view;
      const read = deferredReply();
      const write = deferredReply();
      mock.onGet(OWN).reply(() => read.promise);
      mock.onPost(action === 'create' ? OWN : `${OWN}/change-1/cancel`).reply(() => write.promise);
      fireEvent.click(
        screen.getByRole('button', {
          name: action === 'create' ? 'Request administrator approval' : 'Cancel this request',
        }),
      );
      await waitFor(() => expect(mock.history.post).toHaveLength(1));
      fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
      await waitFor(() =>
        expect(mock.history.get.filter((request) => request.url === OWN)).toHaveLength(2),
      );
      const response: ProviderWorkAreaChangeView =
        action === 'create'
          ? { ...view, pending: REQUEST, latest: REQUEST }
          : { ...view, pending: null, latest: { ...REQUEST, status: 'CANCELLED' } };
      await act(async () => {
        write.resolve([200, response]);
      });
      await screen.findByRole('heading', {
        name: action === 'create' ? 'Awaiting administrator approval' : 'Cancelled',
      });
      await act(async () => {
        read.resolve([200, oldView]);
      });
      expect(client.getQueryData(providerWorkAreaKey)).toEqual(response);
      expect(
        screen.getByRole('heading', {
          name: action === 'create' ? 'Awaiting administrator approval' : 'Cancelled',
        }),
      ).toBeInTheDocument();
      expect(screen.getByTestId('approved-work-area')).toHaveTextContent('Riyadh');
    },
  );

  it('submits a separate review request and keeps the approved city active', async () => {
    mock.onPost(OWN).reply((config) => {
      expect(JSON.parse(config.data)).toEqual({
        expectedRevision: 3,
        countryCode: 'SA',
        city: 'Jeddah',
        cityId: 'sa-jeddah',
        lat: null,
        lng: null,
        radiusKm: 15,
        timezone: 'Asia/Riyadh',
        reason: 'Moving my workplace',
      });
      view = { ...view, pending: REQUEST, latest: REQUEST };
      return [200, view];
    });
    mount();
    await screen.findByRole('option', { name: 'Saudi Arabia' });
    expect(screen.getByTestId('approved-work-area')).toHaveTextContent('Riyadh');
    expect(screen.getByRole('button', { name: 'Request administrator approval' })).toBeDisabled();
    await screen.findByRole('option', { name: 'Jeddah' });
    fireEvent.change(screen.getByRole('combobox', { name: 'City of work' }), {
      target: { value: 'sa-jeddah' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Reason for changing the work area' }), {
      target: { value: 'Moving my workplace' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Request administrator approval' }));
    await screen.findByRole('heading', { name: 'Awaiting administrator approval' });
    expect(screen.getByTestId('approved-work-area')).toHaveTextContent('Riyadh');
    expect(screen.getByText('Requested work area:', { exact: false })).toHaveTextContent('Jeddah');
    expect(screen.queryByRole('form')).toBeNull();
    expect(mock.history.patch).toHaveLength(0);
    expect(mock.history.post).toHaveLength(1);
  });

  it('reloads an approved administrator decision and invalidates matching/profile data', async () => {
    view = { ...view, pending: REQUEST, latest: REQUEST };
    mount();
    await screen.findByRole('heading', { name: 'Awaiting administrator approval' });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    view = {
      ...view,
      revision: 4,
      current: REQUEST.requested,
      pending: null,
      latest: { ...REQUEST, status: 'APPROVED', decisionReason: 'Workplace reviewed' },
    };
    fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    await waitFor(() =>
      expect(screen.getByTestId('approved-work-area')).toHaveTextContent('Jeddah'),
    );
    expect(screen.getByText(/Workplace reviewed/)).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: providerQueryKeys.profile.root });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: providerQueryKeys.availableRequests.root });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: providerQueryKeys.wallet.root });
  });

  it('refreshes an older cached profile when a decision happened while the workspace was closed', async () => {
    client.setQueryData(providerQueryKeys.profile.get(), {
      profile: { serviceAreaRevision: 2, serviceAreaCity: 'Damascus' },
    });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    mount();
    await screen.findByTestId('approved-work-area');
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: providerQueryKeys.profile.root }),
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: providerQueryKeys.availableRequests.root });
  });

  it('observes an administrator decision through pending polling without another sign-in', async () => {
    vi.useFakeTimers();
    view = { ...view, pending: REQUEST, latest: REQUEST };
    mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(
      screen.getByRole('heading', { name: 'Awaiting administrator approval' }),
    ).toBeInTheDocument();
    view = {
      ...view,
      current: REQUEST.requested,
      revision: 4,
      pending: null,
      latest: { ...REQUEST, status: 'APPROVED' },
    };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_100);
    });
    expect(screen.getByTestId('approved-work-area')).toHaveTextContent('Jeddah');
    expect(screen.getByRole('heading', { name: 'Approved' })).toBeInTheDocument();
    const reads = mock.history.get.filter((request) => request.url === OWN).length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_100);
    });
    expect(mock.history.get.filter((request) => request.url === OWN)).toHaveLength(reads);
  });

  it('resumes pending decision checks after a temporary server outage', async () => {
    vi.useFakeTimers();
    view = { ...view, pending: REQUEST, latest: REQUEST };
    mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(
      screen.getByRole('heading', { name: 'Awaiting administrator approval' }),
    ).toBeInTheDocument();
    const approved: ProviderWorkAreaChangeView = {
      ...view,
      current: REQUEST.requested,
      revision: 4,
      pending: null,
      latest: { ...REQUEST, status: 'APPROVED' },
    };
    let checks = 0;
    mock.onGet(OWN).reply(() => {
      checks += 1;
      return checks <= 2 ? [503, {}] : [200, approved];
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16_100);
    });
    expect(screen.getByRole('alert')).toHaveTextContent('could not load');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_100);
    });
    expect(screen.getByTestId('approved-work-area')).toHaveTextContent('Jeddah');
    expect(screen.getByRole('heading', { name: 'Approved' })).toBeInTheDocument();
    expect(checks).toBe(3);
  });

  it('keeps an old approved radius visible while requesting a radius within the current policy', async () => {
    view.current = { ...CURRENT, radiusKm: 70 };
    mock.onPost(OWN).reply((config) => {
      expect(JSON.parse(config.data)).toMatchObject({ city: 'Jeddah', radiusKm: 50 });
      return [
        200,
        { ...view, pending: { ...REQUEST, requested: { ...REQUEST.requested, radiusKm: 50 } } },
      ];
    });
    mount();
    await screen.findByRole('option', { name: 'Saudi Arabia' });
    await screen.findByRole('option', { name: 'Jeddah' });
    fireEvent.change(screen.getByRole('combobox', { name: 'City of work' }), {
      target: { value: 'sa-jeddah' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Reason for changing the work area' }), {
      target: { value: 'Moving my workplace' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Request administrator approval' }));
    await screen.findByRole('heading', { name: 'Awaiting administrator approval' });
    expect(screen.getByRole('region', { name: 'Approved work area' })).toHaveTextContent('70 km');
    expect(
      screen.getByRole('region', { name: 'Awaiting administrator approval' }),
    ).toHaveTextContent('50 km');
    expect(mock.history.post).toHaveLength(1);
  });

  it('restores a rejected request after a new visit without replacing the approved city', async () => {
    view.latest = {
      ...REQUEST,
      status: 'REJECTED',
      decisionReason: 'Please confirm your service area',
    };
    const first = mount('ar');
    await screen.findByRole('heading', { name: 'مرفوض' });
    expect(screen.getByText(/Please confirm your service area/)).toBeInTheDocument();
    expect(screen.getByTestId('approved-work-area')).toHaveTextContent('Riyadh');
    first.unmount();
    client.clear();
    mount('ar');
    await screen.findByRole('heading', { name: 'مرفوض' });
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'مدينة العمل' })).toHaveValue('sa-riyadh'),
    );
  });

  it('requires an explicit allowed timezone for a multi-zone country and clears the old point', async () => {
    mock.onPost(OWN).reply((config) => {
      const body = JSON.parse(config.data);
      expect(body).toMatchObject({
        countryCode: 'CA',
        city: 'Toronto',
        timezone: 'America/Toronto',
        lat: null,
        lng: null,
        radiusKm: 25,
      });
      return [409, {}];
    });
    mount();
    await screen.findByRole('option', { name: 'Canada' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Country of work' }), {
      target: { value: 'CA' },
    });
    expect(screen.getByRole('combobox', { name: 'City of work' })).toHaveValue('');
    await screen.findByRole('option', { name: 'Toronto' });
    fireEvent.change(screen.getByRole('combobox', { name: 'City of work' }), {
      target: { value: 'ca-toronto' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Reason for changing the work area' }), {
      target: { value: 'Moving my workplace' },
    });
    expect(screen.getByRole('button', { name: 'Request administrator approval' })).toBeDisabled();
    fireEvent.change(screen.getByRole('combobox', { name: 'Working hours timezone' }), {
      target: { value: 'America/Toronto' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Request administrator approval' }));
    await screen.findByRole('alert');
    expect(screen.getByRole('alert')).toHaveTextContent('changed');
    expect(screen.getByTestId('approved-work-area')).toHaveTextContent('Riyadh');
  });

  it('cancels the pending request without changing the approved city', async () => {
    view = { ...view, pending: REQUEST, latest: REQUEST };
    mock.onPost(`${OWN}/change-1/cancel`).reply(() => {
      view = { ...view, pending: null, latest: { ...REQUEST, status: 'CANCELLED' } };
      return [200, view];
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel this request' }));
    await screen.findByRole('heading', { name: 'Cancelled' });
    expect(screen.getByTestId('approved-work-area')).toHaveTextContent('Riyadh');
  });

  it('disables submission after a failed status refresh instead of trusting stale eligibility', async () => {
    mount();
    await screen.findByRole('combobox', { name: 'City of work' });
    mock.onGet(OWN).reply(403, {});
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('permission');
    expect(screen.queryByRole('form')).toBeNull();
    expect(mock.history.post).toHaveLength(0);
  });
});
