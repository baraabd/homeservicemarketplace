import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { fireEvent, render, screen } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import type { CertifiedProvider } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import CertifiedDirectoryAndDirectBooking from './CertifiedDirectoryAndDirectBooking';
import { ProviderDirectoryCard } from './ProviderDirectoryCard';

const openWizard = vi.hoisted(() => vi.fn());
vi.mock('../../Root', () => ({ useRootContext: () => ({ openWizard }) }));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => ({ user: { id: 'customer' } }) }));

const entry: CertifiedProvider = {
  handle: 'de092fa9-1408-4701-9ae3-411bd2baf974',
  tier: 'certified_craftsman_plus',
  availability: 'queue',
  directBookingEnabled: true,
  planName: 'الذهبية',
  specialties: [
    { id: 'p', label: 'سباكة' },
    { id: 'a', label: 'تكييف' },
  ],
  profile: {
    displayName: 'أحمد',
    initials: 'أ',
    avatarUrl: null,
    area: { city: 'حلب', country: 'سوريا' },
    standing: { verified: true, completedJobs: 19, reviewCount: 3, ratingAvg: 4.7 },
    about: { bio: 'صيانة منزلية', headline: 'حرفي' },
    portfolio: [],
    services: ['سباكة', 'تكييف'],
  },
};
let mock: MockAdapter;
beforeEach(() => {
  mock = new MockAdapter(api);
  openWizard.mockClear();
  localStorage.setItem('hsm.lang', 'ar');
});
afterEach(() => {
  mock.restore();
  localStorage.removeItem('hsm.lang');
});

function show(path = '/home/directory') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route
              path="/home/directory/:handle?"
              element={<CertifiedDirectoryAndDirectBooking />}
            />
            <Route path="/provider/annual-plans" element={<ProviderDirectoryCard />} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </QueryClientProvider>,
  );
}

describe('Certified directory and private booking', () => {
  it('uses the RTL profile and preserves the selected specialty, handle and busy state', async () => {
    mock.onGet('/v1/me/directory').reply(200, { items: [entry], nextCursor: null });
    mock.onGet('/v1/me/directory/' + entry.handle).reply(200, entry);
    show();
    expect(screen.getByRole('main')).toHaveAttribute('dir', 'rtl');
    fireEvent.click(await screen.findByRole('link', { name: 'عرض الملف والحجز المباشر' }));
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'a' } });
    fireEvent.click(screen.getByRole('button', { name: 'طلب الدور التالي' }));
    expect(openWizard).toHaveBeenCalledWith('تكييف', 'a', {
      handle: entry.handle,
      name: 'أحمد',
      queued: true,
    });
  });
  it('keeps the action visible but unavailable when the queue is full', async () => {
    mock.onGet('/v1/me/directory/' + entry.handle).reply(200, { ...entry, availability: 'full' });
    show('/home/directory/' + entry.handle);
    expect(await screen.findByRole('button', { name: 'طلب حجز مباشر' })).toBeDisabled();
    expect(screen.getByText('مشغول وقائمة الانتظار ممتلئة')).toBeInTheDocument();
  });
  it('does not expose a booking action on listing-only profiles', async () => {
    mock
      .onGet('/v1/me/directory/' + entry.handle)
      .reply(200, { ...entry, directBookingEnabled: false });
    show('/home/directory/' + entry.handle);
    await screen.findByText('أحمد');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(openWizard).not.toHaveBeenCalled();
  });
  it('renders the provider QR locally and links the opaque handle', async () => {
    mock.onGet('/v1/me/directory/card').reply(200, { handle: entry.handle });
    show('/provider/annual-plans');
    expect(await screen.findByRole('link')).toHaveAttribute(
      'href',
      '/home/directory/' + entry.handle,
    );
    expect(screen.getByTitle('رمز ملفي في الدليل')).toBeInTheDocument();
  });
});
