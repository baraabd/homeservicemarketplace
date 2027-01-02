import Tools from '../landing/Tools';
import type { PublicAnnualPlan } from '@homeservicemarketplace/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../lib/api';
import { clearIntendedApp, getIntendedApp } from '../../../lib/intended-app';
import { launchCatalog } from '../../../test-support/launch-catalog';
import { LanguageProvider } from '../../i18n/LanguageContext';
import GuestHome from './GuestHome';
import GuestProvider from './GuestProvider';

const openWizard = vi.hoisted(() => vi.fn());
vi.mock('../../Root', () => ({
  useRootContext: () => ({ openWizard, guestNotice: 'Resume saved request' }),
}));

let mock: MockAdapter;
beforeEach(() => {
  mock = new MockAdapter(api);
  mock.onGet('/v1/services').reply(200, { items: launchCatalog });
});
afterEach(() => {
  cleanup();
  mock.restore();
  clearIntendedApp();
  localStorage.removeItem('hsm.lang');
  openWizard.mockClear();
});

function Destination() {
  const { pathname, state } = useLocation();
  return <p>{[pathname, state?.app, state?.returnTo].join(' ')}</p>;
}

function visit(path = '/explore', lang = 'en') {
  localStorage.setItem('hsm.lang', lang);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <LanguageProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/explore" element={<GuestHome />} />
            <Route path="/explore/pro" element={<GuestProvider />} />
            <Route path="*" element={<Destination />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </LanguageProvider>,
  );
}

describe('visitor service discovery', () => {
  it('shows all specialties and warns about verification before starting a request', async () => {
    visit('/explore', 'ar');
    await screen.findByText('التمديدات الصحية');
    expect(screen.getByText(/تأكيد حسابك قبل إرسال الطلب/)).toBeVisible();
    expect(screen.getByText('Resume saved request')).toBeVisible();
    const grid = within(screen.getByTestId('service-categories-grid'));
    expect(grid.getAllByRole('button')).toHaveLength(10);
    expect(screen.getByRole('link', { name: /دليل المهنيين/ })).toHaveAttribute(
      'href',
      '/explore/directory',
    );
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'السّبّاك' } });
    expect(grid.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(grid.getByRole('button', { name: 'التمديدات الصحية' }));
    expect(openWizard).toHaveBeenCalledWith(
      'التمديدات الصحية',
      'category-plumbing',
      undefined,
      'السّبّاك',
    );
    expect(mock.history.get.map((call) => call.url)).toEqual(['/v1/services']);
    expect(mock.history.post).toHaveLength(0);
  });

  it('offers the full grid when unmatched and supports free text without auto-selecting a service', async () => {
    visit();
    await screen.findByText('Electrical');
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '  mysterious noise  ' } });
    expect(screen.getByText(/No matches/)).toBeVisible();
    expect(screen.getByText('Electrical')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Continue with description' }));
    expect(openWizard).toHaveBeenCalledWith('mysterious noise');
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(input).toHaveValue('');
    expect(screen.queryByText(/No matches/)).toBeNull();
  });

  it('routes account-only tabs to login without fetching private data', async () => {
    visit();
    await screen.findByText('Electrical');
    fireEvent.click(screen.getByRole('button', { name: /Bookings/ }));
    expect(screen.getByText('/login seeker /home/bookings')).toBeVisible();
    expect(getIntendedApp()).toBe('seeker');
    expect(mock.history.get.map((call) => call.url)).toEqual(['/v1/services']);
  });
});

const publicCatalog = '/v1/services/annual-plans';
const offer = '/v1/programs/offer';
const plan: PublicAnnualPlan = {
  code: 'pro',
  nameEn: 'Silver',
  nameAr: 'الفضية',
  annualPriceSyp: 1_000_000,
  maxSpecialties: 3,
  maxRadiusKm: 10,
  mapDelayMinutes: 0,
  maxConcurrentActiveJobs: 3,
  maxScheduledJobs: 1,
  allowScheduledQueueWhenBusy: true,
  directBookingEnabled: false,
};

