import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import type { ActivityUser, ActivitySummary } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { UsersSection } from '../admin-directory/components/UsersSection';
import { readActivityLocation } from './navigation';
import './ActivityDesk';

const logout = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock('../../../lib/auth-provider', () => ({
  useAuth: () => ({
    user: { id: 'reviewer', roles: ['admin'], status: 'ACTIVE' },
    isDegraded: false,
    logout,
    logoutState: 'idle',
  }),
}));

const path = '/v1/admin/activity/';
const directory = '/v1/admin/users';
const summary: ActivitySummary = {
  users: 22,
  requests: 12,
  drafts: 3,
  accepted: 7,
  openCases: 1,
  withoutBids: 2,
  cities: [{ label: 'Aleppo', count: 3 }],
  services: [{ label: 'Repairs', count: 1 }],
  canReadCases: true,
  canReadDrafts: false,
  canReadMessages: false,
  canReadAudit: true,
};
const createdAt = '2026-09-10T09:00:00.000Z';
const user: ActivityUser = {
  id: 'user-7',
  publicCode: 'U274M9K2X',
  name: 'ليلى منصور',
  email: 'layla@example.com',
  phoneNumber: null,
  roles: ['customer', 'provider'],
  status: 'ACTIVE',
  city: 'Aleppo',
  createdAt,
  lastActiveAt: createdAt,
  providerId: 'provider-9',
  adminAccessRequestStatus: 'PENDING',
  counts: { requests: 1, drafts: 1, bids: 2, accepted: 1, chats: 2, cases: 0 },
};
const request = {
  id: 'request-12',
  publicCode: 'R278K4M2P',
  service: 'Repairs',
  city: 'Aleppo',
  client: { id: user.id, name: user.name },
};
const provider = { id: 'winner', providerId: 'p1', name: 'Winning professional' };
const job = {
  ...request,
  status: 'BOOKED',
  createdAt,
  description: null,
  bidCount: 2,
  winner: { provider },
};
const draft = {
  ...request,
  id: 'draft-5',
  publicCode: 'D279Q5H7D',
  updatedAt: createdAt,
  status: 'DRAFT',
};
const chat = {
  id: 'chat-17',
  publicCode: 'C279Q5H7D',
  request,
  provider,
  association: 'ACCEPTED',
  lastMessageAt: createdAt,
  messageCount: 3,
};
const page = (items: unknown[]) => ({ items, total: items.length, limit: 20, page: 1 });
let http: MockAdapter;
let qc: QueryClient;
const last = (endpoint: string) =>
  http.history.get
    .filter((call) => call.url === (endpoint === 'users' ? directory : path + endpoint))
    .at(-1)?.params;

beforeEach(() => {
  http = new MockAdapter(api);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  http.onGet('/v1/admin/roles').reply(200, { items: [{ id: 'r1', name: 'customer' }] });
  http.onGet(path + 'summary').reply(200, summary);
  http
    .onGet(directory)
    .reply(({ params }) => [200, { ...page([user]), total: 22, page: params.page }]);
  http.onGet(path + 'users/' + user.publicCode).reply(200, user);
  http.onGet(path + 'requests').reply(200, page([job]));
  http.onGet(path + 'drafts').reply(200, page([draft]));
  http.onGet(path + 'bids').reply(200, page([]));
  http.onGet(path + 'chats').reply(200, page([chat]));
});
afterEach(() => {
  cleanup();
  qc.clear();
  http.restore();
});

function Location() {
  return <span data-testid="location">{useLocation().search}</span>;
}
function mount(search = '', lang: 'ar' | 'en' = 'en') {
  return render(
    <MemoryRouter initialEntries={['/admin/users' + search]}>
      <QueryClientProvider client={qc}>
        <Location />
        <UsersSection lang={lang} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const input = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });

