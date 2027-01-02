import type { AppConfigService } from './app-config.service';
import { enforceSyrianMarket, SYRIAN_SERVICE_MARKET } from './commercial-market';

describe('commercial market', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['prod', 'development'],
    ['staging', 'test'],
    ['dev', 'production'],
    ['test', 'staging'],
    ['preview', 'development'],
    [undefined, undefined],
  ])('restricts new sales even if labels disagree (%s / %s)', (APP_ENV, NODE_ENV) => {
    jest.replaceProperty(process, 'env', { APP_ENV, NODE_ENV });
    expect(enforceSyrianMarket()).toBe(true);
    expect(SYRIAN_SERVICE_MARKET).toEqual({ countryCode: 'SY', currency: 'SYP' });
  });

  it('respects a hosted Nest configuration even on a local process', () => {
    jest.replaceProperty(process, 'env', { NODE_ENV: 'test' });
    expect(enforceSyrianMarket()).toBe(false);
    const config = { get: () => 'staging' } as unknown as AppConfigService;
    expect(enforceSyrianMarket(config)).toBe(true);
  });
});
