import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PROVIDER_CITY_EQUIVALENCE } from './city-equivalence.generated';
import { matchingCatalogCityId, matchingCityKeys, sameCatalogCity } from './city-equivalence';

describe('released country-scoped city equivalence', () => {
  it('is an exact deterministic derivative of the attributed source catalog', () => {
    const source = JSON.parse(
      readFileSync(
        resolve(
          __dirname,
          '../../../../../packages/database/reference-data/provider-cities-geonames.json',
        ),
        'utf8',
      ),
    ) as {
      cities: {
        countryCode: string;
        sourceId: string;
        name: string;
        nameAr: string | null;
        aliases: string[];
      }[];
    };
    expect(PROVIDER_CITY_EQUIVALENCE).toEqual(
      source.cities.map((city) => [
        city.countryCode,
        city.sourceId,
        [
          ...new Set(
            [city.name, city.nameAr, ...city.aliases]
              .filter((name): name is string => !!name)
              .map((name) => name.trim().toLowerCase())
              .filter(Boolean),
          ),
        ].sort(),
      ]),
    );
  });

  it.each([
    ['aleppo', 'حلب'],
    ['حلب', 'aleppo'],
    ['halab', 'حلب'],
  ])('matches only source-equivalent names in the explicit country: %s → %s', (a, b) => {
    expect(sameCatalogCity('SY', a, b)).toBe(true);
    expect(matchingCatalogCityId('SY', a)).toBe('geonames-170063');
    expect(sameCatalogCity('SA', a, b)).toBe(false);
  });

  it.each([
    ['CA', 'saint john'],
    ['SA', 'al ‘aqīq'],
  ])('refuses ambiguous text even when it is also a canonical name: %s/%s', (country, name) => {
    expect(matchingCityKeys(country, name)).toEqual([]);
    expect(matchingCatalogCityId(country, name)).toBeNull();
    expect(sameCatalogCity(country, name, name)).toBe(false);
  });

  it('lets a selected stable identity use its unique aliases without accepting ambiguous requests', () => {
    expect(sameCatalogCity('SA', 'al ‘aqīq', 'umm ad damar', 'geonames-110059')).toBe(true);
    expect(sameCatalogCity('SA', 'al ‘aqīq', 'العقيق', 'geonames-110060')).toBe(true);
    expect(sameCatalogCity('SA', 'al ‘aqīq', 'العقيق', 'geonames-110059')).toBe(false);
    expect(sameCatalogCity('SA', 'al ‘aqīq', 'al ‘aqīq', 'geonames-110059')).toBe(false);
    expect(matchingCityKeys('SY', 'al ‘aqīq', 'geonames-110059')).toEqual([]);
    expect(matchingCityKeys('SA', 'riyadh', 'geonames-110059')).toEqual([]);
  });

  it('does not bridge through an ambiguous alias shared by distinct cities', () => {
    expect(matchingCityKeys('CA', "st. john's")).not.toContain('saint john');
    expect(sameCatalogCity('CA', "st. john's", 'saint john')).toBe(false);
    expect(sameCatalogCity('CA', "st. john's", 'ysj')).toBe(false);
  });

  it('retains exact-only behavior for unknown legacy names and never infers their country', () => {
    expect(matchingCityKeys('FI', 'test place')).toEqual(['test place']);
    expect(sameCatalogCity('FI', 'test place', 'test place')).toBe(true);
    expect(sameCatalogCity('FI', 'test place', 'test')).toBe(false);
    expect(matchingCityKeys(null, 'حلب')).toEqual([]);
    expect(sameCatalogCity('SY', 'ALEPPO', 'aleppo')).toBe(false);
  });
});
