import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  MoneyPlanVersionWireV1,
  NotificationSummary,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { notificationDestination } from '../../components/notifications/notification-destination';
import { LanguageProvider } from '../../i18n/LanguageContext';
import GuestProvider from '../explore/GuestProvider';
import { AppAccess } from '../landing/AppAccess';
import { ManualPaymentScreen } from '../manual-payments/ManualPaymentScreen';
import { MyPlanScreen } from './MyPlanScreen';
import { StripePlanPurchase } from './StripePlanPurchase';

vi.mock('../../../runtime/environment', () => ({
  nativeRuntime: true,
  runtimeEnvironment: 'mobile-ios',
}));

afterEach(() => {
  cleanup();
  localStorage.removeItem('hsm.lang');
  vi.restoreAllMocks();
});

describe('Native digital plan entry points', () => {
  it.each(['en', 'ar'])(
    'keeps professional discovery usable without web pricing or steering (%s)',
    (lang) => {
      localStorage.setItem('hsm.lang', lang);
      const get = vi.spyOn(api, 'get');
      render(
        <LanguageProvider>
          <QueryClientProvider client={new QueryClient()}>
            <MemoryRouter>
              <AppAccess signedIn={false} />
              <GuestProvider />
            </MemoryRouter>
          </QueryClientProvider>
        </LanguageProvider>,
      );
      expect(screen.getByRole('link', { name: /Useful tools|أدوات مفيدة/ })).toHaveAttribute(
        'href',
        '/tools',
      );
      expect(
        screen.getByRole('link', { name: /Create a professional account|إنشاء حساب مهني/ }),
      ).toHaveAttribute('href', '/signup');
      expect(screen.queryByText(/web|الويب|plans|الباقات/i)).toBeNull();
      expect(get).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['my-plan', <MyPlanScreen key="plans" />],
    ['manual-payments/legacy', <ManualPaymentScreen key="manual" paymentIntentId="legacy" />],
  ] as const)(
    'maps %s and matching notifications to in-app memberships without carrying payment parameters',
    (path, screenElement) => {
      const deepLink = '/provider/' + path + '?payment_intent=legacy';
      const target = notificationDestination({ deepLink } as NotificationSummary, 'provider');
      expect(target).toBe('/provider/annual-plans');
      render(
        <MemoryRouter initialEntries={[deepLink]}>
          <Routes>
            <Route path={'/provider/' + path} element={screenElement} />
            <Route path="/provider/annual-plans" element={<p>Membership</p>} />
          </Routes>
        </MemoryRouter>,
      );
      expect(screen.getByText('Membership')).toBeInTheDocument();
    },
  );

  it('does not open Stripe or persist a browser checkout draft', () => {
    const plan = { id: 'legacy' } as MoneyPlanVersionWireV1;
    const { container } = render(
      <StripePlanPurchase plan={plan} userId="provider" lang="en" country="SA" />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(sessionStorage.getItem('hsm:stripe-purchase:provider:legacy')).toBeNull();
  });
});
