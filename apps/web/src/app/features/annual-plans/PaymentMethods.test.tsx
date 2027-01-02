import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import type { AnnualPaymentMethod, ShamCashConfig } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { AdminPlanBuilderScreen } from './AdminPlanBuilderScreen';
import { changedFields } from './audit';
import { newMethod } from './payment-settings';

vi.mock('../../../lib/auth-provider', () => ({
  useAuth: () => ({ user: { id: 'admin-1', roles: ['admin'] } }),
}));

const admin = '/v1/admin/annual-plans';
const shamCash: ShamCashConfig = {
  version: 3,
  enabled: false,
  instructionsAr: '',
  instructionsEn: '',
  qrImageUrl: '',
  recipientLabel: '',
};
const payment = {
  ...newMethod('SA', 'LINK', 'مدى', 'mada'),
  id: 'b8b2f232-a280-408b-adc9-d931382537fd',
  enabled: true,
  version: 7,
  recipientLabel: 'Operator',
  checkoutUrl: 'https://payments.example.test/{plan}?syp={amountSyp}',
};
let mock: MockAdapter;
let client: QueryClient;

beforeEach(() => {
  mock = new MockAdapter(api);
  mock.onGet(admin + '/payments').reply(200, { proofs: [] });
  mock.onGet(admin + '/payments/count').reply(200, { count: 53 });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});

afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
  client.clear();
  mock.restore();
  localStorage.removeItem('hsm.lang');
});

