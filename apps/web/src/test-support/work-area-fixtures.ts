import type MockAdapter from 'axios-mock-adapter';
import type { ProviderWorkAreaCity } from '@homeservicemarketplace/contracts';

/** Small country-scoped transport fixtures; production imports its source catalog on the API. */
export const WORK_AREA_CITIES_FIXTURE: Record<string, ProviderWorkAreaCity[]> = {
  SA: [
    { id: 'sa-riyadh', nameEn: 'Riyadh', nameAr: 'الرياض', lat: 24.7, lng: 46.7 },
    { id: 'sa-jeddah', nameEn: 'Jeddah', nameAr: 'جدة', lat: 21.54, lng: 39.17 },
  ],
  SY: [
    { id: 'sy-aleppo', nameEn: 'Aleppo', nameAr: 'حلب', lat: 36.2, lng: 37.16 },
    { id: 'sy-damascus', nameEn: 'Damascus', nameAr: 'دمشق', lat: 33.51, lng: 36.29 },
    { id: 'sy-hama', nameEn: 'Hama', nameAr: 'حماة', lat: 35.13, lng: 36.75 },
  ],
  SE: [{ id: 'se-gothenburg', nameEn: 'Gothenburg', nameAr: null, lat: 57.7089, lng: 11.9746 }],
  CA: [
    { id: 'ca-toronto', nameEn: 'Toronto', nameAr: null, lat: 43.6533, lng: -79.3839 },
    { id: 'ca-vancouver', nameEn: 'Vancouver', nameAr: null, lat: 49.2827, lng: -123.1207 },
  ],
};

export const WORK_AREA_MARKETS_FIXTURE = [
  {
    countryCode: 'SA',
    displayNameKey: 'market.SA',
    radius: { minKm: 1, maxKm: 50, defaultKm: 25 },
    timezone: { kind: 'RESOLVED', id: 'Asia/Riyadh' },
    bounds: { south: 16.3, west: 34.5, north: 32.2, east: 55.7 },
  },
  {
    countryCode: 'SY',
    displayNameKey: 'market.SY',
    radius: { minKm: 1, maxKm: 50, defaultKm: 25 },
    timezone: { kind: 'RESOLVED', id: 'Asia/Damascus' },
    bounds: { south: 32.3, west: 35.6, north: 37.4, east: 42.4 },
  },
  {
    countryCode: 'SE',
    displayNameKey: 'market.SE',
    radius: { minKm: 1, maxKm: 50, defaultKm: 25 },
    timezone: { kind: 'RESOLVED', id: 'Europe/Stockholm' },
    bounds: { south: 55.3, west: 10.8, north: 69.1, east: 24.2 },
  },
  {
    countryCode: 'CA',
    displayNameKey: 'market.CA',
    radius: { minKm: 1, maxKm: 50, defaultKm: 25 },
    timezone: { kind: 'ASK', allowedIds: ['America/Toronto', 'America/Vancouver'] },
    bounds: { south: 41.7, west: -141, north: 83.1, east: -52.6 },
  },
];

export function mockWorkAreaCities(mock: MockAdapter) {
  mock.onGet('/v1/me/provider/work-area-cities').reply((config) => {
    const countryCode = String(config.params?.countryCode ?? '');
    const cities = WORK_AREA_CITIES_FIXTURE[countryCode] ?? [];
    return [200, { countryCode, catalogAvailable: cities.length > 0, cities }];
  });
}
