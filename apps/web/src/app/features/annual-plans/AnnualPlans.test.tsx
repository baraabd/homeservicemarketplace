import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import type {
  AnnualPaymentMethod,
  AnnualPlan,
  ShamCashConfig,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { AdminPlanBuilderScreen } from './AdminPlanBuilderScreen';
import { changedFields } from './audit';
import * as walletImages from './shamcash-wallet';
import { bamrakWallet } from './shamcash-preset';
import { PlanCheckoutShamCashScreen } from './PlanCheckoutShamCashScreen';
import type { Payments, Proof } from './annual-plans.api';

const identity = vi.hoisted(() => ({ id: 'person-1', roles: ['provider'] }));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => ({ user: identity }) }));

const admin = '/v1/admin/annual-plans';
const catalog = '/v1/me/provider/annual-plans';
const payments = '/v1/me/annual-plans/payments';
const basic: AnnualPlan = {
  code: 'basic',
  version: 1,
  isActive: true,
  nameAr: 'المجانية',
  nameEn: 'Free',
  annualPriceSyp: 0,
  serviceCommissionSyp: 0,
  maxSpecialties: 1,
  specialtyApprovalMode: 'admin_low_priority',
  aiConfidenceThreshold: 0.9,
  mapDelayMinutes: 15,
  maxRadiusKm: 3,
  directoryTier: 'none',
  directBookingEnabled: false,
  maxConcurrentActiveJobs: 1,
  maxScheduledJobs: 0,
  allowScheduledQueueWhenBusy: false,
  priorityBidPlacement: false,
  autoCloseHours: 24,
  priorityAlerts: false,
  maxPortfolioItems: 5,
  qrCardEnabled: false,
};
const silver: AnnualPlan = {
  ...basic,
  code: 'pro',
  version: 3,
  nameEn: 'Silver',
  nameAr: 'الفضية',
  annualPriceSyp: 1_000_000,
  maxSpecialties: 3,
  maxConcurrentActiveJobs: 3,
  specialtyApprovalMode: 'ai_auto',
  mapDelayMinutes: 0,
  maxRadiusKm: 10,
  maxScheduledJobs: 1,
  allowScheduledQueueWhenBusy: true,
  directoryTier: 'certified_craftsman',
};
const gold: AnnualPlan = {
  ...silver,
  code: 'pro_plus',
  nameEn: 'Gold',
  nameAr: 'الذهبية',
  annualPriceSyp: 1_500_000,
  directBookingEnabled: true,
};
const business: AnnualPlan = {
  ...gold,
  code: 'business',
  nameEn: 'Workshops',
  nameAr: 'الورش',
  annualPriceSyp: 1_800_000,
  isActive: false,
};
const plans = [basic, silver, gold];
const shamCash: ShamCashConfig = {
  version: 5,
  enabled: true,
  recipientLabel: 'Workshop',
  qrImageUrl: 'https://example.test/qr.png',
  instructionsAr: 'امسح الرمز',
  instructionsEn: 'Scan here',
};
const account: Payments = {
  paymentMode: 'LIVE',
  scannerReady: true,
  current: null,
  next: null,
  proofs: [],
};
const manualAccount: Payments = {
  ...account,
  paymentMode: 'SANDBOX',
  scannerReady: false,
  manualReviewEnabled: true,
};
const proof: Proof = {
  id: 'proof-1',
  providerName: 'Omar',
  recipient: 'Workshop',
  planCode: 'pro',
  planVersion: 3,
  amountSyp: 1_000_000,
  transactionRef: 'ABC-001',
  adminNote: null,
  status: 'pending_review',
  createdAt: '2026-12-01T10:00:00Z',
  reviewedAt: null,
  settlementRecorded: false,
  canApprove: false,
};
const current = {
  subscriptionId: 'sub-1',
  startsAt: '2026-12-01T10:00:00Z',
  expiresAt: '2027-12-01T10:00:00Z',
  planCode: gold.code,
};
let mock: MockAdapter;
let client: QueryClient;
beforeEach(() => {
  identity.roles = ['provider'];
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  mock = new MockAdapter(api);
  mock.onGet(catalog).reply(200, { plans, current: basic, shamCash });
  mock.onGet(payments).reply(200, account);
  mock.onGet(admin).reply(200, { plans: [...plans, business], shamCash, history: [] });
  mock.onGet(admin + '/payments').reply(200, { proofs: [] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
  client.clear();
  mock.restore();
  vi.restoreAllMocks();
});
function mount(isAdmin = false) {
  if (isAdmin) identity.roles = ['admin'];
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <LanguageProvider>
          {isAdmin ? <AdminPlanBuilderScreen /> : <PlanCheckoutShamCashScreen />}
        </LanguageProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('Annual plan management', () => {
  it('omits historical prices and rates in other currencies without relabeling them', () => {
    const historical = { ...shamCash, sypPerUsd: 200, annualPriceUsd: 80 };
    expect(changedFields(shamCash, historical, 'ar')).toEqual([]);
  });
  it('localizes audit field names and values while keeping QR bytes out of the history', () => {
    expect(
      changedFields(silver, { ...silver, annualPriceSyp: 950_000, isActive: false }, 'ar'),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'متاحة للاشتراك', previous: 'نعم', next: 'لا' }),
        expect.objectContaining({
          label: 'السعر السنوي',
          previous: '1,000,000 ليرة سورية',
          next: '950,000 ليرة سورية',
        }),
      ]),
    );
    expect(
      changedFields(shamCash, { ...shamCash, qrImageUrl: 'data:image/png;base64,private' }, 'ar'),
    ).toEqual([
      { key: 'qrImageUrl', label: 'صورة رمز التحويل', previous: 'صورة QR', next: 'صورة QR' },
    ]);
  });
  it('previews prices, guards the reason and submits the selected version without changing the commission', async () => {
    mock.onPut(admin + '/pro').reply(200, { ...silver, version: 4, annualPriceSyp: 1_250_000 });
    mount(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Silver' }));
    const price = screen.getByLabelText('Annual price in SYP');
    fireEvent.change(price, { target: { value: '1250000' } });
    expect(screen.getByText('1,250,000 SYP')).toBeVisible();
    const save = screen.getByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason for change'), {
      target: { value: 'New offer' },
    });
    expect(save).toBeEnabled();
    for (const invalid of ['0', '1250000.5', '1000000001']) {
      fireEvent.change(price, { target: { value: invalid } });
      expect(save).toBeDisabled();
    }
    fireEvent.change(price, { target: { value: '1250000' } });
    fireEvent.submit(save.closest('form')!);
    await screen.findByText('Changes saved and new version recorded.');
    expect(JSON.parse(mock.history.put[0].data)).toEqual({
      plan: { ...silver, annualPriceSyp: 1_250_000 },
      reason: 'New offer',
    });
  });
  it('locks the free price, exposes disabled plans and preserves edits when a stale version is refused', async () => {
    mock.onPut(admin + '/basic').reply(409, {});
    mount(true);
    await screen.findByText(/Closed to new subscriptions/);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Free' }));
    expect(screen.getByLabelText('Annual price in SYP')).toBeDisabled();
    expect(screen.getByLabelText('Open for subscription')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason for change'), { target: { value: 'Trial' } });
    fireEvent.change(screen.getByLabelText('Radius in km'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText(/Details changed/);
    expect(screen.getByLabelText('Radius in km')).toHaveValue(5);
  });
  it('offers the current admin wallet only after its QR loads and handles clipboard denial', async () => {
    const code = 'a1'.repeat(16);
    mock.onGet(admin).reply(200, {
      plans,
      shamCash: { ...shamCash, recipientLabel: code },
      history: [],
    });
    vi.spyOn(walletImages, 'readWalletCode').mockResolvedValue(code);
    mount(true);
    await screen.findByRole('button', { name: 'Edit Gold' });
    fireEvent.click(screen.getByRole('button', { name: 'ShamCash' }));
    expect(screen.queryByRole('link', { name: /WhatsApp/ })).toBeNull();
    fireEvent.load(screen.getByAltText('ShamCash transfer QR code'));
    expect(await screen.findByText(code)).toHaveAttribute('dir', 'ltr');
    const copy = screen.getByRole('button', { name: 'Copy code' });
    expect(copy).toHaveAttribute('type', 'button');
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Denied'));
    fireEvent.click(copy);
    await screen.findByText(/Select the code above/);
    expect(write).toHaveBeenCalledWith(code);
    expect(screen.queryByText('Code copied')).toBeNull();
    fireEvent.error(screen.getByAltText('ShamCash transfer QR code'));
    expect(screen.queryByRole('link', { name: /WhatsApp/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy code' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Recipient name or account number'), {
      target: { value: 'Other merchant' },
    });
    expect(screen.getByLabelText('Or HTTPS URL for the QR image')).toHaveValue('');
    expect(mock.history.put).toHaveLength(0);
  });

  it('stages the preset without publishing or enabling transfers until the admin approves', async () => {
    const currentGateway = { ...shamCash, enabled: false };
    mock.onGet(admin).reply(200, { plans, shamCash: currentGateway, history: [] });
    mock.onPut(admin + '/shamcash').reply(200, { ...currentGateway, ...bamrakWallet, version: 6 });
    vi.spyOn(walletImages, 'readWalletCode').mockResolvedValue(bamrakWallet.recipientLabel);
    mount(true);
    await screen.findByRole('button', { name: 'Edit Gold' });
    fireEvent.click(screen.getByRole('button', { name: 'ShamCash' }));
    const preview = screen.getByRole('button', { name: 'Preview BAmrak QR' });
    const recipient = screen.getByLabelText('Recipient name or account number');
    expect(recipient).toHaveValue(shamCash.recipientLabel);
    fireEvent.click(preview);
    expect(recipient).toHaveValue(bamrakWallet.recipientLabel);
    const qr = screen.getByAltText('ShamCash transfer QR code');
    expect(qr).toHaveAttribute('src', bamrakWallet.qrImageUrl);
    const confirm = screen.getByRole('checkbox', { name: /I verified the recipient/ });
    expect(confirm).toBeDisabled();
    fireEvent.load(qr);
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Reason for change'), {
      target: { value: 'Reviewed receiver' },
    });
    const save = screen.getByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();
    fireEvent.submit(save.closest('form')!);
    expect(mock.history.put).toHaveLength(0);
    fireEvent.click(confirm);
    expect(mock.history.put).toHaveLength(0);
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await screen.findByText('Changes saved and new version recorded.');
    expect(mock.history.put).toHaveLength(1);
    expect(JSON.parse(mock.history.put[0].data)).toEqual({
      config: { ...currentGateway, ...bamrakWallet },
      reason: 'Reviewed receiver',
    });
  });

  it('validates QR rendering before publishing a versioned gateway', async () => {
    mock.onPut(admin + '/shamcash').reply(200, { ...shamCash, version: 6 });
    mount(true);
    await screen.findByRole('button', { name: 'Edit Gold' });
    fireEvent.click(screen.getByRole('button', { name: 'ShamCash' }));
    fireEvent.change(screen.getByLabelText('Reason for change'), {
      target: { value: 'Clarify instructions' },
    });
    expect(screen.queryByLabelText(/exchange rate|per USD/i)).toBeNull();
    fireEvent.change(screen.getByLabelText('English instructions'), {
      target: { value: 'Transfer in SYP' },
    });
    const save = screen.getByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();
    fireEvent.load(screen.getByAltText('ShamCash transfer QR code'));
    const arabic = screen.getByLabelText('Arabic instructions');
    fireEvent.change(arabic, { target: { value: 'حوّل 80 دولارًا' } });
    expect(save).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('instructions in SYP only');
    fireEvent.change(arabic, { target: { value: shamCash.instructionsAr } });
    fireEvent.click(save);
    await screen.findByText('Changes saved and new version recorded.');
    expect(JSON.parse(mock.history.put[0].data)).toEqual({
      config: { ...shamCash, instructionsEn: 'Transfer in SYP' },
      reason: 'Clarify instructions',
    });
  });
  it.each(['settle', 'approve', 'reject'] as const)(
    'requires a private receipt inspection before %s',
    async (action) => {
      const recorded = action === 'approve';
      const endpoint = admin + '/payments/proof-1';
      const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:annual-receipt');
      const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      mock
        .onGet(admin + '/payments')
        .reply(200, { proofs: [{ ...proof, settlementRecorded: recorded, canApprove: recorded }] });
      mock.onGet(endpoint + '/receipt').reply(200, new Blob(['png'], { type: 'image/png' }));
      mock.onPost(endpoint + (action === 'settle' ? '/settlement' : '/decision')).reply(200, {});
      mount(true);
      fireEvent.click(await screen.findByRole('button', { name: /Receipts/ }));
      fireEvent.click(await screen.findByRole('button', { name: 'Inspect receipt' }));
      const image = await screen.findByAltText('ShamCash transfer receipt');
      expect(create).toHaveBeenCalledOnce();
      const reject = screen.getByRole('checkbox', { name: /Reject this receipt/ });
      expect(reject).toBeDisabled();
      fireEvent.load(image);
      if (action === 'reject') {
        fireEvent.click(reject);
        const submit = screen.getByRole('button', { name: 'Confirm rejection' });
        expect(submit).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Reason shown to the provider'), {
          target: { value: 'Blurry receipt' },
        });
        fireEvent.click(submit);
      } else {
        fireEvent.click(screen.getByRole('checkbox', { name: /I checked the receipt/ }));
        if (action === 'settle') {
          fireEvent.change(screen.getByLabelText('Incoming transfer reference'), {
            target: { value: proof.transactionRef },
          });
          fireEvent.change(screen.getByLabelText('Amount received in SYP'), {
            target: { value: '1000000' },
          });
        }
        const submit = screen.getByRole('button', {
          name:
            action === 'settle' ? 'Record received transfer' : 'Approve payment and grant period',
        });
        expect(submit).toBeEnabled();
        fireEvent.submit(submit.closest('form')!);
      }
      await screen.findByText('Review action recorded.');
      expect(JSON.parse(mock.history.post[0].data)).toEqual(
        action === 'settle'
          ? { transactionRef: proof.transactionRef, amountSyp: 1_000_000 }
          : { decision: action, adminNote: action === 'reject' ? 'Blurry receipt' : '' },
      );
      expect(revoke).toHaveBeenCalledWith('blob:annual-receipt');
    },
  );
  it('does not allow the administrator who recorded funds to approve the same receipt', async () => {
    mock
      .onGet(admin + '/payments')
      .reply(200, { proofs: [{ ...proof, settlementRecorded: true }] });
    mock
      .onGet(admin + '/payments/proof-1/receipt')
      .reply(200, new Blob(['png'], { type: 'image/png' }));
    mount(true);
    await screen.findByRole('button', { name: 'Edit Gold' });
    fireEvent.click(screen.getByRole('button', { name: /Receipts/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Inspect receipt' }));
    expect(await screen.findByText(/A second administrator must approve/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Approve payment/ })).toBeNull();
    expect(mock.history.post).toHaveLength(0);
  });
});

