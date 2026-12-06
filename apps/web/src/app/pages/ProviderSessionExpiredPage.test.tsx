import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ProviderSessionExpiredPage } from './ProviderSessionExpiredPage';

function Destination() {
  const location = useLocation();
  return (
    <>
      <output data-testid="destination">{location.pathname}</output>
      <output data-testid="query-target">
        {new URLSearchParams(location.search).get('returnTo')}
      </output>
      <output data-testid="state-target">
        {(location.state as { returnTo?: string } | null)?.returnTo}
      </output>
    </>
  );
}

function open(returnTo?: string, state?: { returnTo: string }) {
  return render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: '/provider/session-expired',
          search: returnTo === undefined ? '' : `?returnTo=${encodeURIComponent(returnTo)}`,
          state,
        },
      ]}
    >
      <LanguageProvider>
        <Routes>
          <Route path="/provider/session-expired" element={<ProviderSessionExpiredPage />} />
          <Route path="*" element={<Destination />} />
        </Routes>
      </LanguageProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => localStorage.setItem('hsm.lang', 'en'));

describe('public provider session recovery', () => {
  it('renders only static recovery without an auth or onboarding provider', () => {
    open('/provider/onboarding/WORK_AREA?from=review#map');
    expect(screen.getByTestId('session-expired')).toHaveTextContent('Your session has expired');
    expect(screen.queryByTestId('hub-task-list')).toBeNull();
    fireEvent.click(screen.getByTestId('session-expired-sign-in'));
    expect(screen.getByTestId('destination')).toHaveTextContent('/login');
    expect(screen.getByTestId('query-target')).toHaveTextContent(
      '/provider/onboarding/WORK_AREA?from=review#map',
    );
    expect(screen.getByTestId('state-target')).toHaveTextContent(
      '/provider/onboarding/WORK_AREA?from=review#map',
    );
  });

  it.each([
    undefined,
    '//other.example/provider/onboarding',
    '/provider/onboarding-other',
    '/admin',
    '/provider/onboarding/../../admin',
    '/provider/onboarding/%2e%2e/%2e%2e/admin',
    '/provider/onboarding/%2f..%2f..%2fadmin',
    '/provider/onboarding/..%2f..%2fadmin',
    '/provider/session-expired',
    '/provider/onboarding/../session-expired',
    '/broken%zz',
  ])('falls back to the onboarding hub for an unsafe or unrelated return target %p', (target) => {
    open(target);
    fireEvent.click(screen.getByTestId('session-expired-sign-in'));
    expect(screen.getByTestId('query-target').textContent).toBe('/provider/onboarding');
    expect(screen.getByTestId('state-target').textContent).toBe('/provider/onboarding');
  });

  it('prefers a valid full state target and keeps a public close destination in Arabic', () => {
    localStorage.setItem('hsm.lang', 'ar');
    open('/provider/onboarding', { returnTo: '/provider/onboarding/PORTFOLIO?from=review#photo' });
    expect(screen.getByTestId('session-expired')).toHaveTextContent('انتهت جلستك');
    fireEvent.click(screen.getByTestId('session-expired-sign-in'));
    expect(screen.getByTestId('query-target').textContent).toBe(
      '/provider/onboarding/PORTFOLIO?from=review#photo',
    );
  });
});
