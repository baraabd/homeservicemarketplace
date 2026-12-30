import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it } from 'vitest';
import { api } from '../../../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../../../lib/auth-provider';
import { selectAuthReturnTo } from '../../../../lib/auth-return-to';
import { router as applicationRouter } from '../../../routes';

applicationRouter.dispose();
let router: ReturnType<typeof createMemoryRouter>;
let client: ReturnType<typeof createAuthQueryClient>;
let mock: MockAdapter;

function visit(path: string, role?: string, lang = 'en') {
  localStorage.setItem('hsm.lang', lang);
  mock = new MockAdapter(api);
  client = createAuthQueryClient();
  client.setQueryData(
    ['auth', 'me'],
    role
      ? {
          id: 'privacy-member',
          email: 'member@example.test',
          roles: [role],
        }
      : null,
  );
  router = createMemoryRouter(applicationRouter.routes, { initialEntries: [path] });
  render(
    <AuthProvider client={client}>
      <RouterProvider router={router} />
    </AuthProvider>,
  );
}

afterEach(() => {
  cleanup();
  router.dispose();
  client.clear();
  mock.restore();
});

it('offers a browser-only path to deletion from the public privacy page', async () => {
  visit('/legal/privacy');
  const summary = await screen.findByText('How the app uses data and permissions');
  fireEvent.click(summary);
  expect(screen.getByText(/OpenStreetMap/)).toBeVisible();
  expect(screen.getByText(/within 45 seconds/)).toBeVisible();
  const link = screen.getByRole('link', { name: 'Delete your BAmrak account' });
  expect(link).toHaveAttribute('href', '/legal/delete-account');
  fireEvent.click(link);
  const login = await screen.findByRole('link', { name: 'Sign in to delete your account' });
  const target = new URL(login.getAttribute('href')!, 'https://example.test');
  expect(target.pathname).toBe('/login');
  expect(selectAuthReturnTo(undefined, target.searchParams.get('returnTo'))).toBe(
    '/legal/delete-account',
  );
  expect(screen.getByText(/no automatic deletion date/)).toBeVisible();
  expect(mock.history.delete).toHaveLength(0);
});

it.each(['customer', 'provider'])(
  'requires deliberate confirmation on a direct Arabic %s visit',
  async (role) => {
    visit('/legal/delete-account', role, 'ar');
    const action = await screen.findByRole('button', { name: 'حذف الحساب' });
    expect(screen.getByRole('article')).toHaveAttribute('dir', 'rtl');
    expect(screen.getByText(/سجلات التدقيق/)).toBeVisible();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(action);
    expect(screen.getByRole('alertdialog')).toHaveTextContent('member@example.test');
    expect(screen.getByRole('button', { name: 'حذف نهائي' })).toBeDisabled();
    expect(mock.history.delete).toHaveLength(0);
  },
);

it('keeps staff outside self-service deletion', async () => {
  visit('/legal/delete-account', 'admin');
  expect(await screen.findByText(/contact an administrator/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Delete account' })).toBeNull();
  expect(mock.history.delete).toHaveLength(0);
});
