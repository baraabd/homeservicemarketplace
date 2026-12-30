import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { clearIntendedApp, getIntendedApp } from '../../../lib/intended-app';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { LandingFooter } from './LandingFooter';

const runtime = vi.hoisted(() => ({ nativeRuntime: false }));
vi.mock('../../../runtime/environment', () => runtime);

const play = 'https://play.google.com/store/apps/details?id=site.example.shared';
const apple = 'https://apps.apple.com/app/id12345678';

function showFooter() {
  render(
    <LanguageProvider fallback="ar">
      <MemoryRouter>
        <LandingFooter signedIn={false} />
      </MemoryRouter>
    </LanguageProvider>,
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  runtime.nativeRuntime = false;
  clearIntendedApp();
  localStorage.removeItem('hsm.lang');
});

describe('Shared app footer', () => {
  it('links each platform to the shared listing even with conflicting legacy values', () => {
    vi.stubEnv('VITE_APP_ANDROID_URL', play);
    vi.stubEnv('VITE_APP_IOS_URL', apple);
    vi.stubEnv('VITE_PROVIDER_ANDROID_URL', play + '.pro');
    vi.stubEnv('VITE_SEEKER_ANDROID_URL', play + '.customer');
    showFooter();
    expect(screen.getByRole('link', { name: /Google Play/ })).toHaveAttribute('href', play);
    expect(screen.getByRole('link', { name: /App Store/ })).toHaveAttribute('href', apple);
    expect(screen.queryByText('غير متاح حاليًا')).toBeNull();
  });

  it('keeps both symbols without misleading download links when URLs are missing or invalid', () => {
    vi.stubEnv('VITE_APP_ANDROID_URL', apple);
    vi.stubEnv('VITE_APP_IOS_URL', '');
    vi.stubEnv('VITE_SEEKER_IOS_URL', '');
    vi.stubEnv('VITE_PROVIDER_IOS_URL', '');
    showFooter();
    expect(screen.getByText('Google Play')).toBeVisible();
    expect(screen.getByText('App Store')).toBeVisible();
    expect(screen.getAllByText('غير متاح حاليًا')).toHaveLength(2);
    expect(screen.queryByRole('link', { name: /Google Play|App Store/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'اختر دورك' })).toHaveAttribute('href', '#apps');
  });

  it('only reuses matching legacy links on the corresponding platform', () => {
    vi.stubEnv('VITE_APP_ANDROID_URL', '');
    vi.stubEnv('VITE_APP_IOS_URL', '');
    vi.stubEnv('VITE_SEEKER_ANDROID_URL', play);
    vi.stubEnv('VITE_PROVIDER_ANDROID_URL', play);
    vi.stubEnv('VITE_SEEKER_IOS_URL', apple);
    vi.stubEnv('VITE_PROVIDER_IOS_URL', apple + '9');
    showFooter();
    expect(screen.getByRole('link', { name: /Google Play/ })).toHaveAttribute('href', play);
    expect(screen.queryByRole('link', { name: /App Store/ })).toBeNull();
    expect(screen.getByText('غير متاح حاليًا')).toBeVisible();
  });

  it('omits store promotions inside the native app and preserves the selected role', () => {
    runtime.nativeRuntime = true;
    vi.stubEnv('VITE_APP_ANDROID_URL', play);
    vi.stubEnv('VITE_APP_IOS_URL', apple);
    showFooter();
    expect(screen.queryByText(/Google Play|App Store/)).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'عروضي' }));
    expect(getIntendedApp()).toBe('provider');
    fireEvent.click(screen.getByRole('link', { name: 'طلباتي' }));
    expect(getIntendedApp()).toBe('seeker');
  });
});
