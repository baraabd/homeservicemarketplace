import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { fireEvent, render, screen } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import type { CertifiedProvider, PublicDirectoryListing } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import CertifiedDirectoryAndDirectBooking from './CertifiedDirectoryAndDirectBooking';
import { ProviderDirectoryCard } from './ProviderDirectoryCard';

const auth = vi.hoisted(() => ({ user: { id: 'customer' } as { id: string } | null }));
const openWizard = vi.hoisted(() => vi.fn());
vi.mock('../../Root', () => ({ useRootContext: () => ({ openWizard }) }));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => auth }));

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
  auth.user = { id: 'customer' };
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
            <Route
              path="/explore/directory/:handle?"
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
  it('lets guests see public work and prepare a targeted request without an account or a write', async () => {
    auth.user = null;
    const listing: PublicDirectoryListing = {
      handle: entry.handle,
      profile: entry.profile,
      specialties: entry.specialties,
      directBookingEnabled: true,
      availability: 'queue',
    };
    mock.onGet('/v1/directory').reply(200, { items: [listing], nextCursor: null });
    mock.onGet('/v1/directory/' + entry.handle).reply(200, {
      ...listing,
      profile: {
        ...entry.profile,
        portfolio: [
          { title: 'مطبخ', description: null, url: '/v1/media/files/portfolio/demo.png' },
        ],
      },
      reviews: [{ rating: 5, comment: 'عمل متقن', createdAt: '2026-03-01T10:00:00Z' }],
    });
    show('/explore/directory');
    expect(screen.getByRole('link', { name: 'الرئيسية' })).toHaveAttribute('href', '/explore');
    fireEvent.click(await screen.findByRole('link', { name: 'عرض الملف' }));
    expect(await screen.findByText('عمل متقن')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'مطبخ' })).toHaveAttribute('crossorigin', 'anonymous');
    expect(screen.queryByText(entry.planName)).not.toBeInTheDocument();
    expect(screen.getByText(/سنطلب تسجيل الدخول قبل إرساله/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'a' } });
    fireEvent.click(screen.getByRole('button', { name: 'إعداد طلب عرض خاص' }));
    expect(openWizard).toHaveBeenCalledWith('تكييف', 'a', {
      handle: entry.handle,
      name: 'أحمد',
      queued: true,
    });
    expect(mock.history.get).toHaveLength(2);
    expect(mock.history.get.every((req) => req.withCredentials === false)).toBe(true);
    expect(mock.history.post).toHaveLength(0);
  });

  it('uses the RTL profile and preserves the selected specialty, handle and busy state', async () => {
    mock.onGet('/v1/me/directory').reply(200, { items: [entry], nextCursor: null });
    mock.onGet('/v1/me/directory/' + entry.handle).reply(200, entry);
    show();
    expect(screen.getByRole('main')).toHaveAttribute('dir', 'rtl');
    fireEvent.click(await screen.findByRole('link', { name: 'عرض الملف وطلب سعر خاص' }));
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'a' } });
    fireEvent.click(screen.getByRole('button', { name: 'طلب عرض للدور التالي' }));
    expect(openWizard).toHaveBeenCalledWith('تكييف', 'a', {
      handle: entry.handle,
      name: 'أحمد',
      queued: true,
    });
  });
  it('keeps the action visible but unavailable when the queue is full', async () => {
    mock.onGet('/v1/me/directory/' + entry.handle).reply(200, { ...entry, availability: 'full' });
    show('/home/directory/' + entry.handle);
    expect(await screen.findByRole('button', { name: 'طلب عرض سعر خاص' })).toBeDisabled();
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
      '/explore/directory/' + entry.handle,
    );
    expect(screen.getByTitle('رمز ملفي في الدليل')).toBeInTheDocument();
  });
});
