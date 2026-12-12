import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { RequireAuth, RequireTechnical } from './route-guards';
import { resolvePostAuthDestination } from './auth-destination';

const identity = vi.hoisted(() => ({ roles: ['admin'] }));
vi.mock('./auth-provider', () => ({
  useAuth: () => ({
    user: { id: 'active-user', roles: identity.roles },
    isAuthenticated: true,
    isLoading: false,
    logout: vi.fn(),
  }),
}));
beforeEach(() => {
  identity.roles = ['admin'];
  sessionStorage.clear();
});

function show(path = '/technical/incidents') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<RequireTechnical />}>
          <Route path="/technical/incidents" element={<p>Protected incident workspace</p>} />
        </Route>
        <Route element={<RequireAuth />}>
          <Route path="/home" element={<p>Authenticated customer workspace</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('technical role route boundaries', () => {
  it.each([['admin'], ['customer'], ['provider'], []])(
    'denies incident access without the technical role (%j)',
    async (...roles) => {
      identity.roles = roles;
      show();
      expect(await screen.findByRole('alert')).toHaveTextContent('غير مصرح لك بالدخول');
      expect(screen.queryByText('Protected incident workspace')).not.toBeInTheDocument();
    },
  );

  it.each([['technical'], ['admin', 'technical']])(
    'allows incident access with a technical role (%j)',
    (...roles) => {
      identity.roles = roles;
      show();
      expect(screen.getByText('Protected incident workspace')).toBeVisible();
    },
  );

  it('keeps the dedicated technical account inside its workspace', () => {
    identity.roles = ['technical'];
    show('/home');
    expect(screen.getByText('Protected incident workspace')).toBeVisible();
    expect(resolvePostAuthDestination({ returnTo: '/home', userRoles: identity.roles })).toBe(
      '/technical/incidents',
    );
  });

  it('preserves the other authorized destinations for a dual-role administrator', () => {
    identity.roles = ['admin', 'technical'];
    show('/home');
    expect(screen.getByText('Authenticated customer workspace')).toBeVisible();
    expect(
      resolvePostAuthDestination({
        returnTo: '/admin/settings/technical-team',
        userRoles: identity.roles,
      }),
    ).toBe('/admin/settings/technical-team');
  });
});
