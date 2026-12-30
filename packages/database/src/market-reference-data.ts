// Configuration templates for countries with both a migrated city catalog and
// a supported quote currency. A template alone never opens a market.
const singleZone = (
  countryCode: string,
  defaultTimezone: string,
  bounds: { south: number; west: number; north: number; east: number },
) =>
  Object.freeze({
    countryCode,
    enabled: true,
    displayNameKey: `market.${countryCode}`,
    defaultTimezone,
    bounds: Object.freeze(bounds),
  });

export const SINGLE_ZONE_MARKETS = {
  SY: singleZone('SY', 'Asia/Damascus', { south: 32.3, west: 35.6, north: 37.4, east: 42.4 }),
  SE: singleZone('SE', 'Europe/Stockholm', { south: 55.2, west: 10.9, north: 69.1, east: 24.2 }),
  SA: singleZone('SA', 'Asia/Riyadh', { south: 16.3, west: 34.4, north: 32.2, east: 55.7 }),
} as const;

export function marketPreset(countryCode: string) {
  switch (countryCode) {
    case 'SY':
    case 'SE':
    case 'SA':
      return SINGLE_ZONE_MARKETS[countryCode];
    case 'CA': {
      // Node 24 exposes the full IANA list for a region. Never pick a default
      // for Canada or restrict production to the two development test zones.
      const canada = new Intl.Locale('en-CA') as Intl.Locale & { getTimeZones(): string[] };
      const timezones = canada.getTimeZones();
      if (!timezones.length) throw new Error('Canadian timezones unavailable');
      return {
        countryCode,
        enabled: true,
        displayNameKey: 'market.CA',
        timezones,
        bounds: { south: 41.6, west: -141.1, north: 83.2, east: -52.5 },
      };
    }
    default:
      throw new Error('Unsupported onboarding market. Choose from SY, SE, SA, CA.');
  }
}
