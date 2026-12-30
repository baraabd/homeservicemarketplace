import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MoneyPlanVersionWireV1 } from '@homeservicemarketplace/contracts';
import { canUseApplePay } from '../../../runtime/wallet';
import { observeHandledFailures } from '../../../lib/technical/technical-handled';
import { StripePlanPurchase } from './StripePlanPurchase';
import * as requests from './stripe-purchase.api';

vi.mock('../../../runtime/wallet', () => ({ canUseApplePay: vi.fn() }));
const loader = vi.hoisted(() => ({ loadStripe: vi.fn() }));
vi.mock('@stripe/stripe-js/pure', () => loader);
vi.mock('./stripe-purchase.api', async (actual) => ({
  ...(await actual<typeof import('./stripe-purchase.api')>()),
  createStripePurchase: vi.fn(),
  readStripePurchaseIntent: vi.fn(),
  startStripePurchase: vi.fn(),
  resumeStripePurchase: vi.fn(),
  stripePurchaseSession: vi.fn(),
}));

// Component regressions with HTTP and Stripe.js doubles. No external payment,
// real browser, sandbox acceptance or subscription activation is claimed.
const plan = {
  id: 'synthetic-plan',
  planKey: 'Synthetic plan',
  version: 1,
} as MoneyPlanVersionWireV1;
const owner = 'synthetic-owner';
const copy = {
  en: {
    review: 'Review sandbox purchase',
    continue: 'Continue with this amount',
    pay: 'Confirm sandbox payment',
  },
  ar: {
    review: 'مراجعة شراء اختباري',
    continue: 'المتابعة بهذا المبلغ',
    pay: 'تأكيد الدفع الاختباري',
  },
} as const;

function stripeDouble() {
  const handlers = new Map<'ready' | 'loaderror', () => void>();
  const payment = {
    on: vi.fn((event: 'ready' | 'loaderror', handler: () => void) => handlers.set(event, handler)),
    mount: vi.fn(),
    destroy: vi.fn(),
  };
  const elements = { create: vi.fn(() => payment) };
  const stripe = {
    elements: vi.fn(() => elements),
    confirmPayment: vi.fn().mockResolvedValue({}),
  };
  return {
    stripe,
    elements,
    payment,
    emit(event: 'ready' | 'loaderror') {
      act(() => handlers.get(event)?.());
    },
  };
}

async function openPayment(lang: 'en' | 'ar' = 'en') {
  fireEvent.click(screen.getByRole('button', { name: copy[lang].review }));
  fireEvent.click(await screen.findByRole('button', { name: copy[lang].continue }));
  return screen.findByRole('button', { name: copy[lang].pay });
}

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  const intent = {
    id: 'synthetic-intent',
    status: 'PROCESSING',
    total: { amountMinor: '1500', currency: 'XTS' },
  } as Awaited<ReturnType<typeof requests.createStripePurchase>>;
  vi.mocked(requests.createStripePurchase).mockResolvedValue(intent);
  vi.mocked(requests.readStripePurchaseIntent).mockResolvedValue(intent);
  vi.mocked(requests.startStripePurchase).mockResolvedValue({
    resourceId: 'synthetic-attempt',
  } as Awaited<ReturnType<typeof requests.startStripePurchase>>);
  vi.mocked(requests.stripePurchaseSession).mockResolvedValue({
    state: 'AWAITING_PAYMENT',
    publishableKey: 'pk_test_synthetic_component_only',
    clientSecret: 'pi_synthetic_secret_component_only',
  } as Awaited<ReturnType<typeof requests.stripePurchaseSession>>);
});
afterEach(cleanup);

