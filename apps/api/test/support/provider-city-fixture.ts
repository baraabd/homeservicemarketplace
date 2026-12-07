import type { City } from '@homeservicemarketplace/database';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Fixed reference data used by unit doubles; integration tests use the real catalog. */
export function riyadhCity(): City {
  return {
    id: 'geonames-108410',
    cityKey: 'riyadh',
    labelEn: 'Riyadh',
    labelAr: 'الرياض',
    countryCode: 'SA',
    aliases: ['riyadh', 'الرياض'],
    latitude: 24.68773,
    longitude: 46.72185,
    source: 'GEONAMES',
    sourceId: '108410',
    isActive: true,
    sortOrder: 0,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
  };
}

const source = JSON.parse(
  readFileSync(
    resolve(
      __dirname,
      '../../../../packages/database/reference-data/provider-cities-geonames.json',
    ),
    'utf8',
  ),
) as {
  cities: Array<{
    sourceId: string;
    name: string;
    nameAr: string | null;
    countryCode: string;
    aliases: string[];
    latitude: number;
    longitude: number;
  }>;
};
const rows: City[] = source.cities.map((city) => ({
  ...riyadhCity(),
  id: `geonames-${city.sourceId}`,
  sourceId: city.sourceId,
  cityKey: city.name.toLowerCase(),
  labelEn: city.name,
  labelAr: city.nameAr ?? '',
  countryCode: city.countryCode,
  latitude: city.latitude,
  longitude: city.longitude,
  aliases: city.aliases.map((name) => name.trim().toLowerCase()),
}));

/** Supplies reference rows to transaction doubles, without mocking the validator. */
export function cityDelegate() {
  return {
    findUnique: jest.fn(
      async ({ where }: { where: { id: string } }) =>
        rows.find((city) => city.id === where.id) ?? null,
    ),
    findMany: jest.fn(async ({ where }: { where: { OR?: Array<{ cityKey?: string }> } }) => {
      const key = where.OR?.[0]?.cityKey;
      return key ? rows.filter((city) => city.cityKey === key || city.aliases.includes(key)) : rows;
    }),
  };
}
