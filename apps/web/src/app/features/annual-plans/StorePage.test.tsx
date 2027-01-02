import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import StorePage from './StorePage';

const store = vi.hoisted(() => ({ restore: vi.fn(), purchase: vi.fn(), connect: vi.fn() }));
vi.mock('../../../lib/auth-provider', () => ({
  useAuth: () => ({ user: { id: 'protest', roles: ['provider'] } }),
}));
vi.mock('../../../runtime/store-billing', () => ({
  storePlatform: 'mobile-android',
  catalogPlatform: 'mobile-android',
  connectStore: store.connect,
}));
const endpoint = '/v1/me/annual-plans/store';
const basic = {
  current: { code: 'basic', nameAr: 'الأساسية', nameEn: 'Basic' },
  membership: null,
  blocked: false,
  countryCode: 'SY',
  store: null,
};
const product = {
  productId: 'pro:year',
  annualPriceSyp: 1_000_000,
  code: 'pro',
  nameAr: 'احترافية',
  nameEn: 'Pro',
  maxConcurrentActiveJobs: 3,
  maxSpecialties: 5,
  maxRadiusKm: 20,
};
const market = { ...basic, countryCode: 'SA', store: { products: [product], appUserId: 'fixed' } };
let mock: MockAdapter;
function mount() {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <StorePage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  mock = new MockAdapter(api);
  store.connect.mockResolvedValue({
    offers: [{ ...product, price: '1,000,000 SYP', purchase: store.purchase }],
    restore: store.restore,
  });
});
afterEach(() => {
  mock.restore();
  cleanup();
  localStorage.clear();
});

it('keeps Syria usable in Arabic without initiating any SDK session or redirecting to external payments', async () => {
  localStorage.setItem('hsm.lang', 'ar');
  mock.onPost(endpoint).reply(200, basic);
  mount();
  expect(await screen.findByText('الأساسية')).toBeVisible();
  expect(screen.getByRole('main')).toHaveAttribute('dir', 'rtl');
  expect(screen.getByText(/غير متاح حاليًا/)).toBeVisible();
  expect(screen.queryByText(/Apple Pay|شام كاش|تحويل|شراء عبر/)).toBeNull();
  expect(store.connect).not.toHaveBeenCalled();
  expect(mock.history.post).toHaveLength(1);
});
it('reserves, buys once and shows the server-confirmed plan with renewal management', async () => {
  localStorage.setItem('hsm.lang', 'en');
  mock.onPost(endpoint).reply(200, market);
  mock.onPost(endpoint + '/verify').reply(() => {
    mock.onPost(endpoint).reply(200, {
      ...market,
      current: product,
      store: null,
      membership: {
        platform: 'mobile-android',
        expiresAt: '2028-01-01T00:00:00Z',
        autoRenew: true,
      },
    });
    return [200, { verified: true }];
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /1,000,000 SYP/ }));
  expect(await screen.findByRole('link', { name: /Manage renewal/ })).toHaveAttribute(
    'href',
    'https://play.google.com/store/account/subscriptions',
  );
  expect(store.purchase).toHaveBeenCalledOnce();
  expect(JSON.parse(mock.history.post[1].data as string)).toEqual({
    platform: 'mobile-android',
    reserve: product.productId,
  });
  expect(mock.history.post[2].url).toBe(endpoint + '/verify');
  expect(screen.getByText('Pro')).toBeVisible();
});
it('stops before purchase when the reservation returns a changed price for the same product', async () => {
  localStorage.setItem('hsm.lang', 'en');
  const changed = {
    ...market,
    store: { ...market.store, products: [{ ...product, annualPriceSyp: 1_500_000 }] },
  };
  mock.onPost(endpoint).replyOnce(200, market).onPost(endpoint).reply(200, changed);
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /1,000,000 SYP/ }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/unconfirmed/));
  expect(store.purchase).not.toHaveBeenCalled();
  expect(mock.history.post.some((call) => call.url === endpoint + '/verify')).toBe(false);
});
it('does not present a failed restoration as a verified grant', async () => {
  localStorage.setItem('hsm.lang', 'en');
  mock.onPost(endpoint).reply(200, market);
  mock.onPost(endpoint + '/verify').reply(503);
  mount();
  fireEvent.click(await screen.findByText('Restore purchases'));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/unconfirmed/));
  expect(screen.getByText('Basic')).toBeVisible();
  expect(store.purchase).not.toHaveBeenCalled();
});
