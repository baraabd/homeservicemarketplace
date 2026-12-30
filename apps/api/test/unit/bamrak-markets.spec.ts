import { initBamrakMarkets, SUPPORTED_MARKETS_KEY } from '@homeservicemarketplace/database';

import {
  marketContainsPoint,
  parseSupportedMarkets,
} from '../../src/modules/provider/onboarding/market/supported-market';
import { marketPrice } from '../../src/shared/geo/market-pricing';

function fixture() {
  const create = jest.fn();
  const tx = {
    $executeRaw: jest.fn(),
    platformSetting: { findUnique: jest.fn().mockResolvedValue(null), create },
    platformSettingHistory: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
    auditEvent: { create: jest.fn() },
  };
  const transaction = jest.fn((run: (tx: object) => Promise<unknown>) => run(tx));
  const client = { $transaction: transaction } as unknown as Parameters<
    typeof initBamrakMarkets
  >[0];
  return { client, transaction, tx, create };
}

describe('Bamrak market initialization', () => {
  it('refuses empty, ambiguous and unsupported selections before starting a transaction', async () => {
    const { client, transaction } = fixture();
    for (const codes of [[], [''], ['SE', ' se '], ['SY', ''], ['DE'], ['__proto__']]) {
      await expect(initBamrakMarkets(client, codes)).rejects.toThrow(/market/);
    }
    expect(transaction).not.toHaveBeenCalled();
  });

  it('writes only the requested countries in operator order using API-valid zones, bounds and currencies', async () => {
    const { client, tx, create } = fixture();
    const codes = ['SE', 'SY', 'SA', 'CA'];
    await expect(initBamrakMarkets(client, [' se ', 'SY', 'SA', 'CA'])).resolves.toMatchObject({
      outcome: 'CREATED',
    });
    const { key, value } = create.mock.calls[0][0].data;
    expect(key).toBe(SUPPORTED_MARKETS_KEY);
    const markets = parseSupportedMarkets(value);
    expect(markets.map((m) => m.countryCode)).toEqual(codes);
    expect(markets.map((m) => marketPrice(m.countryCode)?.currency)).toEqual([
      'SEK',
      'SYP',
      'SAR',
      'CAD',
    ]);
    expect(markets.map((m) => m.defaultTimezone)).toEqual([
      'Europe/Stockholm',
      'Asia/Damascus',
      'Asia/Riyadh',
      undefined,
    ]);
    expect(markets[3].timezones).toEqual(
      expect.arrayContaining(['America/Toronto', 'America/Vancouver', 'America/Edmonton']),
    );
    expect(marketContainsPoint(markets[1], { lat: 36.2, lng: 37.16 })).toBe(true);
    expect(marketContainsPoint(markets[1], { lat: 57.7, lng: 11.97 })).toBe(false);
    expect(tx.platformSettingHistory.create.mock.calls[0][0].data).toMatchObject({
      key,
      newValue: value,
    });
    expect(tx.auditEvent.create.mock.calls[0][0].data.metadata).toMatchObject({
      key,
      newCountryCodes: codes,
    });
  });

  it('does not reopen a registry removed through admin settings on subsequent deploys', async () => {
    const { client, tx, create } = fixture();
    tx.platformSettingHistory.findFirst.mockResolvedValue({ id: 'existing-history' });
    await expect(initBamrakMarkets(client, ['SY'])).resolves.toMatchObject({
      outcome: 'REFUSED_DIFFERENT',
    });
    expect(create).not.toHaveBeenCalled();
    expect(tx.platformSettingHistory.create).not.toHaveBeenCalled();
    expect(tx.auditEvent.create).not.toHaveBeenCalled();
  });

  it('keeps an existing disabled market closed, without writing new history', async () => {
    const { client, tx, create } = fixture();
    tx.platformSetting.findUnique.mockResolvedValue({
      value: [{ countryCode: 'SY', enabled: false }],
    });
    await expect(initBamrakMarkets(client, ['SY'])).resolves.toMatchObject({
      outcome: 'REFUSED_DIFFERENT',
    });
    expect(create).not.toHaveBeenCalled();
    expect(tx.platformSettingHistory.create).not.toHaveBeenCalled();
    expect(tx.auditEvent.create).not.toHaveBeenCalled();
  });
});
