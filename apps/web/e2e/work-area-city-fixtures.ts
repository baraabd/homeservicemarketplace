import type { ProviderWorkAreaCitiesResponse } from '@homeservicemarketplace/contracts';

/** Stable IDs and coordinates from the checked-in GeoNames city catalog. */
export const WORK_AREA_CITIES = {
  Aleppo: {
    id: 'geonames-170063',
    countryCode: 'SY',
    nameEn: 'Aleppo',
    nameAr: 'حلب',
    lat: 36.20124,
    lng: 37.16117,
  },
  Damascus: {
    id: 'geonames-170654',
    countryCode: 'SY',
    nameEn: 'Damascus',
    nameAr: 'دمشق',
    lat: 33.5102,
    lng: 36.29128,
  },
  Riyadh: {
    id: 'geonames-108410',
    countryCode: 'SA',
    nameEn: 'Riyadh',
    nameAr: 'الرياض',
    lat: 24.68773,
    lng: 46.72185,
  },
  Jeddah: {
    id: 'geonames-105343',
    countryCode: 'SA',
    nameEn: 'Jeddah',
    nameAr: null,
    lat: 21.49012,
    lng: 39.18624,
  },
  Gothenburg: {
    id: 'geonames-2711537',
    countryCode: 'SE',
    nameEn: 'Gothenburg',
    nameAr: null,
    lat: 57.70716,
    lng: 11.96679,
  },
  Stockholm: {
    id: 'geonames-2673730',
    countryCode: 'SE',
    nameEn: 'Stockholm',
    nameAr: null,
    lat: 59.32938,
    lng: 18.06871,
  },
  Toronto: {
    id: 'geonames-6167865',
    countryCode: 'CA',
    nameEn: 'Toronto',
    nameAr: null,
    lat: 43.65333,
    lng: -79.38389,
  },
  Vancouver: {
    id: 'geonames-6173331',
    countryCode: 'CA',
    nameEn: 'Vancouver',
    nameAr: null,
    lat: 49.24966,
    lng: -123.11934,
  },
} as const;

export function workAreaCityCatalog(countryCode: string | null): ProviderWorkAreaCitiesResponse {
  const cities = Object.values(WORK_AREA_CITIES)
    .filter((city) => city.countryCode === countryCode)
    .map(({ countryCode: _countryCode, ...city }) => city);
  return { countryCode: countryCode ?? '', catalogAvailable: cities.length > 0, cities };
}

export function verifiedWorkArea(city: (typeof WORK_AREA_CITIES)[keyof typeof WORK_AREA_CITIES]) {
  return {
    serviceAreaCity: city.nameEn,
    serviceAreaCityId: city.id,
    serviceAreaCountryCode: city.countryCode,
    serviceAreaCityCenter: { lat: city.lat, lng: city.lng },
    serviceAreaValidation: 'VERIFIED' as const,
    pricing: {
      status: 'AVAILABLE' as const,
      countryCode: city.countryCode,
      currency: ({ SY: 'SYP', SA: 'SAR', SE: 'SEK', CA: 'CAD' } as const)[city.countryCode],
      amountScale: 2 as const,
    },
  };
}
