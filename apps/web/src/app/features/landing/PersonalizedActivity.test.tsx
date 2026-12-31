import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { PROVIDER_ONBOARDING_V2_OVERRIDE_KEY } from '../../../lib/feature-flags';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import type { GuestApp } from '../explore/auth-link';
import PersonalizedActivity from './PersonalizedActivity';

const session = vi.hoisted(() => ({
  lang: 'ar',
  isAuthenticated: true,
  user: {
    id: 'one',
    status: 'ACTIVE',
    roles: ['customer', 'provider'],
    customerRoleRevoked: false,
  },
}));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => session }));
vi.mock('../../i18n/LanguageContext', () => ({ useLang: () => session }));

const requests = '/v1/me/requests';
const capabilities = '/v1/me/provider/capabilities';
const bookings = '/v1/provider/bookings';
const feed = '/v1/provider/available-requests';
const category = { labelAr: 'الكهرباء', labelEn: 'Electrical' };
const request = {
  id: 'r1',
  status: 'OPEN_FOR_BIDS',
  category,
  bidsCount: 2,
  description: 'private notes',
  addressSnapshot: { line1: 'private address' },
};

let mock: MockAdapter;
let client: QueryClient;
beforeEach(() => {
  mock = new MockAdapter(api);
  client = new QueryClient();
  session.lang = 'ar';
  session.isAuthenticated = true;
  session.user = {
    id: 'one',
    status: 'ACTIVE',
    roles: ['customer', 'provider'],
    customerRoleRevoked: false,
  };
});
afterEach(() => {
  mock.restore();
  client.clear();
  localStorage.removeItem(PROVIDER_ONBOARDING_V2_OVERRIDE_KEY);
});

function activity(app: GuestApp) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PersonalizedActivity app={app} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Signed-in landing activity', () => {
  it('does not request private data for guests, technical users, revoked customers or non-providers', () => {
    session.isAuthenticated = false;
    const view = render(activity('seeker'));
    session.isAuthenticated = true;
    session.user.roles = ['technical', 'provider'];
    view.rerender(activity('provider'));
    session.user.roles = ['customer'];
    session.user.customerRoleRevoked = true;
    view.rerender(activity('seeker'));
    view.rerender(activity('provider'));
    expect(view.container).toBeEmptyDOMElement();
    expect(mock.history.get).toHaveLength(0);
  });

  it('links to the correct offer comparison and discards private fields before caching', async () => {
    mock.onGet(requests).reply(200, { items: [request] });
    render(activity('seeker'));
    const link = await screen.findByRole('link', { name: /قارن العروض/ });
    expect(link).toHaveTextContent('وصلك عرضان');
    expect(link).toHaveTextContent('الكهرباء');
    expect(link).toHaveAttribute('href', '/home/requests/r1/bids');
    expect(JSON.stringify(client.getQueriesData({}))).not.toContain('private');
    expect(mock.history.get).toHaveLength(1);
  });

  it('drops previous account activity immediately and never treats closed work as live', async () => {
    session.lang = 'en';
    mock
      .onGet(requests)
      .replyOnce(200, {
        items: [request, { ...request, activeBookingId: 'b1', activeBookingStatus: 'IN_PROGRESS' }],
      })
      .onGet(requests)
      .reply(200, {
        items: [
          {
            ...request,
            status: 'BID_ACCEPTED',
            activeBookingId: 'b2',
            activeBookingStatus: 'COMPLETED',
          },
        ],
      });
    const view = render(activity('seeker'));
    expect(await screen.findByRole('link', { name: /Work in progress/ })).toHaveAttribute(
      'href',
      '/home/bookings/b1',
    );
    session.user.id = 'two';
    view.rerender(activity('seeker'));
    expect(screen.queryByRole('link')).toBeNull();
    await act(async () => {
      await client.refetchQueries({ type: 'active' });
    });
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('waits for new authority and sends a pending professional to status without reading jobs', async () => {
    client.setQueryData([...providerQueryKeys.capabilities.get(), 'landing', 'one'], {
      allowed: ['VIEW_MARKETPLACE'],
    });
    mock.onGet(capabilities).reply(200, { allowed: [], primaryReason: 'AWAITING_REVIEW' });
    render(activity('provider'));
    expect(await screen.findByRole('link', { name: /قيد المراجعة/ })).toHaveAttribute(
      'href',
      '/provider/status',
    );
    expect(mock.history.get).toHaveLength(1);
  });

  it('opens only an available next task, using server progress and respecting the onboarding flag', async () => {
    localStorage.setItem(PROVIDER_ONBOARDING_V2_OVERRIDE_KEY, 'true');
    mock
      .onGet(capabilities)
      .reply(200, { allowed: ['COMPLETE_ONBOARDING'], primaryReason: 'ONBOARDING_INCOMPLETE' });
    mock.onGet('/v1/me/provider/onboarding/hub').reply(200, {
      status: 'DRAFT',
      nextAction: { kind: 'COMPLETE_TASK', taskId: 'WORK_AREA' },
      tasks: [{ id: 'WORK_AREA', status: 'AVAILABLE' }],
      progress: { complete: 2, total: 6 },
    });
    render(activity('provider'));
    expect(await screen.findByRole('link', { name: /أنجزت 2 من 6/ })).toHaveAttribute(
      'href',
      '/provider/onboarding/WORK_AREA',
    );
    expect(mock.history.get).toHaveLength(2);
  });

  it('respects restricted booking access without fetching marketplace or availability', async () => {
    session.lang = 'en';
    mock
      .onGet(capabilities)
      .reply(200, { allowed: ['MANAGE_BOOKINGS'], primaryReason: 'PROVIDER_RESTRICTED' });
    const row = { status: 'SCHEDULED', service: { categoryLabelEn: 'Electrical' } };
    mock.onGet(bookings).reply(200, {
      items: [
        { ...row, id: 'later', scheduledAt: '2099-12-24T05:30:00Z' },
        { ...row, id: 'next', scheduledAt: '2099-12-21T05:30:00Z' },
      ],
    });
    render(activity('provider'));
    const link = await screen.findByRole('link', { name: /Electrical/ });
    expect(link).toHaveAttribute('href', '/provider/bookings/next');
    expect(link).toHaveTextContent('08:30');
    expect(mock.history.get.map((call) => call.url)).toEqual([capabilities, bookings]);
  });

  it('routes available work and availability settings separately, and drops both after revocation', async () => {
    mock
      .onGet(capabilities)
      .replyOnce(200, { allowed: ['VIEW_MARKETPLACE', 'VIEW_OWN_PROFILE', 'EDIT_OWN_PROFILE'] })
      .onGet(capabilities)
      .reply(200, { allowed: [], primaryReason: 'PROVIDER_SUSPENDED' });
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: { availability: 'PAUSED' } });
    mock.onGet(feed).reply(200, { items: [{ id: 'one', category }], nextCursor: null });
    render(activity('provider'));
    expect(await screen.findByRole('link', { name: /الكهرباء/ })).toHaveAttribute(
      'href',
      '/provider/jobs',
    );
    expect(await screen.findByRole('link', { name: /التوفر متوقف/ })).toHaveAttribute(
      'href',
      '/provider/profile',
    );
    await act(async () => {
      await client.invalidateQueries({ queryKey: providerQueryKeys.capabilities.get() });
    });
    expect(await screen.findByRole('link', { name: /عرض الحالة/ })).toHaveAttribute(
      'href',
      '/provider/status',
    );
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(mock.history.patch).toHaveLength(0);
  });
});