describe('professional visitor', () => {
  it('lists every Arabic annual price in whole Syrian pounds with no alternate currency', async () => {
    mock
      .onGet(publicCatalog)
      .reply(200, [
        { ...plan, code: 'basic', nameAr: 'المجانية', annualPriceSyp: 0 },
        plan,
        { ...plan, code: 'pro_plus', nameAr: 'الذهبية', annualPriceSyp: 1_500_000 },
        { ...plan, code: 'business', nameAr: 'الورش والشركات', annualPriceSyp: 1_800_000 },
      ]);
    visit('/explore/pro', 'ar');
    await screen.findByText('الفضية');
    for (const [name, price] of [
      ['المجانية', '0'],
      ['الفضية', '1,000,000'],
      ['الذهبية', '1,500,000'],
      ['الورش والشركات', '1,800,000'],
    ]) {
      const card = within(screen.getByText(name).closest('article')!);
      expect(card.getByText(price + ' ليرة سورية')).toBeVisible();
      expect(card.getByText('سنويًا')).toBeVisible();
    }
    expect(document.body).not.toHaveTextContent(/دولار|USD|\$/);
  });

  it('fails safely on a cached plan without a price in Syrian pounds', async () => {
    mock
      .onGet(publicCatalog)
      .reply(200, [{ ...plan, annualPriceSyp: undefined, annualPriceUsd: 80 }]);
    visit('/explore/pro');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load plans.');
    expect(screen.queryByText('Silver')).toBeNull();
  });

  it('compares public plans and estimates quantities on-device without any private APIs', async () => {
    mock.onGet(publicCatalog).reply(200, [plan]);
    visit('/explore/pro');
    fireEvent.click(await screen.findByText('Silver'));
    expect(screen.getByText('1,000,000 SYP')).toBeVisible();
    expect(screen.getByText('10 km')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Useful tools' })).toHaveAttribute('href', '/tools');
    const tools = render(
      <LanguageProvider>
        <Tools />
      </LanguageProvider>,
    );
    for (const [label, value] of [
      ['Area (m²)', '٢٠'],
      ['Tile length (cm)', '60'],
      ['Tile width (cm)', '60'],
      ['Tiles per box', '4'],
      ['Box price (SYP, optional)', '180000'],
    ]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    expect(screen.getByText('16 (64 tiles)')).toBeVisible();
    expect(screen.getByText('2,880,000 SYP')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.queryByText('2,880,000 SYP')).toBeNull();
    tools.unmount();
    expect(mock.history.get.map((call) => call.url).sort()).toEqual([offer, publicCatalog]);
    expect(mock.history.get.every((call) => call.withCredentials === false)).toBe(true);
    expect(mock.history.post).toHaveLength(0);
    fireEvent.click(screen.getByRole('link', { name: 'Create a professional account' }));
    expect(screen.getByText('/signup provider /provider')).toBeVisible();
    expect(getIntendedApp()).toBe('provider');
  });

  it('displays the current offer and preserves only the validated code through signup', async () => {
    mock.onGet(publicCatalog).reply(200, []);
    mock.onGet(offer).reply(200, {
      settings: { foundersEnabled: true, founderLimit: 100, founderMonths: 3, planCode: 'pro' },
      founderCount: 7,
    });
    visit('/explore/pro?ref=a123456789bd&returnTo=https://example.com', 'ar');
    expect(await screen.findByText('متبقي 93 من 100')).toBeVisible();
    expect(screen.getByText('مهني مؤسس')).toBeVisible();
    fireEvent.click(screen.getByRole('link', { name: 'ابدأ ملفك المهني' }));
    expect(
      screen.getByText('/signup provider /provider/invitation?ref=A123456789BD'),
    ).toBeVisible();
    expect(mock.history.post).toHaveLength(0);
  });

  it('keeps the invitation through sign-in and hides a full founder offer', async () => {
    mock.onGet(publicCatalog).reply(200, [plan]);
    mock.onGet(offer).reply(200, {
      settings: { foundersEnabled: true, founderLimit: 100, founderMonths: 3, planCode: 'pro' },
      founderCount: 100,
    });
    visit('/explore/pro?ref=ABCD12345678');
    await screen.findByText('Silver');
    expect(screen.queryByText('Founding professional')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Log In' }));
    expect(screen.getByText('/login provider /provider/invitation?ref=ABCD12345678')).toBeVisible();
  });

  it('keeps tools and login available and retries when the public plan list fails', async () => {
    mock.onGet(publicCatalog).replyOnce(503).onGet(publicCatalog).reply(200, [plan]);
    visit('/explore/pro', 'ar');
    await screen.findByRole('alert');
    expect(screen.getByText('أدوات مفيدة')).toBeVisible();
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button'));
    await screen.findByText('الفضية');
    fireEvent.click(screen.getByRole('link', { name: 'دخول' }));
    expect(screen.getByText('/login provider /provider')).toBeVisible();
  });
});
