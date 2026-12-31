import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { clearIntendedApp, getIntendedApp } from '../../lib/intended-app';
import { LanguageProvider } from '../i18n/LanguageContext';
import { AppLinks } from '../components/AppLinks';
import { storeLinks } from '../features/landing/app-destinations';
import type { MarketplaceIdentity } from '../features/landing/app-entry';
import { AppSelector } from './AppSelector';

const session = vi.hoisted(() => ({
  user: null as MarketplaceIdentity | null,
  isLoading: false,
  logout: vi.fn(),
}));

vi.mock('../../lib/auth-provider', () => ({ useAuth: () => session }));
vi.mock('../../runtime/environment', () => ({
  nativeRuntime: true,
  runtimeEnvironment: 'mobile-android',
}));
vi.mock('../features/tracking/PrivacyChoices', () => ({ PrivacyChoices: () => null }));
vi.mock('../features/landing/ServiceDiscovery', () => ({
  ServiceDiscovery: () => <div data-testid="discovery" />,
}));
vi.mock('../features/landing/PublicProfessionals', () => ({ PublicProfessionals: () => null }));
vi.mock('../features/landing/JournalSection', () => ({ JournalSection: () => null }));

function Destination() {
  const { pathname, state } = useLocation();
  return (
    <div data-testid="destination">
      {pathname} {state?.returnTo}
    </div>
  );
}

function start(path = '/', language: 'ar' | 'en' = 'en') {
  return render(
    <LanguageProvider fallback={language}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/" element={<AppSelector />} />
          <Route path="/select" element={<AppSelector />} />
          <Route path="/home" element={<AppLinks current="seeker" />} />
          <Route path="/provider" element={<AppLinks current="provider" />} />
          <Route path="*" element={<Destination />} />
        </Routes>
      </MemoryRouter>
    </LanguageProvider>,
  );
}

afterEach(() => {
  session.user = null;
  session.isLoading = false;
  session.logout.mockReset();
  clearIntendedApp();
  localStorage.removeItem('hsm.lang');
  vi.unstubAllEnvs();
});

describe('BAmrak mobile entry', () => {
  it.each(['seeker', 'provider'])('keeps guest sign-up intent for %s on one launcher', (role) => {
    vi.stubEnv('VITE_BAMRAK_IOS_URL', 'https://apps.apple.com/app/id12345678');
    vi.stubEnv(
      'VITE_BAMRAK_ANDROID_URL',
      'https://play.google.com/store/apps/details?id=com.bamrak.client',
    );
    start('/', 'ar');
    expect(screen.getByTestId('app-card-seeker')).toHaveAttribute('href', '/explore');
    expect(screen.getByTestId('app-card-provider')).toHaveAttribute('href', '/explore/pro');
    expect(screen.getByTestId('app-signup-seeker')).toHaveTextContent('إنشاء حساب عميل');
    expect(
      screen
        .getByTestId('app-cards-primary')
        .compareDocumentPosition(screen.getByTestId('discovery')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(storeLinks('seeker')).toEqual([]);
    expect(storeLinks('provider')).toEqual([]);
    expect(
      document.querySelector(
        'a[href^="/admin"], a[href^="/technical"], a[href^="https://play.google.com"], a[href^="https://apps.apple.com"]',
      ),
    ).toBeNull();
    fireEvent.click(screen.getByTestId('app-signup-' + role));
    expect(screen.getByTestId('destination')).toHaveTextContent(
      role === 'seeker' ? '/signup /home' : '/signup /provider',
    );
    expect(getIntendedApp()).toBe(role);
  });

  it('does not present a second signup while restoring the customer session', () => {
    session.isLoading = true;
    start();
    expect(screen.getByRole('status')).toHaveTextContent('Restoring session');
    expect(screen.queryByTestId('app-signup-provider')).toBeNull();
  });

  it('starts the professional application from the same signed-in customer profile', () => {
    session.user = { status: 'ACTIVE', roles: ['customer'] };
    start('/select');
    expect(screen.queryByTestId('app-signup-provider')).toBeNull();
    expect(screen.queryByTestId('app-signin-provider')).toBeNull();
    expect(screen.getByTestId('app-card-provider')).toHaveAttribute('href', '/provider');
    fireEvent.click(screen.getByTestId('app-card-seeker'));
    const link = screen.getByTestId('profile-open-provider');
    expect(link).toHaveTextContent('Become a professional with this account');
    expect(link).toHaveAttribute('href', '/provider');
    expect(session.logout).not.toHaveBeenCalled();
  });

  it('switches both ways without logging out or launching an external app', () => {
    session.user = { status: 'ACTIVE', roles: ['customer', 'provider'] };
    start('/home');
    fireEvent.click(screen.getByRole('link', { name: 'Switch to professional' }));
    expect(getIntendedApp()).toBe('provider');
    fireEvent.click(screen.getByRole('link', { name: 'Switch to customer' }));
    expect(getIntendedApp()).toBe('seeker');
    expect(screen.getByTestId('profile-open-provider')).toBeVisible();
    expect(session.logout).not.toHaveBeenCalled();
  });

  it('keeps both entrances for a legacy provider without a separate customer membership', () => {
    session.user = { status: 'ACTIVE', roles: ['provider'] };
    start();
    expect(screen.getByTestId('app-card-seeker')).toHaveAttribute('href', '/home');
    fireEvent.click(screen.getByTestId('app-card-provider'));
    fireEvent.click(screen.getByTestId('profile-open-customer'));
    expect(screen.getByTestId('profile-open-provider')).toHaveAttribute('href', '/provider');
    expect(session.logout).not.toHaveBeenCalled();
  });

  it('keeps withdrawn customer access hidden when the professional role still exists', () => {
    session.user = { status: 'ACTIVE', roles: ['customer', 'provider'], customerRoleRevoked: true };
    start();
    expect(screen.queryByTestId('app-card-seeker')).toBeNull();
    fireEvent.click(screen.getByTestId('app-card-provider'));
    expect(screen.queryByTestId('profile-open-customer')).toBeNull();
  });
});