it('keeps the filtered Arabic directory and scopes every profile tab to the selected account', async () => {
  mount('', 'ar');
  await screen.findByRole('button', { name: user.name }, { timeout: 5000 });
  expect(screen.getByTestId('cell-roles')).toHaveTextContent('مهني');
  expect(screen.getByTestId('cell-account-status')).toHaveTextContent('نشط');
  expect(screen.getByTestId('cell-admin-access')).toHaveTextContent('قيد المراجعة');
  expect(button(/عرض الأدوار/)).toBeVisible();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '   layla@example.com  ' } });
  fireEvent.click(button('تصفية متقدمة'));
  input('المدينة', 'Aleppo');
  input('من تاريخ', '2026-09-01');
  input('نوع النشاط', 'published');
  fireEvent.click(button('تطبيق التصفية'));
  await waitFor(() =>
    expect(last('users')).toMatchObject({
      query: user.email,
      view: 'activity',
      city: 'Aleppo',
      from: '2026-09-01',
      activity: 'published',
      page: 1,
    }),
  );
  expect(screen.getByTestId('location')).toBeEmptyDOMElement();
  await screen.findByRole('button', { name: user.name });
  expect(screen.getByText(user.publicCode!).closest('tr')).toBeTruthy();
  expect(screen.queryByText(user.email!)).toBeNull();
  expect(button(/إزالة.*المدينة/)).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: user.name }));
  expect(await screen.findByRole('heading', { name: user.name })).toBeVisible();
  expect(await screen.findByText(provider.name)).toBeVisible();
  expect(last('requests')).toEqual({ userId: user.publicCode, limit: 20, page: 1 });
  fireEvent.click(button(/غير المنشورة/));
  expect(await screen.findByText(draft.publicCode)).toBeVisible();
  expect(last('drafts').userId).toBe(user.publicCode);
  fireEvent.click(button(/العروض المقبولة/));
  await waitFor(() =>
    expect(last('bids')).toMatchObject({ activity: 'accepted', userId: user.publicCode }),
  );
  fireEvent.click(button(/العروض المقدمة/));
  await waitFor(() =>
    expect(last('bids')).toEqual({ userId: user.publicCode, page: 1, limit: 20 }),
  );
  fireEvent.click(button(/المحادثات/));
  expect(await screen.findByText(chat.publicCode)).toBeVisible();
  expect(last('chats').userId).toBe(user.publicCode);
  expect(http.history.post).toHaveLength(0);
  fireEvent.click(button('رجوع'));
  await screen.findByRole('button', { name: user.name });
  expect(screen.getByRole('searchbox')).toHaveValue(user.email);
  expect(last('users')).toMatchObject({ city: 'Aleppo', activity: 'published' });
});

it('validates ranges and restores the original section of an in-memory saved search, with pagination reset', async () => {
  mount();
  await screen.findByRole('button', { name: user.name });
  fireEvent.click(button('Next'));
  expect(await screen.findByText('Showing 21–21 of 22')).toBeVisible();
  fireEvent.click(button('Advanced filters'));
  input('From', '2026-06-02');
  input('To', '2026-06-01');
  fireEvent.click(button('Apply filters'));
  expect(screen.getByRole('alert')).toHaveTextContent('start date');
  expect(last('users')).toMatchObject({ page: 2 });
  input('To', '2026-07-01');
  fireEvent.click(button('Apply filters'));
  await waitFor(() => expect(last('users')).toMatchObject({ page: 1, to: '2026-07-01' }));
  fireEvent.click(button('Save current search'));
  input('Search name', 'June review');
  fireEvent.click(button('Save applied search'));
  expect(button('June review')).toBeVisible();
  fireEvent.click(button('Close'));
  fireEvent.click(button('Clear filters'));
  await waitFor(() => expect(last('users')).toEqual({ view: 'activity', page: 1, limit: 8 }));
  fireEvent.click(button('Saved searches'));
  fireEvent.click(button('June review'));
  await waitFor(() =>
    expect(last('users')).toMatchObject({ to: '2026-07-01', from: '2026-06-02' }),
  );
  fireEvent.click(screen.getByTestId('section-nav-bids'));
  await screen.findByText('No matching records');
  fireEvent.click(button('Saved searches'));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'June review' }));
  await waitFor(() =>
    expect(last('users')).toMatchObject({ from: '2026-06-02', to: '2026-07-01' }),
  );
  expect(screen.getByTestId('section-nav-users')).toHaveAttribute('aria-current', 'page');
});