describe('G3 Payment Element readiness and asynchronous lifecycle', () => {
  it.each([
    ['SY', true, 'never'],
    [null, true, 'never'],
    ['SA', false, 'never'],
    ['SA', true, 'auto'],
  ] as const)(
    'restricts Apple Pay for country %s and device readiness %s',
    async (country, ready, availability) => {
      vi.mocked(canUseApplePay).mockReturnValue(ready);
      const gateway = stripeDouble();
      loader.loadStripe.mockResolvedValueOnce(gateway.stripe);
      render(<StripePlanPurchase plan={plan} userId={owner} lang="en" country={country} />);
      await openPayment();
      await waitFor(() =>
        expect(gateway.elements.create).toHaveBeenCalledWith('payment', {
          wallets: { applePay: availability },
        }),
      );
    },
  );

  it.each(['en', 'ar'] as const)(
    'waits for the replacement element after leaving %s and ignores events from the old element',
    async (initialLang) => {
      const first = stripeDouble();
      const next = stripeDouble();
      const nextLang = initialLang === 'en' ? 'ar' : 'en';
      loader.loadStripe.mockResolvedValueOnce(first.stripe).mockResolvedValueOnce(next.stripe);
      const view = render(<StripePlanPurchase plan={plan} userId={owner} lang={initialLang} />);
      const firstPay = await openPayment(initialLang);
      await waitFor(() => expect(first.payment.mount).toHaveBeenCalledTimes(1));
      expect(firstPay).toBeDisabled();
      first.emit('ready');
      expect(firstPay).toBeEnabled();

      view.rerender(<StripePlanPurchase plan={plan} userId={owner} lang={nextLang} />);
      const pay = screen.getByRole('button', { name: copy[nextLang].pay });
      expect(first.payment.destroy).toHaveBeenCalledTimes(1);
      expect(pay).toBeDisabled();
      await waitFor(() => expect(next.payment.mount).toHaveBeenCalledTimes(1));
      first.emit('ready');
      first.emit('loaderror');
      expect(pay).toBeDisabled();
      expect(screen.queryByRole('alert')).toBeNull();
      fireEvent.click(pay);
      expect(next.stripe.confirmPayment).not.toHaveBeenCalled();

      next.emit('ready');
      expect(pay).toBeEnabled();
      vi.mocked(requests.stripePurchaseSession).mockResolvedValue({
        state: 'PROCESSING',
        clientSecret: null,
        publishableKey: null,
      } as Awaited<ReturnType<typeof requests.stripePurchaseSession>>);
      fireEvent.click(pay);
      await waitFor(() => expect(next.stripe.confirmPayment).toHaveBeenCalledTimes(1));
      expect(next.stripe.confirmPayment).toHaveBeenCalledWith(
        expect.objectContaining({ elements: next.elements, redirect: 'if_required' }),
      );
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: copy[nextLang].pay })).toBeNull(),
      );
      expect(first.stripe.confirmPayment).not.toHaveBeenCalled();
      expect(requests.createStripePurchase).toHaveBeenCalledTimes(1);
      expect(requests.startStripePurchase).toHaveBeenCalledTimes(1);
      expect(requests.stripePurchaseSession).toHaveBeenLastCalledWith('synthetic-attempt');
      expect(
        screen.queryByRole('button', { name: /Start a new purchase|بدء عملية شراء جديدة/u }),
      ).toBeNull();
      expect(screen.queryByText(/confirmed by the server|أكد الخادم الدفع/u)).toBeNull();
    },
  );

  it('disables confirmation after a load error and recovers the same attempt through status', async () => {
    const first = stripeDouble();
    const recovered = stripeDouble();
    loader.loadStripe.mockResolvedValueOnce(first.stripe).mockResolvedValueOnce(recovered.stripe);
    render(<StripePlanPurchase plan={plan} userId={owner} lang="en" />);
    const pay = await openPayment();
    await waitFor(() => expect(first.payment.mount).toHaveBeenCalledTimes(1));
    first.emit('ready');
    expect(pay).toBeEnabled();
    first.emit('loaderror');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(pay).toBeDisabled();
    fireEvent.click(pay);
    expect(first.stripe.confirmPayment).not.toHaveBeenCalled();

    vi.mocked(requests.stripePurchaseSession).mockResolvedValue({
      state: 'AWAITING_PAYMENT',
      publishableKey: 'pk_test_synthetic_component_only',
      clientSecret: 'pi_synthetic_secret_component_only',
    } as Awaited<ReturnType<typeof requests.stripePurchaseSession>>);
    fireEvent.click(screen.getByRole('button', { name: 'Check payment status' }));
    await waitFor(() => expect(recovered.payment.mount).toHaveBeenCalledTimes(1));
    expect(pay).toBeDisabled();
    expect(first.payment.destroy).toHaveBeenCalledTimes(1);
    recovered.emit('ready');
    expect(pay).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(requests.createStripePurchase).toHaveBeenCalledTimes(1);
    expect(requests.startStripePurchase).toHaveBeenCalledTimes(1);
    expect(requests.stripePurchaseSession).toHaveBeenLastCalledWith('synthetic-attempt');
  });

  it.each(['null', 'rejected'] as const)(
    'reports an unavailable SDK (%s) without enabling payment',
    async (result) => {
      if (result === 'null') loader.loadStripe.mockResolvedValue(null);
      else loader.loadStripe.mockRejectedValue(new Error('synthetic SDK load failure'));
      render(<StripePlanPurchase plan={plan} userId={owner} lang="en" />);
      const pay = await openPayment();
      expect(await screen.findByRole('alert')).toHaveTextContent('Payment is unavailable');
      expect(pay).toBeDisabled();
      expect(screen.queryByText('synthetic SDK load failure')).toBeNull();
      expect(requests.createStripePurchase).toHaveBeenCalledTimes(1);
      expect(requests.startStripePurchase).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(/confirmed by the server/u)).toBeNull();
    },
  );

  it.each([
    ['card_error', 0],
    ['validation_error', 0],
    ['api_connection_error', 1],
  ] as const)('reports only technical payment errors (%s)', async (type, reports) => {
    const observer = vi.fn();
    const detach = observeHandledFailures(observer);
    try {
      const current = stripeDouble();
      loader.loadStripe.mockResolvedValue(current.stripe);
      current.stripe.confirmPayment.mockResolvedValue({ error: { type, message: 'private' } });
      render(<StripePlanPurchase plan={plan} userId={owner} lang="en" />);
      const pay = await openPayment();
      await waitFor(() => expect(current.payment.mount).toHaveBeenCalledTimes(1));
      current.emit('ready');
      fireEvent.click(pay);
      expect(await screen.findByRole('alert')).toHaveTextContent('Payment is unavailable');
      expect(observer).toHaveBeenCalledTimes(reports);
      expect(JSON.stringify(observer.mock.calls)).not.toMatch(/private|synthetic/u);
    } finally {
      detach();
    }
  });

  it('does not mount an obsolete SDK response after a language change', async () => {
    const first = stripeDouble();
    const next = stripeDouble();
    let resolveFirst!: (stripe: typeof first.stripe) => void;
    loader.loadStripe
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(next.stripe);
    const view = render(<StripePlanPurchase plan={plan} userId={owner} lang="en" />);
    await openPayment();
    await waitFor(() => expect(loader.loadStripe).toHaveBeenCalledTimes(1));
    view.rerender(<StripePlanPurchase plan={plan} userId={owner} lang="ar" />);
    await waitFor(() => expect(next.payment.mount).toHaveBeenCalledTimes(1));
    await act(async () => {
      resolveFirst(first.stripe);
    });
    expect(first.stripe.elements).not.toHaveBeenCalled();
    expect(first.payment.mount).not.toHaveBeenCalled();
    const pay = screen.getByRole('button', { name: copy.ar.pay });
    expect(pay).toBeDisabled();
    next.emit('ready');
    expect(pay).toBeEnabled();
    expect(first.stripe.confirmPayment).not.toHaveBeenCalled();
    expect(next.stripe.confirmPayment).not.toHaveBeenCalled();
  });
});