function button(name: string) {
  return screen.getByRole('button', { name });
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function start(
  methods: AnnualPaymentMethod[] = [],
  lang = 'en',
  manualReviewEnabled = false,
  manualReviewBlocked = false,
  manualFallbackAvailable = false,
) {
  localStorage.setItem('hsm.lang', lang);
  const catalog = {
    plans: [],
    methods,
    paymentMode: 'SANDBOX',
    history: [],
    shamCash,
    scannerReady: false,
    manualReviewEnabled,
    manualReviewBlocked,
    manualFallbackAvailable,
  };
  mock.onGet(admin).reply(200, catalog);
  mock.onPut(admin + '/methods').reply((request) => {
    const { method } = JSON.parse(request.data);
    const saved = { ...method, id: payment.id, version: method.version + 1 };
    mock.onGet(admin).reply(200, { ...catalog, methods: [saved] });
    return [200, saved];
  });
  render(
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <AdminPlanBuilderScreen initialPanel="payments" />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole('button', {
      name: lang === 'ar' ? 'وسائل الدفع' : 'Payment methods',
    }),
  );
}

function enableAndExplain() {
  fireEvent.click(screen.getByLabelText('Enable method in this country'));
  fill('Recipient name or account number', 'Operator');
  fill('Reason for change', '  Approved for testing  ');
}

async function save() {
  const action = button('Save changes');
  expect(action).toBeEnabled();
  fireEvent.click(action);
  await screen.findByText('Changes saved and new version recorded.');
  expect(mock.history.put).toHaveLength(1);
  return JSON.parse(mock.history.put[0].data);
}

describe('Annual payment settings', () => {
  it('keeps hosted setup in Syria even if an old catalog exposes foreign destinations', async () => {
    vi.stubEnv('VITE_API_URL', 'https://api.bamrak.com');
    await start([payment]);
    expect(screen.getByRole('heading', { name: 'Payment methods in Syria' })).toBeVisible();
    expect(screen.queryByLabelText('Provider country')).toBeNull();
    expect(screen.queryByText(/mada|Apple Pay/i)).toBeNull();
    expect(button('Edit ShamCash')).toBeEnabled();
    expect(button('Syriatel Cash')).toBeEnabled();
    expect(mock.history.put).toHaveLength(0);
  });

  it('shows the automatic review notice across countries with a shortcut to receipts', async () => {
    await start([payment], 'ar', true, false, true);
    expect(screen.getByText('المراجعة اليدوية مفعّلة تلقائيًا')).toBeVisible();
    fill('بلد المهني', 'SA');
    expect(screen.queryByText(/فحص الإيصالات متوقف/)).toBeNull();
    expect(screen.getByText(/مراقبة الأخطاء/)).toBeVisible();
    expect(screen.queryByRole('link', { name: 'فتح مراقبة الأخطاء' })).toBeNull();
    fireEvent.click(button('مراجعة طلبات الشراء'));
    expect(await screen.findByText('طلبات شراء الباقات')).toBeVisible();
    expect(screen.getByText('المراجعة اليدوية مفعّلة تلقائيًا')).toBeVisible();
    expect(mock.history.post).toHaveLength(0);
  });

  it('explains company verification and keeps QR controls available in manual mode', async () => {
    await start([], 'ar', true);
    expect(screen.queryByText(/فحص الإيصالات متوقف/)).toBeNull();
    expect(screen.getByText(/مراجعة شام كاش يدوية/)).toBeVisible();
    fireEvent.click(button('تعديل شام كاش'));
    expect(screen.getByLabelText(/صورة QR/)).toBeEnabled();
    expect(screen.getByLabelText('إتاحة الدفع عبر شام كاش')).toBeEnabled();
  });

  it('explains a missing review migration without asking for another payment or scanner', async () => {
    await start([], 'ar', true, true);
    expect(screen.getByText('مراجعة شام كاش متوقفة مؤقتًا')).toBeVisible();
    expect(screen.getByText(/لا تطلب تحويلًا جديدًا/)).toBeVisible();
    expect(screen.queryByText(/مراجعة شام كاش يدوية|فحص الإيصالات متوقف/)).toBeNull();
    expect(button('تعديل شام كاش')).toBeEnabled();
  });

  it('scopes options and Arabic templates by country without activating a gateway', async () => {
    await start([], 'ar');
    expect(screen.getByRole('button', { name: /طلبات الشراء.*53/ })).toBeVisible();
    expect(screen.getByText(/فحص الإيصالات متوقف/)).toBeVisible();
    expect(button('تعديل شام كاش')).toBeVisible();
    expect(button('سيريتل كاش')).toBeVisible();
    expect(button('بايميرا')).toBeVisible();
    fill('بلد المهني', 'SA');
    expect(screen.queryByText('شام كاش')).toBeNull();
    for (const name of [
      'مدى',
      'Apple Pay',
      'STC Pay',
      'Google Pay',
      'Samsung Pay',
      'Visa',
      'Mastercard',
      'American Express',
      'تابي',
      'تمارا',
      'سداد',
      'تحويل بنكي',
      'الدفع عند الاستلام',
    ]) {
      expect(button(name)).toBeVisible();
    }
    expect(screen.getByText('Stripe')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Stripe/ })).toBeNull();
    expect(mock.history.put).toHaveLength(0);
  });

  it('disables a Saudi method by id and version and returns to the selected country', async () => {
    await start([payment]);
    fill('Provider country', 'SA');
    fireEvent.click(button('Edit mada'));
    expect(screen.queryByLabelText('SYP per USD (optional)')).toBeNull();
    fireEvent.click(screen.getByLabelText('Enable method in this country'));
    expect(button('Save changes')).toBeDisabled();
    fill('Reason for change', 'Pending approval');
    expect(await save()).toEqual({
      method: { ...payment, enabled: false },
      reason: 'Pending approval',
    });
    expect(screen.getByLabelText('Provider country')).toHaveValue('SA');
    expect(screen.getByText(/Purchases are paused here/)).toBeVisible();
  });

  it('protects hosted links and accepts only the SYP amount template with no exchange rate', async () => {
    await start();
    fireEvent.click(button('Paymera'));
    expect(screen.getByLabelText('Enable method in this country')).not.toBeChecked();
    enableAndExplain();
    for (const invalid of [
      'http://payments.example.test',
      'https://payments.example.test/{plan}?currency=SAR',
      'https://payments.example.test/{plan}?ccy=%45UR',
      'https://{plan}.example.test',
      'https://user:pass@example.test',
      'https://buy.stripe.com/x',
      'https://example.test/{invalid}',
      'https://example.test/?price={amount}',
    ]) {
      fill('Approved checkout URL', invalid);
      expect(button('Save changes')).toBeDisabled();
    }
    fill('Approved checkout URL', 'https://payments.example.test/{plan}?currency=USD');
    expect(button('Save changes')).toBeDisabled();
    expect(screen.getByText(/link in SYP only/)).toHaveAttribute('role', 'alert');
    const checkoutUrl = 'https://payments.example.test/{plan}?total={amountSyp}';
    fill('Approved checkout URL', checkoutUrl);
    fill('Recipient name or account number', 'Operator SAR');
    expect(screen.getByText('Use a recipient account in SYP only.')).toHaveAttribute(
      'role',
      'alert',
    );
    expect(button('Save changes')).toBeDisabled();
    fill('Recipient name or account number', 'Operator');
    fill('English method name', 'Pay in USD');
    expect(screen.getByLabelText('English method name')).toHaveAttribute('aria-invalid', 'true');
    expect(button('Save changes')).toBeDisabled();
    fill('English method name', 'Paymera');
    expect(screen.queryByLabelText(/exchange rate|per USD/i)).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(await save()).toEqual({
      method: {
        ...newMethod('SY', 'LINK', 'بايميرا', 'Paymera'),
        enabled: true,
        recipientLabel: 'Operator',
        checkoutUrl,
      },
      reason: 'Approved for testing',
    });
  });

  it('requires a loaded QR and preserves the Syriatel rail when its label changes', async () => {
    await start();
    fireEvent.click(button('Syriatel Cash'));
    enableAndExplain();
    fill('Or HTTPS URL for the QR image', 'https://media.example.test/account.png');
    expect(button('Save changes')).toBeDisabled();
    fireEvent.load(screen.getByAltText('Syriatel Cash transfer QR code'));
    expect(button('Save changes')).toBeEnabled();
    expect(screen.getByLabelText('Payment type')).toBeDisabled();
    fill('English method name', 'Syriatel wallet');
    expect((await save()).method).toMatchObject({
      kind: 'QR',
      qrImageUrl: 'https://media.example.test/account.png',
      nameEn: 'Syriatel wallet',
      rail: 'SYRIATEL_CASH',
    });
  });

  it('requires an address and at least one exterior photo for enabled offices', async () => {
    await start();
    fireEvent.click(button('Cash at the office'));
    enableAndExplain();
    fill('Office address', 'Aleppo, Main Street');
    expect(button('Save changes')).toBeDisabled();
    fireEvent.click(button('Add exterior photo'));
    fill('Exterior photo URL 1', 'http://media.example.test/broken.png');
    expect(button('Save changes')).toBeDisabled();
    const photo = 'https://media.example.test/office.png';
    fill('Exterior photo URL 1', photo);
    fireEvent.click(button('Add exterior photo'));
    expect(button('Save changes')).toBeDisabled();
    fireEvent.click(button('Remove photo 2'));
    expect((await save()).method).toMatchObject({
      kind: 'OFFICE',
      officeAddress: 'Aleppo, Main Street',
      officePhotos: [photo],
    });
  });

  it('supports saving custom methods as hidden drafts and blocks reserved names', async () => {
    await start();
    fill('Provider country', 'JO');
    fireEvent.click(button('Custom method'));
    fill('Arabic method name', 'وسيلة محلية');
    fill('English method name', 'Stripe');
    fill('Reason for change', 'New draft');
    expect(button('Save changes')).toBeDisabled();
    fill('English method name', 'Local method');
    expect((await save()).method).toMatchObject({
      countryCode: 'JO',
      enabled: false,
      version: 0,
      id: '',
      nameEn: 'Local method',
    });
  });

  it('keeps link parameters and office media out of the admin history', () => {
    const fields = changedFields(null, payment, 'en');
    expect(fields).toContainEqual({
      key: 'checkoutUrl',
      label: 'Checkout page',
      previous: '—',
      next: 'payments.example.test',
    });
    const noMedia: AnnualPaymentMethod = { ...payment, officePhotos: [] };
    expect(changedFields(payment, noMedia, 'en')).toEqual([]);
  });
});