it('drills down to winning bids even when a booked bid has a stale status', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /Accepted bids/ }));
  await waitFor(() => expect(last('bids')).toMatchObject({ activity: 'accepted' }));
  expect(last('bids')).not.toHaveProperty('status');
});

it('drills down from filtered analytics to the corresponding published requests', async () => {
  mount('?view=analytics');
  await screen.findByRole('button', { name: /Aleppo/ });
  input('From', '2026-09-01');
  fireEvent.click(button('Apply'));
  await waitFor(() => expect(last('summary')).toMatchObject({ from: '2026-09-01' }));
  fireEvent.click(await screen.findByRole('button', { name: /Aleppo/ }));
  expect(await screen.findByText(request.publicCode)).toBeVisible();
  expect(last('requests')).toMatchObject({ city: 'Aleppo', from: '2026-09-01' });
});

it('keeps the access log paginated and renders only the audited metadata', async () => {
  const entry = {
    id: 'audit-1',
    action: 'READ',
    actorName: 'Admin',
    createdAt,
    targetType: 'CHAT',
    targetId: chat.id,
    reason: 'DISPUTE',
    reference: 'case-3',
    body: 'Hidden message',
  };
  http
    .onGet(path + 'access/audit')
    .reply(({ params }) => [
      200,
      { items: params.cursor ? [] : [entry], nextCursor: params.cursor ? null : 'cursor-1' },
    ]);
  mount('?view=audit');
  expect(await screen.findByText('Read messages')).toBeVisible();
  expect(screen.getByText('case-3')).toBeVisible();
  expect(screen.queryByText('Hidden message')).toBeNull();
  fireEvent.click(button('Next'));
  expect(await screen.findByText('No recorded actions.')).toBeVisible();
  expect(last('access/audit')).toEqual({ cursor: 'cursor-1' });
  fireEvent.click(button('Previous'));
  expect(await screen.findByText('Read messages')).toBeVisible();
});

it.each(['cases', 'audit'])(
  'blocks unauthorized %s deep links without loading restricted records',
  async (view) => {
    http
      .onGet(path + 'summary')
      .reply(200, { ...summary, canReadCases: false, canReadAudit: false, openCases: null });
    mount('?view=' + view);
    expect(await screen.findByRole('alert')).toHaveTextContent('permission');
    expect(screen.queryByTestId('section-nav-' + view)).toBeNull();
    expect(http.history.get).toHaveLength(1);
  },
);

it('does not downgrade to a legacy directory when permissions are revoked', async () => {
  http.onGet(path + 'summary').reply(403);
  mount();
  expect(await screen.findByRole('alert')).toHaveTextContent('permission');
  expect(http.history.get.map((r) => r.url)).toEqual([path + 'summary']);
});

