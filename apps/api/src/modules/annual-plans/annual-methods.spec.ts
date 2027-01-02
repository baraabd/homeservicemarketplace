import { annualPaymentCountry, type AnnualPaymentMethod } from '@homeservicemarketplace/contracts';
import { methodSchema } from './annual-plan-policy';
import { paymentRail, readDestination } from './annual-methods';
import { decisionInput, proofInput } from './shamcash.policy';

const method: AnnualPaymentMethod = {
  id: '336b1f1d-7fec-45f1-8c8f-13ed0aa7ff21',
  version: 3,
  enabled: true,
  nameAr: 'تحويل',
  nameEn: 'Transfer',
  countryCode: 'SA',
  kind: 'LINK',
  checkoutUrl: 'https://merchant.example.test/plans/{plan}?price={amountSyp}',
  qrImageUrl: '',
  officeAddress: '',
  officePhotos: [],
  recipientLabel: 'Test merchant',
  instructionsAr: '',
  instructionsEn: '',
};

describe('annual checkout destinations', () => {
  it.each([
    { nameEn: 'Apple Pay' },
    { nameAr: 'آبِل باي' },
    { nameAr: 'أبل بي' },
    { instrument: 'APPLE_PAY' },
    { checkoutUrl: 'https://example.test/APPLE-pay' },
  ])('blocks new Syrian wallet destinations and keeps old rows readable %j', (patch) => {
    const value = { ...method, ...patch, countryCode: 'SY' };
    expect(methodSchema.safeParse(value).success).toBe(false);
    expect(readDestination({ ...value, value })).toMatchObject(value);
    expect(methodSchema.safeParse({ ...value, countryCode: 'SA' }).success).toBe(true);
  });

  it('prefers the registered country and preserves unambiguous legacy names', () => {
    expect(
      annualPaymentCountry({ serviceAreaCountry: 'Syria', serviceAreaCountryCode: ' sa ' }),
    ).toBe('SA');
    expect(annualPaymentCountry({ serviceAreaCountry: 'السعودية' })).toBe('SA');
    expect(
      annualPaymentCountry({ serviceAreaCountry: 'Syria', serviceAreaCountryCode: 'invalid' }),
    ).toBeNull();
    expect(annualPaymentCountry({ serviceAreaCountryCode: 'SE' })).toBe('SE');
  });

  it.each([
    { checkoutUrl: 'https://{plan}.example.test/pay' },
    { checkoutUrl: 'https://example.test/pay?amount={amount}' },
    { sypPerUsd: 12000 },
    { instructionsAr: 'حوّل ٨٠ دولار' },
    { instructionsEn: 'Pay USD 80' },
    { checkoutUrl: 'https://example.test/pay?currency=USD' },
    { checkoutUrl: 'https://example.test/pay?customer={email}' },
    { checkoutUrl: 'https://user:pass@example.test' },
    { checkoutUrl: 'https://checkout.stripe.com/pay' },
    { checkoutUrl: 'javascript:alert(1)' },
    { checkoutUrl: 'https://example.test\\@merchant.test/path' },
    { nameAr: 'سترايب' },
    { version: 0 },
    { kind: 'TRANSFER', checkoutUrl: '' },
    {
      kind: 'OFFICE',
      checkoutUrl: '',
      officeAddress: 'Office',
      officePhotos: ['data:image/svg+xml,test'],
    },
    { kind: 'OFFICE', checkoutUrl: '', officePhotos: ['https://example.test/office.jpg'] },
    { rail: 'SYRIATEL_CASH' },
    { secret: 'ignored' },
  ])('refuses incomplete or invalid destinations %j', (patch) => {
    expect(methodSchema.safeParse({ ...method, ...patch }).success).toBe(false);
  });

  it('accepts a direct SYP placeholder without a rate, validates the stored revision and country, and preserves the office rail', () => {
    const link = {
      ...method,
      countryCode: 'SY',
      checkoutUrl: 'https://example.test/pay?amount={amountSyp}',
    };
    const row = { ...link, value: link };
    expect(readDestination(row)).toEqual(link);
    expect(() => readDestination({ ...row, countryCode: 'SA' })).toThrow();
    expect(() => readDestination({ ...row, version: 4 })).toThrow();
    const office = methodSchema.parse({
      ...method,
      kind: 'OFFICE',
      checkoutUrl: '',
      officeAddress: 'Test office',
      officePhotos: ['https://example.test/office.jpg'],
    });
    expect(paymentRail(office)).toBe('CASH_OFFICE');
    expect(paymentRail({ ...method, nameEn: 'Syriatel Cash' })).toBe('MANUAL_EXTERNAL');
  });

  it('never accepts a provider-supplied country, expiry, method identity override or reviewer fields', () => {
    const proof = {
      planCode: 'pro',
      planVersion: '2',
      gatewayVersion: '3',
      methodId: method.id,
      transactionRef: '123456',
    };
    expect(proofInput.safeParse(proof).success).toBe(true);
    for (const patch of [
      { countryCode: 'SY' },
      { expiresAt: '2030-01-01' },
      { methodId: 'stripe' },
      { recipientLabel: 'other' },
      { canApprove: true },
    ])
      expect(proofInput.safeParse({ ...proof, ...patch }).success).toBe(false);
    expect(
      decisionInput.safeParse({
        decision: 'reject',
        adminNote: 'retry',
        expiresAt: '2030-01-01T00:00:00Z',
      }).success,
    ).toBe(false);
    expect(
      decisionInput.safeParse({ decision: 'approve', expiresAt: '2030-01-01T10:00:00Z' }).success,
    ).toBe(false);
  });
});
