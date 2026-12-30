import { benefit, paymentChannel } from '@homeservicemarketplace/contracts';
import { acceptsStoreHook, storeConfig, verifiedTerm, type StoreConfig } from './store-policy';

const token = 'x'.repeat(48);
const config: StoreConfig = {
  mode: 'SANDBOX',
  sales: true,
  'mobile-ios': {
    publicKey: 'appl_example',
    countries: { SA: 'SAU' },
    products: [{ productId: 'pro.year', code: 'pro' }],
  },
  'mobile-android': {
    publicKey: 'goog_example',
    countries: { SA: 'SAU' },
    products: [{ productId: 'business:year', receiptId: 'business', code: 'business' }],
  },
};
const now = Date.parse('2026-07-12T12:00:00Z');
const active = {
  is_sandbox: true,
  purchase_date: '2026-07-01T12:00:00Z',
  expires_date: '2027-07-01T12:00:00Z',
  store: 'app_store',
};
function record(patch: Record<string, unknown> = {}, sku = 'pro.year') {
  return {
    request_date_ms: now,
    subscriber: {
      original_app_user_id: 'owner',
      subscriptions: { [sku]: { ...active, ...patch } },
    },
  };
}
describe('regional routing', () => {
  it.each(['mobile-ios', 'mobile-android', 'native', 'web'] as const)(
    'keeps field payments out of store billing in %s',
    (platform) => {
      for (const kind of [
        benefit.booking,
        benefit.inspection,
        benefit.repair,
        benefit.serviceBundle,
      ])
        expect(paymentChannel(kind, 'SY', platform, true)).toBe('field');
      expect(paymentChannel(benefit.basic, 'SA', platform, true)).toBe('none');
      for (const kind of [
        benefit.pro,
        benefit.pro_plus,
        benefit.business,
        'digital-consumable',
      ] as const)
        expect(paymentChannel(kind, 'SY', platform, true)).toBe(
          platform === 'web' ? 'account' : 'none',
        );
    },
  );
  it('requires explicit store readiness', () => {
    expect(paymentChannel(benefit.pro, 'SA', 'mobile-ios')).toBe('none');
    expect(paymentChannel(benefit.pro, 'SA', 'mobile-ios', true)).toBe('app-store');
    expect(paymentChannel(benefit.business, 'SA', 'mobile-android', true)).toBe('play');
    expect(paymentChannel(benefit.business, 'SA', 'native', true)).toBe('none');
  });
  it('fails closed without a complete bound environment and a private webhook credential', () => {
    const env = {
      STORE_CATALOG: JSON.stringify(config),
      STORE_REST_KEY: 'sk_example',
      STORE_WEBHOOK_TOKEN: token,
    };
    expect(storeConfig(env)).toEqual(config);
    expect(storeConfig({ ...env, STORE_REST_KEY: '' })).toBeNull();
    expect(
      storeConfig({ ...env, STORE_CATALOG: JSON.stringify({ ...config, mode: 'LIVE' }) }),
    ).toBeNull();
    expect(storeConfig({ ...env, STORE_CATALOG: '{' })).toBeNull();
    expect(acceptsStoreHook('Bearer ' + token, token)).toBe(true);
    expect(acceptsStoreHook('Bearer ' + 'a'.repeat(48), token)).toBe(false);
    expect(acceptsStoreHook(undefined, token)).toBe(false);
  });
});
describe('authoritative store grants', () => {
  it('binds owner and verification time', () => {
    expect(() => verifiedTerm(record(), 'another', config, now)).toThrow();
    expect(() => verifiedTerm(record(), 'owner', config, now + 600_000)).toThrow();
    expect(() => verifiedTerm({}, 'owner', config, now)).toThrow();
  });
  it('matches Play and Apple by separate SKUs, deriving renewal status independently of access', () => {
    expect(
      verifiedTerm(record({ store: 'play_store' }, 'business'), 'owner', config, now).term,
    ).toMatchObject({ planCode: 'business', autoRenew: true, platform: 'mobile-android' });
    expect(
      verifiedTerm(record({ unsubscribe_detected_at: '2026-07-05' }), 'owner', config, now).term,
    ).toMatchObject({ planCode: 'pro', autoRenew: false, platform: 'mobile-ios' });
  });
  it.each([
    { store: 'stripe' },
    { store: 'play_store' },
    { is_sandbox: false },
    { refunded_at: '2026-07-05' },
    { expires_date: null },
    { expires_date: new Date(now).toISOString() },
    { ownership_type: 'FAMILY_SHARED' },
    { purchase_date: '2026-07-13T00:00:00Z' },
  ])('never grants %j', (patch) => {
    expect(verifiedTerm(record(patch), 'owner', config, now).term).toBeNull();
  });
});
