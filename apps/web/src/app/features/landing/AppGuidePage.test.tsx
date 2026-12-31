import { fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearIntendedApp, getIntendedApp } from '../../../lib/intended-app';
import { LanguageProvider } from '../../i18n/LanguageContext';
import AppGuidePage from './AppGuidePage';
import { appGuides } from './app-guides';
import { createRequestEntryChannel, RequestEntryContext } from './request-entry';

type User = { id: string; status: 'ACTIVE'; roles: string[]; customerRoleRevoked?: boolean };
const auth = vi.hoisted(() => ({ user: null as User | null, isLoading: false }));
const catalog = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => auth }));
vi.mock('../../../lib/use-service-categories', () => ({ useServiceCategories: catalog }));
vi.mock('./app-destinations', () => ({ storeLinks: () => [] }));

function show(role: 'customer' | 'professional', lang: 'ar' | 'en' = 'ar') {
  const channel = createRequestEntryChannel();
  const router = createMemoryRouter(
    [
      { path: '/apps/:role', element: <AppGuidePage /> },
      { path: '*', element: <div /> },
    ],
    { initialEntries: ['/apps/' + role] },
  );
  render(
    <LanguageProvider fallback={lang}>
      <RequestEntryContext.Provider value={channel}>
        <RouterProvider router={router} />
      </RequestEntryContext.Provider>
    </LanguageProvider>,
  );
  return { router, channel };
}

afterEach(() => {
  auth.user = null;
  auth.isLoading = false;
  clearIntendedApp();
  catalog.mockReset();
});

describe('App guide actions', () => {
  it.each([
    ['ar', null, '/explore', 'تكييف', 'ابدأ طلب الخدمة'],
    ['en', { id: 'user', status: 'ACTIVE', roles: ['customer'] }, '/home', 'AC', 'Start a request'],
  ] as const)(
    'hands the chosen service to the %s request editor once',
    (lang, user, path, label, action) => {
      auth.user = user && { ...user, roles: [...user.roles] };
      catalog.mockReturnValue({
        data: [
          { id: 'group', labelAr: 'مجموعة', labelEn: 'Group', isLeaf: false },
          { id: 'ac', labelAr: 'تكييف', labelEn: 'AC', isLeaf: true },
        ],
      });
      const { router, channel } = show('customer', lang);
      const button = screen.getByRole('button', { name: action });
      expect(button).toBeDisabled();
      expect(screen.getAllByRole('option')).toHaveLength(2);
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ac' } });
      fireEvent.click(button);
      expect(router.state.location.pathname).toBe(path);
      expect(getIntendedApp()).toBe('seeker');
      const { requestEntry } = router.state.location.state;
      expect(channel.consume(requestEntry)).toMatchObject({ categoryId: 'ac', label, notes: '' });
      expect(channel.consume(requestEntry)).toBeNull();
    },
  );

  it.each([
    [true, null],
    [false, { id: 'tech', status: 'ACTIVE', roles: ['technical'] }],
    [false, { id: 'revoked', status: 'ACTIVE', roles: [], customerRoleRevoked: true }],
  ] as const)(
    'skips the customer shortcut for a pending or restricted session (%s, %o)',
    (loading, user) => {
      auth.isLoading = loading;
      auth.user = user && { ...user, roles: [...user.roles] };
      show('customer');
      expect(catalog).not.toHaveBeenCalled();
      expect(screen.queryByRole('combobox')).toBeNull();
    },
  );

  it('does not open a request with cached categories after a failed refresh', () => {
    catalog.mockReturnValue({
      isError: true,
      data: [{ id: 'ac', labelAr: 'تكييف', labelEn: 'AC', isLeaf: true }],
    });
    show('customer');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'ابدأ طلب الخدمة' })).toBeNull();
    expect(screen.getByRole('link', { name: 'افتح قسم العميل' })).toHaveAttribute(
      'href',
      '/explore',
    );
  });

  it('keeps the web app and local guides available without catalog or store listings', () => {
    catalog.mockReturnValue({ data: [] });
    show('customer');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('link', { name: /App Store|Google Play/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'افتح قسم العميل' })).toHaveAttribute(
      'href',
      '/explore',
    );
    expect(screen.getByRole('link', { name: /صيانة مكيّف في حلب/ })).toHaveAttribute(
      'href',
      '/cities/aleppo/ac-repair',
    );
    expect(screen.getByRole('link', { name: /كهربائيًا في دمشق/ })).toHaveAttribute(
      'href',
      '/cities/damascus/electrical',
    );
  });

  it('keeps professional intent through the shared signup', () => {
    const { router } = show('professional');
    expect(catalog).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'افتح قسم المهني' })).toHaveAttribute(
      'href',
      '/explore/pro',
    );
    fireEvent.click(screen.getByRole('link', { name: 'سجّل كمهني' }));
    expect(getIntendedApp()).toBe('provider');
    expect(router.state.location).toMatchObject({
      pathname: '/signup',
      state: { app: 'provider', returnTo: '/provider' },
    });
  });

  it('opens the professional dashboard directly for a signed-in professional', () => {
    auth.user = { id: 'pro', status: 'ACTIVE', roles: ['provider'] };
    show('professional', 'en');
    expect(screen.queryByRole('link', { name: 'Register as a professional' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Open professional area' })).toHaveAttribute(
      'href',
      '/provider',
    );
  });

  it('lets a signed-in customer apply directly without a second sign-up', () => {
    auth.user = { id: 'customer', status: 'ACTIVE', roles: ['customer'] };
    const { router } = show('professional');
    expect(screen.queryByRole('link', { name: 'سجّل كمهني' })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'افتح قسم المهني' }));
    expect(getIntendedApp()).toBe('provider');
    expect(router.state.location.pathname).toBe('/provider');
  });

  it('identifies the brand, role and market in both sets of app snippets', () => {
    for (const ar of [true, false]) {
      const guides = appGuides(ar);
      expect(new Set(guides.map((guide) => guide.title)).size).toBe(2);
      for (const guide of guides) {
        expect(guide.title).toContain(guide.heading);
        expect(guide.title).toContain(ar ? 'سوريا' : 'Syria');
        expect(guide.description).toContain('BAmrak');
        expect(guide.description).toContain(ar ? 'سوريا' : 'Syria');
      }
    }
  });
});
