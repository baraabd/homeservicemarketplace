import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../../lib/api';
import { UsersSection } from '../components/UsersSection';

vi.mock('../../../../lib/auth-provider', () => ({
  useAuth: () => ({ user: { id: 'admin', status: 'ACTIVE', roles: ['admin'] } }),
}));

let mock: MockAdapter;
beforeEach(() => {
  mock = new MockAdapter(api);
});
afterEach(() => mock.restore());

it('shows the phone identity for an account registered without an email', async () => {
  mock.onGet('/v1/admin/roles').reply(200, { items: [] });
  mock.onGet('/v1/admin/users').reply(200, {
    items: [
      {
        id: 'phone-user',
        firstName: 'Layla',
        lastName: 'Mansour',
        email: null,
        phoneNumber: '+963944123456',
        roles: ['provider'],
        status: 'ACTIVE',
        createdAt: '2026-09-01T12:00:00.000Z',
      },
    ],
    nextCursor: null,
  });
  render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <UsersSection lang="ar" />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  expect(await screen.findByText('+963944123456')).toHaveAttribute('dir', 'ltr');
  expect(screen.getByRole('button', { name: 'Layla Mansour' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'عرض الأدوار · Layla Mansour' })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'حسابات الفريق التقني' })).toBeNull();
});

it('localizes Arabic roles and account states while preserving canonical API filters', async () => {
  mock.onGet('/v1/admin/roles').reply(200, { items: [{ id: 'role-provider', name: 'provider' }] });
  mock.onGet('/v1/admin/users').reply(200, {
    items: [
      {
        id: 'u1',
        firstName: 'ليلى',
        lastName: 'منصور',
        email: 'layla@example.com',
        roles: ['provider'],
        status: 'ACTIVE',
        createdAt: '2026-09-01T12:00:00.000Z',
      },
    ],
    nextCursor: null,
  });
  render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <UsersSection lang="ar" />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  const providerOption = await screen.findByRole('option', { name: 'مهني' });
  expect(providerOption).toHaveAttribute('value', 'provider');
  expect(await screen.findByTestId('badge-account-status')).toHaveTextContent('نشط');
  fireEvent.change(screen.getByRole('combobox', { name: 'الدور' }), {
    target: { value: 'provider' },
  });
  await waitFor(() =>
    expect(
      mock.history.get.filter((request) => request.url === '/v1/admin/users').at(-1)?.params.role,
    ).toBe('provider'),
  );
  fireEvent.change(screen.getByRole('combobox', { name: 'الحالة' }), {
    target: { value: 'SUSPENDED' },
  });
  await waitFor(() =>
    expect(
      mock.history.get.filter((request) => request.url === '/v1/admin/users').at(-1)?.params,
    ).toMatchObject({ role: 'provider', status: 'SUSPENDED' }),
  );
});

it('resets the account search, role, status and pagination together', async () => {
  mock.onGet('/v1/admin/roles').reply(200, { items: [{ id: 'r-admin', name: 'admin' }] });
  mock.onGet('/v1/admin/users').reply(200, { items: [], nextCursor: null });
  render(
    <MemoryRouter initialEntries={['/admin/users?role=admin&status=LOCKED&query=Ali&cursor=123']}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <UsersSection lang="en" />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  await screen.findByText('No users match the current filters.');
  const latest = () =>
    mock.history.get.filter((request) => request.url === '/v1/admin/users').at(-1)?.params;
  expect(latest()).toMatchObject({ role: 'admin', status: 'LOCKED', query: 'Ali', cursor: '123' });
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  await waitFor(() => expect(latest()).toEqual({ limit: 50 }));
  expect(screen.getByRole('searchbox')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
});