describe('Provider annual checkout', () => {
  it('renders the Arabic catalog, sends only versioned terms and an image, and waits for review', async () => {
    localStorage.setItem('hsm.lang', 'ar');
    mock.onPost(payments).reply(() => {
      mock.onGet(payments).reply(200, { ...account, proofs: [proof] });
      return [201, { id: proof.id, status: proof.status }];
    });
    mount();
    const upgrade = await screen.findByRole('button', { name: 'ترقية إلى الفضية' });
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByText('عمولة الخدمات: 0 ليرة سورية')).toBeVisible();
    expect(screen.queryByText('الورش')).toBeNull();
    const chatBenefits = screen.getAllByText('محادثة العميل');
    expect(chatBenefits.map((label) => label.nextElementSibling?.textContent)).toEqual([
      'الردّ فقط',
      'قبل العرض وبعده',
      'قبل العرض وبعده',
    ]);
    fireEvent.click(upgrade);
    expect(screen.getAllByText('1,000,000 ليرة سورية')).toHaveLength(2);
    expect(screen.queryByText(/تقريبًا|دولار|USD|\$/)).toBeNull();
    expect(screen.getByAltText('رمز التحويل عبر شام كاش')).toHaveAttribute(
      'src',
      shamCash.qrImageUrl,
    );
    const submit = screen.getByRole('button', { name: 'إرسال الإيصال للمراجعة' });
    fireEvent.change(screen.getByLabelText('مرجع التحويل'), { target: { value: 'ABC-001' } });
    fireEvent.click(screen.getByRole('checkbox'));
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/صورة الإيصال/), {
      target: { files: [new File(['png'], 'proof.png', { type: 'image/png' })] },
    });
    expect(submit).toBeEnabled();
    // The test DOM keeps an empty native file path for a simulated FileList.
    fireEvent.submit(submit.closest('form')!);
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    const data = mock.history.post[0].data as FormData;
    expect(data.get('planCode')).toBe('pro');
    expect(data.get('planVersion')).toBe('3');
    expect(data.get('gatewayVersion')).toBe('5');
    expect(data.get('amountSyp')).toBeNull();
    expect(data.get('transactionRef')).toBe('ABC-001');
    expect((data.get('receipt') as File).name).toBe('proof.png');
    expect(await screen.findByRole('button', { name: 'ترقية إلى الفضية' })).toBeDisabled();
    expect(screen.getAllByText('قيد المراجعة').length).toBeGreaterThan(0);
    mock.onGet(payments).reply(200, {
      ...account,
      proofs: [{ ...proof, status: 'rejected', adminNote: 'صورة غير واضحة' }],
    });
    const refresh = screen.getByRole('button', { name: 'تحديث' });
    await waitFor(() => expect(refresh).toBeEnabled());
    fireEvent.click(refresh);
    expect(await screen.findByText(/رُفض الإيصال. يمكنك/)).toHaveTextContent('صورة غير واضحة');
    expect(screen.getByRole('button', { name: 'ترقية إلى الفضية' })).toBeEnabled();
  });
  it('warns administrators when editing a disabled gateway without preventing configuration', async () => {
    mock.onGet(admin).reply(200, { paymentMode: 'DISABLED', plans, shamCash, history: [] });
    mount(true);
    await screen.findByText(/Live collection is off/);
    fireEvent.click(screen.getByRole('button', { name: 'ShamCash' }));
    expect(screen.getByLabelText('Recipient name or account number')).toBeEnabled();
  });
  it('warns before entering sandbox checkout, then requests only a test receipt', async () => {
    mock.onGet(payments).reply(200, { ...account, paymentMode: 'SANDBOX' });
    mount();
    await screen.findByText(/Test environment. Do not send real funds/);
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade to Silver' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Use a sample receipt only');
    expect(
      screen.getByRole('checkbox', { name: /sample receipt without sending money/ }),
    ).toBeVisible();
  });
  it.each(['DISABLED', undefined])(
    'blocks transfers without an explicit enabled payment mode (%s)',
    async (paymentMode) => {
      mock.onGet(payments).reply(200, { ...account, paymentMode });
      mount();
      expect(await screen.findByRole('button', { name: 'Upgrade to Gold' })).toBeDisabled();
      expect(screen.getByText(/Do not send funds/)).toBeVisible();
    },
  );
  it('blocks transfers and conceals the QR when scanning and manual review are unavailable', async () => {
    mock.onGet(payments).reply(200, { ...account, scannerReady: false });
    mount();
    expect(await screen.findByRole('button', { name: 'Upgrade to Gold' })).toBeDisabled();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText(/Do not send funds/)).toBeVisible();
  });
  it.each(['Switch to Silver', 'Switch to Free'])(
    'locks an open %s checkout and all plan changes when a pending transfer is outside this environment',
    async (label) => {
      mock.onGet(catalog).reply(200, { plans, current: gold, shamCash });
      mock.onGet(payments).reply(200, { ...account, current });
      mount();
      fireEvent.click(await screen.findByRole('button', { name: label }));
      expect(screen.getByRole('checkbox')).toBeVisible();
      mock.onGet(payments).reply(200, { ...account, current, blockedByOtherEnvironment: true });
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/Contact support/);
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(screen.queryByAltText('ShamCash transfer QR code')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Back to plans' }));
      expect(screen.getByRole('alert')).toHaveTextContent(/before changing plans or sending money/);
      for (const name of ['Switch to Free', 'Switch to Silver', 'Renew Gold']) {
        expect(screen.getByRole('button', { name })).toBeDisabled();
      }
      expect(mock.history.post).toHaveLength(0);
    },
  );
  it('handles a payment hold reported during submission without allowing immediate retries', async () => {
    mock.onGet(catalog).reply(200, { plans, current: gold, shamCash });
    mock.onGet(payments).reply(200, { ...account, current });
    mock.onPost('/v1/me/annual-plans/basic').reply(409, {
      error: { details: { reason: 'PENDING_OTHER_ENVIRONMENT' } },
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Switch to Free' }));
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to free now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Contact support/);
    expect(screen.getByRole('button', { name: 'Switch to Free' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Switch to Silver' })).toBeDisabled();
    expect(mock.history.post).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Switch to Free' })).toBeEnabled(),
    );
  });
  it('distinguishes paid downgrade at expiry from an explicitly confirmed immediate return to free', async () => {
    mock.onGet(catalog).reply(200, { plans, current: gold, shamCash });
    mock.onGet(payments).reply(200, { ...account, current });
    mock.onPost('/v1/me/annual-plans/basic').reply(() => {
      mock.onGet(catalog).reply(200, { plans, current: basic, shamCash });
      mock.onGet(payments).reply(200, account);
      return [200, { planCode: 'basic' }];
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Switch to Silver' }));
    expect(screen.getByText(/new year starts when this period ends/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Back to plans' }));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Free' }));
    const switchNow = screen.getByRole('button', { name: 'Switch to free now' });
    expect(switchNow).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(switchNow);
    await screen.findByText('The free plan is active.');
    expect(JSON.parse(mock.history.post[0].data)).toEqual({ subscriptionId: 'sub-1' });
  });
  it('makes no billing requests for a customer', () => {
    identity.roles = ['customer'];
    mount();
    expect(screen.getByRole('alert')).toHaveTextContent('A provider account is required.');
    expect(mock.history.get).toHaveLength(0);
  });
});

describe('Provider country payments', () => {
  const mobile: AnnualPaymentMethod = {
    ...shamCash,
    id: 'sy-mobile',
    kind: 'QR',
    countryCode: 'SY',
    nameEn: 'Syriatel Cash',
    nameAr: 'سيرياتيل كاش',
    checkoutUrl: '',
    officeAddress: '',
    officePhotos: [],
  };
  const shamCashMethod: AnnualPaymentMethod = {
    ...mobile,
    id: 'shamcash',
    nameAr: 'شام كاش',
    nameEn: 'ShamCash',
  };
  const bank: AnnualPaymentMethod = {
    ...mobile,
    id: 'sa-transfer',
    countryCode: 'SA',
    kind: 'TRANSFER',
    qrImageUrl: '',
    nameEn: 'Bank transfer',
    nameAr: 'تحويل بنكي',
    instructionsEn: 'Include the reference',
  };
  const paymera: AnnualPaymentMethod = {
    ...mobile,
    id: 'sy-link',
    kind: 'LINK',
    nameEn: 'Paymera',
    nameAr: 'بايميرا',
    checkoutUrl: 'https://payments.example.test/{plan}?syp={amountSyp}',
    qrImageUrl: '',
  };
  const office: AnnualPaymentMethod = {
    ...mobile,
    id: 'sy-office',
    nameEn: 'Aleppo Office',
    nameAr: 'مكتب حلب',
    kind: 'OFFICE',
    qrImageUrl: '',
    officeAddress: 'Test Building 12',
    officePhotos: ['https://example.test/office.png', 'https://example.test/entrance.jpg'],
  };
  function offer(countryCode: string, methods: AnnualPaymentMethod[]) {
    mock.onGet(catalog).reply(200, { plans, current: basic, shamCash, countryCode, methods });
  }
  function attach(camera = false) {
    const input = screen.getByLabelText(camera ? 'Take a photo' : 'Receipt image');
    if (camera) expect(input).toHaveAttribute('capture', 'environment');
    fireEvent.change(input, {
      target: { files: [new File(['jpeg'], 'proof.jpg', { type: 'image/jpeg' })] },
    });
  }

  it('blocks paid upgrades on a hosted foreign or unverified market, including manual review', async () => {
    vi.stubEnv('VITE_API_URL', 'https://api.bamrak.com');
    mock.onGet(payments).reply(200, { ...account, manualReviewEnabled: true });
    offer('SA', [bank]);
    mount();
    expect(await screen.findByText(/Paid subscriptions are available only in Syria/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Upgrade to Silver' })).toBeDisabled();
    expect(screen.queryByText('Bank transfer')).toBeNull();
    expect(mock.history.post).toHaveLength(0);
  });

  it('offers the local SYP method on a hosted Syrian account', async () => {
    vi.stubEnv('VITE_API_URL', 'https://api.bamrak.com');
    offer('SY', [bank, mobile]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Silver' }));
    expect(screen.getByAltText('Syriatel Cash transfer QR code')).toBeVisible();
    expect(screen.queryByText('Bank transfer')).toBeNull();
  });

  it('hides a legacy Apple Pay link in Syria even when the browser supports the wallet', async () => {
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('ApplePaySession', { canMakePayments: () => true });
    try {
      offer('SY', [{ ...paymera, nameEn: 'Apple Pay' }, mobile]);
      mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Silver' }));
      expect(screen.queryByText(/Apple Pay/i)).toBeNull();
      expect(screen.getByAltText('Syriatel Cash transfer QR code')).toBeVisible();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps an open bank transfer draft on scanner failure and shows the persisted review after recovery', async () => {
    offer('SA', [mobile, { ...bank, id: 'off', enabled: false }, bank]);
    mock.onPost(payments).reply(() => {
      mock.onGet(payments).reply(200, {
        ...account,
        proofs: [{ ...proof, methodId: bank.id, manualReview: true }],
      });
      return [201, { id: proof.id, status: proof.status }];
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Silver' }));
    expect(screen.queryByText('Manual receipt review')).toBeNull();
    fireEvent.change(screen.getByLabelText('Transfer reference'), {
      target: { value: proof.transactionRef },
    });
    attach();
    mock.onGet(payments).reply(200, {
      ...account,
      scannerReady: false,
      manualFallbackAvailable: true,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('Manual receipt review')).toBeVisible();
    expect(screen.getAllByRole('radio')).toHaveLength(1);
    expect(screen.getByLabelText('Transfer reference')).toHaveValue(proof.transactionRef);
    expect(screen.getByText('proof.jpg')).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit receipt for review' }));
    expect(await screen.findByText(/We received your receipt for manual review/)).toHaveTextContent(
      /Do not pay again/,
    );
    expect(screen.getByRole('button', { name: 'Upgrade to Silver' })).toBeDisabled();
    expect(mock.history.post).toHaveLength(1);
    const data = mock.history.post[0].data as FormData;
    expect(data.get('methodId')).toBe(bank.id);
    expect(data.has('manualReview')).toBe(false);
  });

  it('honors the ShamCash hold even when other methods have automatic fallback', async () => {
    offer('SY', [shamCashMethod, mobile]);
    mock.onGet(payments).reply(200, {
      ...manualAccount,
      manualReviewBlocked: true,
      manualFallbackAvailable: true,
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Gold' }));
    expect(screen.getByText('Manual receipt review')).toBeVisible();
    expect(screen.getByAltText('Syriatel Cash transfer QR code')).toBeVisible();
    expect(screen.queryByAltText('ShamCash transfer QR code')).toBeNull();
  });

  it('confirms a server-side switch at upload time even when the subsequent refresh fails', async () => {
    offer('SA', [bank]);
    mock.onPost(payments).reply(() => {
      mock.onGet(payments).reply(503);
      return [201, { id: proof.id, status: proof.status, manualReview: true }];
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Silver' }));
    fireEvent.change(screen.getByLabelText('Transfer reference'), {
      target: { value: proof.transactionRef },
    });
    attach();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit receipt for review' }));
    expect(await screen.findByText(/We received your receipt for manual review/)).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent(/Unable to refresh your subscription/);
    expect(screen.queryByRole('button', { name: 'Submit receipt for review' })).toBeNull();
    expect(mock.history.post).toHaveLength(1);
  });

  it('hides even a cached ShamCash destination while preserving history and free cancellation', async () => {
    mock.onGet(catalog).reply(200, {
      plans,
      current: gold,
      shamCash,
      countryCode: 'SY',
      methods: [shamCashMethod],
    });
    mock.onGet(payments).reply(200, {
      ...manualAccount,
      current,
      manualReviewBlocked: true,
      proofs: [{ ...proof, status: 'approved' }],
    });
    mount();
    expect(
      await screen.findByText(/ShamCash receipt review is temporarily unavailable/),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Renew Gold' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Switch to Free' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'My payments and receipts' })).toBeVisible();
    expect(screen.queryByAltText('ShamCash transfer QR code')).toBeNull();
    expect(mock.history.post).toHaveLength(0);
  });

  it('keeps scanned methods available without falling back to ShamCash', async () => {
    offer('SY', [shamCashMethod, mobile]);
    mock
      .onGet(payments)
      .reply(200, { ...manualAccount, scannerReady: true, manualReviewBlocked: true });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Gold' }));
    expect(screen.getByAltText('Syriatel Cash transfer QR code')).toBeVisible();
    expect(screen.queryByAltText('ShamCash transfer QR code')).toBeNull();
  });

  async function submitGold() {
    offer('SY', [shamCashMethod]);
    mock.onGet(payments).reply(200, manualAccount);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Gold' }));
    const submit = screen.getByRole('button', { name: 'Submit receipt for review' });
    attach();
    expect(submit).toHaveAccessibleDescription(
      /Enter a valid reference. Tick the confirmation box/,
    );
    fireEvent.change(screen.getByLabelText('Transfer reference'), {
      target: { value: '7000000123456' },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(submit);
    return screen.findByRole('button', { name: 'Check payment status' });
  }

  it.each([
    { status: 503, reason: 'SHAMCASH_REVIEW_UNAVAILABLE', copy: /temporarily unavailable/ },
    { status: 409, reason: 'ANNUAL_PROOF_MISMATCH', copy: /could not link/ },
  ])(
    'rechecks the account without replaying a receipt after $reason',
    async ({ status, reason, copy }) => {
      mock.onPost(payments).reply(status, { error: { details: { reason } } });
      const check = await submitGold();
      expect(screen.getByRole('alert')).toHaveTextContent(copy);
      expect(screen.queryByAltText('ShamCash transfer QR code')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Submit receipt for review' })).toBeNull();
      mock.onGet(payments).reply(200, { ...manualAccount, manualReviewBlocked: true });
      fireEvent.click(check);
      await screen.findByText(/still unavailable/);
      mock.onGet(payments).reply(200, manualAccount);
      fireEvent.click(check);
      expect(await screen.findByLabelText('Transfer reference')).toHaveValue('7000000123456');
      expect(screen.getByText('proof.jpg')).toBeVisible();
      expect(screen.getByRole('checkbox')).not.toBeChecked();
      expect(screen.getByRole('button', { name: 'Submit receipt for review' })).toBeDisabled();
      expect(screen.queryByAltText('ShamCash transfer QR code')).toBeNull();
      expect(mock.history.post).toHaveLength(1);
    },
  );

  it('retains the draft when the payment status check itself fails', async () => {
    mock.onPost(payments).timeout();
    const check = await submitGold();
    mock.onGet(payments).reply(503);
    fireEvent.click(check);
    await screen.findByText(/Unable to refresh the payment/);
    expect(screen.getByText('proof.jpg')).toBeVisible();
    mock.onGet(payments).reply(200, manualAccount);
    fireEvent.click(check);
    expect(await screen.findByLabelText('Transfer reference')).toHaveValue('7000000123456');
    expect(mock.history.post).toHaveLength(1);
  });

  it('drops the private draft if the provider loses access during recovery', async () => {
    mock.onPost(payments).reply(500);
    const check = await submitGold();
    mock.onGet(payments).reply(403);
    fireEvent.click(check);
    await screen.findByText(/not authorized/);
    expect(screen.queryByText('proof.jpg')).toBeNull();
    expect(screen.queryByText('7000000123456')).toBeNull();
    expect(mock.history.post).toHaveLength(1);
  });

  it('reconciles an uncertain failure with a pending receipt and never repeats the POST', async () => {
    mock.onPost(payments).reply(500);
    const check = await submitGold();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not confirm/);
    mock.onGet(payments).reply(200, { ...manualAccount, proofs: [proof] });
    fireEvent.click(check);
    expect(await screen.findByRole('button', { name: 'Upgrade to Gold' })).toBeDisabled();
    expect(mock.history.post).toHaveLength(1);
  });

  it('copies and shares only the ShamCash code and clears the actions on method change', async () => {
    const code = '0123456789abcdef'.repeat(2);
    vi.spyOn(walletImages, 'readWalletCode').mockResolvedValue(code);
    offer('SY', [
      { ...mobile, recipientLabel: code },
      { ...shamCashMethod, recipientLabel: code },
    ]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Silver' }));
    fireEvent.load(screen.getByAltText('ShamCash transfer QR code'));
    const link = await screen.findByRole('link', { name: 'Share code via WhatsApp' });
    expect(link).toHaveAttribute('href', 'https://wa.me/?text=' + code);
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    await screen.findByText('Code copied');
    expect(write).toHaveBeenCalledWith(code);
    expect(mock.history.post).toHaveLength(0);
    fireEvent.click(screen.getByRole('radio', { name: /Syriatel Cash/ }));
    fireEvent.load(screen.getByAltText('Syriatel Cash transfer QR code'));
    expect(screen.queryByRole('button', { name: 'Copy code' })).toBeNull();
    expect(screen.queryByRole('link', { name: /WhatsApp/ })).toBeNull();
    expect(screen.queryByText('Code copied')).toBeNull();
  });

  it('withholds the QR and actions if the image points to a different wallet', async () => {
    offer('SY', [{ ...shamCashMethod, recipientLabel: 'ab'.repeat(16) }]);
    vi.spyOn(walletImages, 'readWalletCode').mockResolvedValue('cd'.repeat(16));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Silver' }));
    fireEvent.load(screen.getByAltText('ShamCash transfer QR code'));
    await screen.findByText(/Unable to verify that the QR matches/);
    expect(screen.queryByAltText('ShamCash transfer QR code')).toBeNull();
    expect(screen.queryByRole('link', { name: /WhatsApp/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy code' })).toBeNull();
  });

  it('preselects the official ShamCash QR even when the catalog lists another method first', async () => {
    offer('SY', [mobile, shamCashMethod]);
    mock.onGet(payments).reply(200, { ...manualAccount, scannerReady: true });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Silver' }));
    expect(screen.getByRole('radio', { name: /ShamCash/ })).toBeChecked();
    expect(screen.getByAltText('ShamCash transfer QR code')).toHaveAttribute(
      'src',
      shamCash.qrImageUrl,
    );
    expect(screen.queryByAltText('Syriatel Cash transfer QR code')).toBeNull();
  });

  it('allows a simulated upgrade by manual ShamCash only and sends the selected terms once', async () => {
    const simulation = { endsAt: '2035-02-01T12:00:00Z' };
    mock.onGet(catalog).reply(200, {
      plans,
      current: silver,
      countryCode: 'SY',
      simulation,
      shamCash,
      methods: [mobile, shamCashMethod],
    });
    mock.onGet(payments).reply(200, manualAccount);
    mock.onPost(payments).reply(() => {
      mock
        .onGet(payments)
        .reply(200, { ...manualAccount, proofs: [{ ...proof, planCode: gold.code }] });
      return [201, { id: proof.id, status: proof.status }];
    });
    mount();
    const upgrade = await screen.findByRole('button', { name: 'Upgrade to Gold' });
    expect(upgrade).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Renew Silver' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Switch to Free' })).toBeDisabled();
    fireEvent.click(upgrade);
    expect(screen.queryByRole('radio', { name: /Syriatel/ })).toBeNull();
    expect(screen.getByAltText('ShamCash transfer QR code')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Transfer reference'), { target: { value: 'SH-٠١٢٣' } });
    attach();
    fireEvent.click(screen.getByRole('checkbox', { name: /sample receipt/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit receipt for review' }));
    expect(await screen.findByRole('button', { name: 'Upgrade to Gold' })).toBeDisabled();
    expect(mock.history.post).toHaveLength(1);
    const body = mock.history.post[0].data as FormData;
    expect(body.get('methodId')).toBe(shamCashMethod.id);
    expect(body.get('simulationEndsAt')).toBe(simulation.endsAt);
    expect(body.get('planCode')).toBe(gold.code);
    expect(body.get('transactionRef')).toBe('SH-0123');
    expect(body.get('amountSyp')).toBeNull();
    expect(body.get('paidAt')).toBeNull();
  });

  it.each([
    { methods: [] },
    { methods: [mobile] },
    { methods: [{ ...shamCashMethod, qrImageUrl: '' }] },
  ])(
    'does not offer an unconfigured or unrelated destination for manual review %#',
    async ({ methods }) => {
      offer('SY', methods);
      mock.onGet(payments).reply(200, manualAccount);
      mount();
      const upgrade = await screen.findByRole('button', { name: 'Upgrade to Silver' });
      expect(upgrade).toBeEnabled();
      fireEvent.click(upgrade);
      expect(screen.queryByRole('img')).toBeNull();
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it('loads older payments once using the last receipt ID and deduplicates overlapping pages', async () => {
    const newest = Array.from({ length: 50 }, (_, index) => ({
      ...proof,
      id: 'proof-' + index,
      transactionRef: 'TX-' + index,
      status: 'approved',
    }));
    const older = { ...proof, id: 'proof-50', transactionRef: 'TX-50', status: 'approved' };
    mock
      .onGet(payments)
      .reply((req) => [
        200,
        { ...manualAccount, proofs: req.params?.after ? [newest[49], older] : newest },
      ]);
    mount();
    const more = await screen.findByRole('button', { name: /Load older payments/ });
    expect(screen.queryByText(older.transactionRef)).toBeNull();
    expect(mock.history.get.filter((row) => row.url === payments)).toHaveLength(1);
    fireEvent.click(more);
    await screen.findByText(older.transactionRef);
    expect(mock.history.get.filter((row) => row.url === payments).map((row) => row.params)).toEqual(
      [undefined, { after: newest[49].id }],
    );
    expect(screen.getAllByText(newest[49].transactionRef)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Load older payments/ })).toBeNull();
  });

  it('shows remaining days and loads the provider’s own receipt only on demand', async () => {
    const paidAt = '2026-11-30T09:30:00Z';
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const subscription = { ...current, expiresAt };
    const approved: Proof = {
      ...proof,
      methodId: 'shamcash',
      methodNameEn: 'ShamCash',
      methodNameAr: 'شام كاش',
      countryCode: 'SY',
      planCode: gold.code,
      amountSyp: gold.annualPriceSyp,
      paidAt,
      startsAt: current.startsAt,
      expiresAt,
      reviewedAt: current.startsAt,
      settlementRecorded: true,
      status: 'approved',
    };
    const imagePath = payments + '/' + proof.id + '/receipt';
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:private-receipt');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    mock.onGet(catalog).reply(200, { plans, current: gold, shamCash });
    mock
      .onGet(payments)
      .reply(200, { ...manualAccount, current: subscription, proofs: [approved] });
    mock.onGet(imagePath).reply(200, new Blob(['receipt'], { type: 'image/png' }));
    const { unmount } = mount();
    expect((await screen.findByText('Days remaining')).nextElementSibling).toHaveTextContent(/^1$/);
    expect(mock.history.get.some((row) => row.url === imagePath)).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /View receipt/ }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(mock.history.get.filter((row) => row.url === imagePath)).toHaveLength(1);
    expect(screen.getAllByText(proof.transactionRef).length).toBeGreaterThan(0);
    expect(
      screen.getByText('Payment date and time').nextElementSibling?.querySelector('time'),
    ).toHaveAttribute('datetime', paidAt);
    expect(
      screen.getByText('Subscription starts').nextElementSibling?.querySelector('time'),
    ).toHaveAttribute('datetime', current.startsAt);
    unmount();
    expect(revoke).toHaveBeenCalledWith('blob:private-receipt');
  });

  it('only offers enabled methods in the provider country and submits the method version with a camera receipt', async () => {
    offer('SA', [mobile, { ...bank, id: 'off', enabled: false }, bank]);
    mock.onPost(payments).reply(201, {});
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Gold' }));
    expect(screen.getAllByRole('radio')).toHaveLength(1);
    expect(screen.getByRole('radio', { name: /Bank transfer/ })).toBeChecked();
    expect(screen.getByText('Include the reference')).toBeVisible();
    expect(screen.queryByRole('img')).toBeNull();
    fireEvent.change(screen.getByLabelText('Transfer reference'), { target: { value: 'A-٠۹٨' } });
    attach(true);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit receipt for review' }));
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    const data = mock.history.post[0].data as FormData;
    expect(data.get('methodId')).toBe(bank.id);
    expect(data.get('gatewayVersion')).toBe(String(bank.version));
    expect(data.get('transactionRef')).toBe('A-098');
    expect(data.get('countryCode')).toBeNull();
    expect(data.get('amountSyp')).toBeNull();
    expect((data.get('receipt') as File).name).toBe('proof.jpg');
    await screen.findByText(/Receipt submitted/);
  });

  it('clears entered payment details when switching methods and opens the office gallery', async () => {
    offer('SY', [mobile, office, paymera]);
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Silver' }));
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /Syriatel/ }));
    expect(screen.getByAltText('Syriatel Cash transfer QR code')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Transfer reference'), { target: { value: 'ABC' } });
    attach();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('button', { name: 'Submit receipt for review' })).toBeEnabled();
    fireEvent.click(screen.getByRole('radio', { name: /Aleppo Office/ }));
    expect(revoke).toHaveBeenCalledOnce();
    expect(screen.queryByText('proof.jpg')).toBeNull();
    expect(screen.getByLabelText('Office receipt number')).toHaveValue('');
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(screen.getByText(office.officeAddress)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Submit receipt for review' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Open photo 2 of 2' }));
    expect(screen.getByRole('dialog', { name: 'Office photos' })).toBeVisible();
    expect(screen.getByRole('img')).toHaveAttribute('src', office.officePhotos[1]);
  });

  it('requires sandbox confirmation for a hosted payment and binds the plan without exposing the user', async () => {
    offer('SY', [paymera]);
    mock.onGet(payments).reply(200, { ...account, paymentMode: 'SANDBOX' });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Silver' }));
    expect(screen.queryByRole('link', { name: 'Open payment page' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /test destination/ }));
    const link = screen.getByRole('link', { name: 'Open payment page' });
    expect(link).toHaveAttribute('href', 'https://payments.example.test/pro?syp=1000000');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(screen.getByRole('button', { name: 'Submit receipt for review' })).toBeDisabled();
    expect(mock.history.post).toHaveLength(0);
  });

  it.each([
    { methods: [] },
    { methods: [{ ...paymera, checkoutUrl: 'javascript:alert(0)' }] },
    { methods: [{ ...paymera, checkoutUrl: 'https://payments.example.test/?price={amount}' }] },
    { methods: [{ ...mobile, enabled: false }] },
  ])(
    'does not restore the old ShamCash gateway when the current catalog is unavailable %#',
    async ({ methods }) => {
      offer('SY', methods);
      mount();
      expect(await screen.findByRole('button', { name: 'Upgrade to Gold' })).toBeDisabled();
      expect(screen.getByText(/No payment method is available in Syria/)).toBeVisible();
      expect(screen.queryByRole('img')).toBeNull();
    },
  );

  it('stops an in-progress checkout when the method has been edited', async () => {
    offer('SY', [mobile]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Silver' }));
    expect(screen.getByAltText('Syriatel Cash transfer QR code')).toBeVisible();
    offer('SY', [{ ...mobile, version: mobile.version + 1 }]);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/details changed/);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('resubmits a rejected receipt without initiating another payment', async () => {
    offer('SY', [paymera, office]);
    const rejected = {
      ...proof,
      id: 'rejected-1',
      status: 'rejected',
      adminNote: 'Send a clearer image',
      methodId: paymera.id,
      gatewayVersion: paymera.version,
    };
    mock.onGet(payments).reply(200, { ...account, proofs: [rejected] });
    mock.onPost(payments).reply(() => {
      mock.onGet(payments).reply(200, { ...account, proofs: [proof, rejected] });
      return [201, {}];
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Resubmit receipt' }));
    expect(screen.getByText(/Do not pay again/)).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Open payment page' })).toBeNull();
    expect(screen.getByLabelText('Transfer reference')).toHaveValue(proof.transactionRef);
    attach();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit receipt for review' }));
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(mock.history.post[0].data.get('methodId')).toBe(paymera.id);
    expect(await screen.findByRole('button', { name: 'Upgrade to Silver' })).toBeDisabled();
  });

  it('explains why a previous billing subscription prevents an overlapping purchase', async () => {
    offer('SA', [bank]);
    mock.onGet(payments).reply(200, { ...account, legacyMembershipActive: true });
    mount();
    expect(await screen.findByRole('button', { name: 'Upgrade to Gold' })).toBeDisabled();
    expect(screen.getByText(/previous system/)).toBeVisible();
  });
});

describe('Annual plan simulation', () => {
  const base = admin + '/sandbox';
  const provider = { id: 'provider-1', displayName: 'MeBot', city: 'Aleppo' };
  const url = base + '/' + provider.id;
  const simulation = { endsAt: '2035-02-01T12:00:00Z' };
  const view = {
    provider,
    version: 4,
    current: basic,
    history: [],
    simulation: null,
    blocked: false,
  };
  const sandbox = {
    plans: [...plans, business],
    history: [],
    shamCash,
    paymentMode: 'SANDBOX',
    sandboxEnabled: true,
  };
  async function search(data: unknown = view) {
    mock.onGet(admin).reply(200, sandbox);
    mock.onGet(base, { params: { q: 'MeBot' } }).reply(200, { items: [provider] });
    mock.onGet(url).reply(200, data);
    mount(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Test subscriptions' }));
    fireEvent.change(await screen.findByRole('searchbox'), { target: { value: ' MeBot ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.click(await screen.findByRole('button', { name: /MeBot/ }));
    await screen.findByText('Current plan');
  }
  function changeReason(value = 'Compare nearby jobs') {
    fireEvent.change(screen.getByRole('textbox', { name: 'Reason for change' }), {
      target: { value },
    });
  }
  function review() {
    fireEvent.click(screen.getByRole('button', { name: 'Review change' }));
    expect(mock.history.post).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }));
  }
  it.each([{ paymentMode: 'LIVE' }, { sandboxEnabled: false }])(
    'requires explicit sandbox access (%j)',
    async (flags) => {
      mock.onGet(admin).reply(200, { ...sandbox, ...flags });
      mount(true);
      await screen.findByRole('button', { name: 'Edit Silver' });
      expect(screen.queryByRole('button', { name: 'Test subscriptions' })).toBeNull();
      expect(mock.history.get.some((r) => r.url?.startsWith(base))).toBe(false);
    },
  );
  it('previews benefits and submits a versioned grant after a separate review', async () => {
    mock.onPost(url).reply(200, {
      ...view,
      version: 5,
      current: silver,
      simulation,
      history: [
        {
          action: 'GRANT',
          version: 5,
          planCode: 'pro',
          startsAt: '2035-01-02T12:00:00Z',
          endsAt: simulation.endsAt,
          changedByAdminId: identity.id,
          reason: 'Compare nearby jobs',
        },
      ],
    });
    await search();
    expect(screen.getByRole('radio', { name: /Workshops/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'Silver' }));
    expect(screen.getByRole('cell', { name: '10 km' })).toBeVisible();
    expect(screen.getByRole('rowheader', { name: 'Portfolio images' })).toBeVisible();
    changeReason('  abc ');
    const button = screen.getByRole('button', { name: 'Review change' });
    expect(button).toBeDisabled();
    changeReason();
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '366' } });
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '30' }));
    review();
    await screen.findByText(/Change saved/);
    expect(mock.history.post).toHaveLength(1);
    expect(JSON.parse(mock.history.post[0].data)).toEqual({
      action: 'GRANT',
      expectedVersion: 4,
      planCode: 'pro',
      planVersion: silver.version,
      durationDays: 30,
      reason: 'Compare nearby jobs',
    });
    fireEvent.click(screen.getByText(/Provider test history/));
    expect(screen.getByText('Compare nearby jobs')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Revert test' })).toBeVisible();
  });
  it.each([
    ['Simulate expiry', 'EXPIRE'],
    ['Revert test', 'REVERT'],
  ])('confirms %s and omits grant-only fields', async (label, action) => {
    mock.onPost(url).reply(200, { ...view, version: 5 });
    await search({ ...view, current: gold, simulation });
    fireEvent.click(screen.getByRole('button', { name: label }));
    changeReason();
    review();
    await screen.findByText(/Change saved/);
    expect(JSON.parse(mock.history.post[0].data)).toEqual({
      expectedVersion: 4,
      reason: 'Compare nearby jobs',
      action,
    });
    expect(screen.queryByRole('button', { name: label })).toBeNull();
  });
  it('prevents a conflicting test while a payment or subscription exists', async () => {
    await search({ ...view, blocked: true });
    expect(screen.getByText(/A payment or subscription/)).toBeVisible();
    expect(screen.queryByRole('radio')).toBeNull();
  });
  it('stops stale actions and requires a fresh account read after a version conflict', async () => {
    mock.onPost(url).reply(409);
    await search();
    fireEvent.click(screen.getByRole('radio', { name: 'Silver' }));
    changeReason();
    review();
    expect(await screen.findByRole('alert')).toHaveTextContent('Details changed');
    expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
    mock.onGet(url).reply(200, { ...view, blocked: true });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh account' }));
    await screen.findByText(/A payment or subscription/);
    expect(mock.history.post).toHaveLength(1);
  });
  it('allows only a reviewed test renewal of the same simulated tier in Arabic', async () => {
    localStorage.setItem('hsm.lang', 'ar');
    mock.onGet(catalog).reply(200, { plans, current: silver, simulation, shamCash });
    mock.onGet(payments).reply(200, { ...account, paymentMode: 'SANDBOX' });
    mock.onPost(payments).reply(() => {
      mock.onGet(payments).reply(200, { ...account, paymentMode: 'SANDBOX', proofs: [proof] });
      return [201, { id: proof.id, status: proof.status }];
    });
    mount();
    expect(await screen.findByText(/اشتراك تجريبي بلا رسوم/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'ترقية إلى الذهبية' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'انتقال إلى المجانية' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'تجديد الفضية' }));
    expect(screen.getByText(/تبدأ السنة الجديدة بعد انتهاء/)).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('إيصالًا تجريبيًا فقط');
    fireEvent.change(screen.getByLabelText('مرجع التحويل'), { target: { value: 'TEST-001' } });
    fireEvent.change(screen.getByLabelText(/صورة الإيصال/), {
      target: { files: [new File(['png'], 'proof.png', { type: 'image/png' })] },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.submit(
      screen.getByRole('button', { name: 'إرسال الإيصال للمراجعة' }).closest('form')!,
    );
    expect(await screen.findByRole('button', { name: 'تجديد الفضية' })).toBeDisabled();
    expect(mock.history.post).toHaveLength(1);
    const data = mock.history.post[0].data as FormData;
    expect(data.get('simulationEndsAt')).toBe(simulation.endsAt);
    expect(data.get('planCode')).toBe(silver.code);
  });
  it.each([
    { paymentMode: 'LIVE' },
    { paymentMode: 'SANDBOX', scannerReady: false },
    { paymentMode: 'SANDBOX', next: current },
    { paymentMode: 'SANDBOX', blockedByOtherEnvironment: true },
    { paymentMode: 'SANDBOX', current },
  ])('protects simulated renewals when payment is blocked (%j)', async (state) => {
    mock.onGet(catalog).reply(200, { plans, current: silver, simulation, shamCash });
    mock.onGet(payments).reply(200, { ...account, ...state });
    mount();
    expect(await screen.findByRole('button', { name: 'Renew Silver' })).toBeDisabled();
    expect(mock.history.post).toHaveLength(0);
  });
  it('keeps the active paid period when renewing the same tier', async () => {
    mock.onGet(catalog).reply(200, { plans, current: gold, shamCash });
    mock.onGet(payments).reply(200, { ...account, current });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Renew Gold' }));
    expect(screen.getByText(/new year starts when this period ends/)).toBeVisible();
    expect(screen.getByRole('checkbox', { name: /I completed payment/ })).toBeVisible();
  });
});
