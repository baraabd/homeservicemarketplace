import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { LEGAL_PAGE_IDS, LEGAL_PAGE_TITLES } from '../../legal/copy/legal-navigation.copy';
import type { MarketplaceIdentity } from '../app-entry';
import { socialProfiles } from '../search-identity';
import { footerAccess } from './footer-links';
import { LandingFooter } from './LandingFooter';

const runtime = vi.hoisted(() => ({
  nativeRuntime: false,
  get runtimeEnvironment() {
    return this.nativeRuntime ? 'mobile-android' : 'web';
  },
}));
vi.mock('../../../../runtime/environment', () => runtime);

const apple = 'https://apps.apple.com/app/id12345678';
const play = 'https://play.google.com/store/apps/details?id=com.bamrak.client';
const professional: MarketplaceIdentity = { status: 'ACTIVE', roles: ['customer', 'provider'] };

function renderFooter(
  user: MarketplaceIdentity | null = null,
  loading = false,
  lang: 'ar' | 'en' = 'en',
) {
  render(
    <LanguageProvider fallback={lang}>
      <MemoryRouter>
        <LandingFooter user={user} loading={loading} />
      </MemoryRouter>
    </LanguageProvider>,
  );
}

afterEach(() => {
  runtime.nativeRuntime = false;
  vi.unstubAllEnvs();
});

describe('BAmrak landing footer', () => {
  it('offers guest actions in Arabic and keeps the official social and legal destinations', () => {
    renderFooter(null, false, 'ar');
    expect(screen.getByRole('heading', { name: 'راحة البيت تبدأ باتفاق واضح' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'اطلب خدمة منزلية' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'انضم كمهني' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'دخول الموظفين' })).toHaveAttribute('href', '/staff');
    expect(screen.getByRole('link', { name: 'دخول الفريق التقني' })).toHaveAttribute(
      'href',
      '/technical/login',
    );
    const social = within(screen.getByRole('navigation', { name: 'حسابات بأمرك الاجتماعية' }));
    for (const { label, href } of socialProfiles) {
      const link = social.getByRole('link', { name: label });
      expect(link).toHaveAttribute('href', href);
      expect(link).toHaveAttribute('rel', expect.stringContaining('noreferrer'));
    }
    const legal = within(screen.getByRole('navigation', { name: 'المعلومات القانونية والتواصل' }));
    for (const id of LEGAL_PAGE_IDS) {
      expect(legal.getByRole('link', { name: LEGAL_PAGE_TITLES[id].ar })).toHaveAttribute(
        'href',
        '/legal/' + id,
      );
    }
  });

  it.each<{ reason: string; user: MarketplaceIdentity | null; loading?: boolean }>([
    { reason: 'restoring a guest session', user: null, loading: true },
    { reason: 'restoring a known account', user: professional, loading: true },
    {
      reason: 'a revoked customer',
      user: { status: 'ACTIVE', roles: ['customer'], customerRoleRevoked: true },
    },
    { reason: 'a suspended professional', user: { ...professional, status: 'SUSPENDED' } },
    { reason: 'a dedicated staff session', user: { status: 'ACTIVE', roles: ['support_agent'] } },
    { reason: 'a dedicated technical session', user: { status: 'ACTIVE', roles: ['technical'] } },
  ])('hides marketplace actions for $reason', ({ user, loading = false }) => {
    renderFooter(user, loading);
    expect(screen.queryByRole('button', { name: 'Request a home service' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Join as a pro' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Professional area' })).toBeNull();
    expect(footerAccess(user, loading).support).toBeNull();
  });

  it.each([false, true])(
    'preserves professional access when customer revocation is %s',
    (revoked) => {
      const user = { ...professional, customerRoleRevoked: revoked };
      renderFooter(user);
      expect(screen.getByRole('link', { name: 'Professional area' })).toHaveAttribute(
        'href',
        '/provider',
      );
      expect(screen.queryByRole('button', { name: 'Join as a pro' })).toBeNull();
      const request = screen.queryByRole('button', { name: 'Request a home service' });
      if (revoked) expect(request).toBeNull();
      else expect(request).toBeVisible();
      expect(footerAccess(user, false)).toMatchObject({
        support: revoked ? '/provider/support' : '/home/support',
        storeRole: revoked ? 'provider' : 'seeker',
      });
    },
  );

  it('only links explicitly configured public contacts with a valid format', () => {
    vi.stubEnv('VITE_BAMRAK_PUBLIC_EMAIL', ' help@example.com ');
    vi.stubEnv('VITE_BAMRAK_PUBLIC_WHATSAPP', ' +12025550119 ');
    renderFooter();
    expect(screen.getByRole('link', { name: 'help@example.com' })).toHaveAttribute(
      'href',
      'mailto:help@example.com',
    );
    expect(screen.getByRole('link', { name: '+12025550119' })).toHaveAttribute(
      'href',
      'https://wa.me/12025550119',
    );
  });

  it.each([
    ['', ''],
    ['help@example.com?subject=test', '+12025550119?text=test'],
  ])('keeps Help available without exposing missing or malformed contacts (%s)', (email, phone) => {
    vi.stubEnv('VITE_BAMRAK_PUBLIC_EMAIL', email);
    vi.stubEnv('VITE_BAMRAK_PUBLIC_WHATSAPP', phone);
    renderFooter();
    expect(document.querySelector('a[href^="mailto:"], a[href^="https://wa.me/"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Help and support' })).toBeVisible();
  });

  it.each([
    {
      ios: apple,
      android: play.replace('client', 'other'),
      listing: /App Store/,
      fallback: /Google Play/,
      url: apple,
    },
    { ios: '', android: play, listing: /Google Play/, fallback: /App Store/, url: play },
  ])(
    'links to $listing while offering web options for $fallback',
    ({ ios, android, listing, fallback, url }) => {
      vi.stubEnv('VITE_BAMRAK_IOS_URL', ios);
      vi.stubEnv('VITE_BAMRAK_ANDROID_URL', android);
      renderFooter();
      expect(screen.getByRole('link', { name: listing })).toHaveAttribute('href', url);
      expect(screen.queryByRole('link', { name: fallback })).toBeNull();
      expect(screen.getByRole('button', { name: fallback })).toHaveAttribute(
        'aria-haspopup',
        'dialog',
      );
      expect(screen.getByRole('link', { name: 'Use the web app' })).toHaveAttribute(
        'href',
        '#apps',
      );
    },
  );

  it('omits web-only entry points even when both store URLs are configured in the installed app', () => {
    runtime.nativeRuntime = true;
    vi.stubEnv('VITE_BAMRAK_IOS_URL', apple);
    vi.stubEnv('VITE_BAMRAK_ANDROID_URL', play);
    renderFooter();
    expect(screen.queryByRole('heading', { name: 'BAmrak app' })).toBeNull();
    expect(
      screen.queryByRole('link', {
        name: /App Store|Google Play|Administration|Staff sign-in|Technical team sign-in/,
      }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /App Store|Google Play|QR/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Professional benefits' })).toHaveAttribute(
      'href',
      '/explore/pro',
    );
  });
});