it('keeps focus and scroll on successive keyboard tab changes within the request', async () => {
  http.onGet(path + 'requests/' + job.publicCode).reply(200, {
    ...job,
    winner: null,
    bidCount: 0,
    events: [],
  });
  http.onGet(path + 'cases').reply(200, page([]));
  mount('?view=requests&record=' + job.publicCode);
  const bids = await screen.findByRole('tab', { name: /Bids/ }, { timeout: 5000 });
  const chats = screen.getByRole('tab', { name: /Conversations/ });
  const timeline = screen.getByRole('tab', { name: 'Timeline' });
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('scrollY', 360);
  try {
    bids.focus();
    fireEvent.keyDown(bids, { key: 'ArrowRight' });
    await waitFor(() => expect(chats).toHaveAttribute('aria-selected', 'true'));
    expect(chats).toHaveFocus();
    fireEvent.keyDown(chats, { key: 'ArrowRight' });
    await waitFor(() => expect(timeline).toHaveAttribute('aria-selected', 'true'));
    expect(timeline).toHaveFocus();
    expect(screen.getByTestId('location')).toHaveTextContent('tab=timeline');
    expect(scroll).not.toHaveBeenCalled();
  } finally {
    scroll.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('allows request maps while rejecting malformed or irrelevant detail paths', () => {
  expect(readActivityLocation('?view=requests&record=job-1&tab=map').detail).toMatchObject({
    kind: 'map',
    id: 'job-1',
  });
  expect(readActivityLocation('?view=chats&record=..%2Fsecret')).toEqual({ area: 'chats' });
  expect(readActivityLocation('?view=analytics&record=job-1')).toEqual({ area: 'analytics' });
});

it('opens account controls separately and refreshes the activity directory after a status change', async () => {
  const detail = '/v1/admin/users/' + user.id;
  let status = 'ACTIVE';
  http.onGet(directory).reply(() => [200, page([{ ...user, status }])]);
  http.onGet(detail).reply(() => [
    200,
    {
      ...user,
      firstName: 'ليلى',
      lastName: 'منصور',
      isActive: status === 'ACTIVE',
      status,
      updatedAt: createdAt,
    },
  ]);
  http.onPatch(detail + '/status').reply(({ data }) => {
    status = JSON.parse(data).status;
    return [200, { user: { ...user, status } }];
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /View roles/ }));
  const drawer = within(await screen.findByRole('dialog'));
  expect(await drawer.findByText('Account security')).toBeVisible();
  fireEvent.click(drawer.getByRole('button', { name: 'Suspend' }));
  expect(await drawer.findByRole('button', { name: 'Activate' })).toBeEnabled();
  fireEvent.click(drawer.getByRole('button', { name: 'Close' }));
  expect(screen.getByTestId('badge-account-status')).toHaveTextContent('Suspended');
  expect(http.history.patch).toHaveLength(1);
  expect(screen.getByTestId('location')).toBeEmptyDOMElement();
});

it('matches advanced bid criteria and removes a single filter without losing the others', async () => {
  mount('?view=bids');
  await screen.findByText('No matching records');
  input('Pricing', 'HOURLY');
  await waitFor(() => expect(last('bids')).toMatchObject({ unit: 'HOURLY' }));
  fireEvent.click(button('Advanced filters'));
  input('Minimum amount', '9.25');
  input('Maximum amount', '7');
  input('Provider', 'p1');
  fireEvent.click(button('Apply filters'));
  expect(screen.getByRole('alert')).toHaveTextContent('lower amount');
  expect(last('bids')).not.toHaveProperty('min');
  input('Maximum amount', '12.55555');
  expect(screen.getByRole('alert')).toHaveTextContent('four decimal places');
  input('Maximum amount', '12.50');
  fireEvent.click(button('Apply filters'));
  await waitFor(() =>
    expect(last('bids')).toMatchObject({ min: 9.25, max: 12.5, pro: 'p1', unit: 'HOURLY' }),
  );
  fireEvent.click(button(/Remove.*Pricing/));
  await waitFor(() =>
    expect(last('bids')).toEqual({ page: 1, limit: 8, min: 9.25, max: 12.5, pro: 'p1' }),
  );
});

it('offers keyboard navigation and retries a failed sign out without issuing duplicate calls', async () => {
  let finish!: () => void;
  logout.mockRejectedValueOnce(new Error('private')).mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  mount();
  expect(await screen.findByRole('button', { name: 'Open navigation' })).toBeEnabled();
  expect(button('Dashboard')).toBeEnabled();
  const exit = button('Sign out');
  fireEvent.click(exit);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not sign out. Please try again.',
  );
  expect(screen.queryByText('private')).toBeNull();
  fireEvent.click(exit);
  expect(exit).toBeDisabled();
  fireEvent.click(exit);
  expect(logout).toHaveBeenCalledTimes(2);
  finish();
  await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('?app=admin'));
});
