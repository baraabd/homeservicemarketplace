import { afterEach, beforeEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { AuthProvider } from '../../../lib/auth-provider';
import { RequireAdmin } from '../../../lib/route-guards';

const path = '/v1/me/admin-access';
const action = 'Request admin access or check status';
let mock: MockAdapter;
beforeEach(() => {
  localStorage.clear();
  mock = new MockAdapter(api);
});
afterEach(() => {
  cleanup();
  mock.restore();
  localStorage.clear();
});

function open(role: string) {
  mock.onGet('/v1/auth/session').reply(200, {
    id: 'applicant',
    roles: [role],
    phoneNumber: '+46700000000',
    phoneVerifiedAt: '2026-01-01',
  });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route element={<RequireAdmin />}>
            <Route path="/admin" element={<p>Private dashboard</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

it('loads only on demand and explicitly submits and withdraws without opening the dashboard', async () => {
  const available = { hasAdminRole: false, canSubmit: true, isPending: false, latestRequest: null };
  const pending = {
    hasAdminRole: false,
    canSubmit: false,
    isPending: true,
    latestRequest: { status: 'PENDING' },
  };
  mock
    .onGet(path)
    .replyOnce(200, available)
    .onGet(path)
    .replyOnce(200, pending)
    .onGet(path)
    .reply(200, { ...available, latestRequest: { status: 'CANCELLED' } });
  mock.onPost(path).reply(202, pending.latestRequest);
  mock.onPost(path + '/cancel').reply(200, { status: 'CANCELLED' });
  open('customer');
  const button = await screen.findByRole('button', { name: action });
  expect(mock.history.get.some((r) => r.url === path)).toBe(false);
  fireEvent.click(button);
  const reason = await screen.findByRole('textbox');
  expect(mock.history.post).toHaveLength(0);
  fireEvent.change(reason, { target: { value: ' Support desk ' } });
  fireEvent.click(screen.getByText('Submit request'));
  const cancel = await screen.findByRole('button', { name: 'Withdraw request' });
  expect(JSON.parse(mock.history.post[0]!.data)).toEqual({ justification: 'Support desk' });
  fireEvent.click(cancel);
  await screen.findByText('Request withdrawn.');
  expect(mock.history.post.map((r) => r.url)).toEqual([path, path + '/cancel']);
  expect(screen.queryByText('Private dashboard')).toBeNull();
});

it('shows Arabic provider status and safely retries a read without posting', async () => {
  localStorage.setItem('hsm.lang', 'ar');
  mock
    .onGet(path)
    // This failure reached the API. Its incident already has a server reference.
    .replyOnce(503, { error: { code: 'DEPENDENCY_UNAVAILABLE', requestId: 'access-read' } })
    .onGet(path)
    .reply(200, { hasAdminRole: false, isPending: true, canSubmit: false });
  open('provider');
  fireEvent.click(await screen.findByText('طلب صلاحية الإدارة أو متابعة الطلب'));
  fireEvent.click(await screen.findByText('إعادة المحاولة'));
  expect(await screen.findByText('سحب الطلب')).toBeEnabled();
  expect(mock.history.post).toHaveLength(0);
});

it('keeps dedicated technical accounts outside the application workflow', async () => {
  open('technical');
  await screen.findByText('Admin access required');
  expect(screen.queryByText(action)).toBeNull();
  expect(mock.history.get.some((r) => r.url === path)).toBe(false);
});
