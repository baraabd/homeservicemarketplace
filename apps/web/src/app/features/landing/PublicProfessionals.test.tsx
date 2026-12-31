import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { fireEvent, render, screen } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import type { PublicDirectoryListing } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { PublicProfessionals } from './PublicProfessionals';

const auth = vi.hoisted(() => ({ user: null as { id: string } | null }));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => auth }));

const listing: PublicDirectoryListing = {
  handle: 'de092fa9-1408-4701-9ae3-411bd2baf974',
  availability: 'queue',
  directBookingEnabled: true,
  specialties: [{ id: 's1', label: 'نجارة' }],
  profile: {
    displayName: 'حسن',
    initials: 'ح',
    avatarUrl: null,
    area: { city: 'حلب', country: 'سوريا' },
    standing: { verified: true, completedJobs: 0, reviewCount: 0, ratingAvg: 0 },
    about: { bio: null, headline: null },
    portfolio: [],
    services: ['نجارة'],
  },
};

let mock: MockAdapter;
beforeEach(() => {
  auth.user = null;
  mock = new MockAdapter(api);
});
afterEach(() => mock.restore());

function show(lang: 'ar' | 'en' = 'ar', city = ' حلب ') {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <PublicProfessionals lang={lang} city={city} signedIn={Boolean(auth.user)} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Professional directory on the landing page', () => {
  it('shows only the first four real public listings, passes city and links with public handles', async () => {
    const items = Array.from({ length: 5 }, (_, i) => ({ ...listing, handle: listing.handle + i }));
    mock.onGet('/v1/directory').reply(200, { items, nextCursor: null });
    show();
    expect(screen.getByRole('status', { name: 'جارٍ تحميل المهنيين' })).toBeInTheDocument();
    const profiles = await screen.findAllByRole('link', { name: /حسن/ });
    expect(profiles).toHaveLength(4);
    expect(profiles[0]).toHaveTextContent('بلا تقييمات');
    const filter = '?' + new URLSearchParams({ city: 'حلب' });
    expect(profiles[0]).toHaveAttribute('href', '/explore/directory/' + items[0].handle + filter);
    expect(screen.getByRole('link', { name: 'عرض الكل' })).toHaveAttribute(
      'href',
      '/explore/directory' + filter,
    );
    expect(mock.history.get).toHaveLength(1);
    expect(mock.history.get[0]).toMatchObject({
      withCredentials: false,
      params: { group: 'craftsmen', city: 'حلب', locale: 'ar' },
    });
  });

  it('shows membership separately from identity verification', async () => {
    const profile = {
      ...listing.profile,
      standing: { ...listing.profile.standing, founder: true },
    };
    mock.onGet('/v1/directory').reply(200, { items: [{ ...listing, profile }], nextCursor: null });
    show();
    expect(await screen.findByText('مهني مؤسس')).toBeVisible();
    expect(screen.getByLabelText('موثّق')).toBeInTheDocument();
  });

  it('uses the customer listing without exposing subscription metadata', async () => {
    auth.user = { id: 'customer' };
    mock
      .onGet('/v1/me/directory')
      .reply(200, { items: [{ ...listing, planName: 'Private Plan' }], nextCursor: null });
    show('en', '');
    expect(await screen.findByRole('link', { name: /حسن/ })).toHaveAttribute(
      'href',
      '/home/directory/' + listing.handle,
    );
    expect(screen.queryByText('Private Plan')).not.toBeInTheDocument();
    expect(mock.history.get[0]).toMatchObject({
      withCredentials: true,
      params: { locale: 'en', city: undefined },
    });
  });

  it.each([null, {}, { items: [null] }])(
    'offers a retry for an invalid 200 response (%j)',
    async (data) => {
      mock.onGet('/v1/directory').reply(200, data);
      show('en');
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Could not load professional profiles.',
      );
      expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
    },
  );

  it('recovers from a directory failure and allows clearing an empty city filter', async () => {
    mock
      .onGet('/v1/directory')
      .replyOnce(503)
      .onGet('/v1/directory')
      .reply(200, { items: [], nextCursor: null });
    show('en', 'Aleppo');
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'Browse all cities' })).toHaveAttribute(
      'href',
      '/explore/directory',
    );
    expect(screen.getByRole('status')).toHaveTextContent('No certified profiles in Aleppo yet.');
    expect(mock.history.get).toHaveLength(2);
  });
});
