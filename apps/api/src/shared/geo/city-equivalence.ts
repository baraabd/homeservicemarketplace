import { PROVIDER_CITY_EQUIVALENCE } from './city-equivalence.generated';

/** This is the released catalog's spelling equivalence, not geographic inference.
 * It adds no queries and cannot select a country or authorize a work-area write.
 * All writers still validate the live country-scoped catalog and approval rules. */
const indexes = new Map<string, Map<string, readonly string[]>>();
const identities = new Map<string, Map<string, string | null>>();
const citiesById = new Map<
  string,
  { country: string; keys: readonly string[]; uniqueKeys: readonly string[] }
>();
const owners = new Map<string, Map<string, Set<string>>>();
for (const [country, cityId, keys] of PROVIDER_CITY_EQUIVALENCE) {
  let names = owners.get(country);
  if (!names) owners.set(country, (names = new Map()));
  for (const key of keys) {
    let cities = names.get(key);
    if (!cities) names.set(key, (cities = new Set()));
    cities.add(cityId);
  }
}
for (const [country, sourceId, keys] of PROVIDER_CITY_EQUIVALENCE) {
  let index = indexes.get(country);
  if (!index) indexes.set(country, (index = new Map()));
  let identity = identities.get(country);
  if (!identity) identities.set(country, (identity = new Map()));
  const unique = Object.freeze(keys.filter((key) => owners.get(country)!.get(key)!.size === 1));
  const cityId = `geonames-${sourceId}`;
  citiesById.set(cityId, { country, keys, uniqueKeys: unique });
  for (const key of keys) {
    const unambiguous = owners.get(country)!.get(key)!.size === 1;
    index.set(key, unambiguous ? unique : []);
    identity.set(key, unambiguous ? cityId : null);
  }
}

/** Indexed candidate keys for a city fallback within one explicit country.
 * Unknown legacy names retain exact matching. A known ambiguous name has no
 * city-only match, including when it is also one catalog place's canonical name.
 * Source aliases are exact: no substring, accent stripping or city→country guess. */
export function matchingCityKeys(
  countryCode: string | null | undefined,
  cityKey: string | null | undefined,
  cityId?: string | null,
): readonly string[] {
  if (!countryCode || !cityKey) return [];
  // These are the promoted, already-normalized DB keys. Do not normalize
  // only the in-memory side: the indexed SQL comparison uses exact keys too.
  const key = cityKey;
  if (cityId) {
    const selected = citiesById.get(cityId);
    if (selected) {
      return selected.country === countryCode && selected.keys.includes(key)
        ? selected.uniqueKeys
        : [];
    }
    // A custom catalog entry has no released spelling authority. Keep its
    // existing exact match, but never expand it into another source city.
    return indexes.get(countryCode)?.get(key)?.length === 0 ? [] : [key];
  }
  return indexes.get(countryCode)?.get(key) ?? [key];
}

/** A request has free-text city data, so only a unique name can identify it. */
export function matchingCatalogCityId(
  countryCode: string | null | undefined,
  cityKey: string | null | undefined,
): string | null {
  if (!countryCode || !cityKey) return null;
  return identities.get(countryCode)?.get(cityKey) ?? null;
}

export function sameCatalogCity(
  countryCode: string,
  areaCityKey: string | null,
  requestCityKey: string | null,
  areaCityId?: string | null,
): boolean {
  if (!requestCityKey) return false;
  return matchingCityKeys(countryCode, areaCityKey, areaCityId).includes(requestCityKey);
}
