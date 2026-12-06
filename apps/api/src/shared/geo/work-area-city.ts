import type { PrismaTx } from '@homeservicemarketplace/database';
import { AppError } from '../errors/app-error';

export type WorkAreaCitySelection = {
  countryCode: string;
  cityId?: string | null;
  city?: string | null;
};

/** Shared transactional validator for every writer and approval path. */
export async function resolveWorkAreaCity(db: PrismaTx, input: WorkAreaCitySelection) {
  const name = input.city?.trim().toLowerCase();
  if (input.cityId) {
    const city = await db.city.findUnique({ where: { id: input.cityId } });
    if (!city?.isActive) throw cityError('CITY_NOT_IN_CATALOG');
    if (city.countryCode !== input.countryCode) throw cityError('CITY_COUNTRY_MISMATCH');
    if (
      name &&
      ![
        city.cityKey,
        city.labelEn.toLowerCase(),
        city.labelAr.toLowerCase(),
        ...city.aliases,
      ].includes(name)
    )
      throw cityError('CITY_NAME_MISMATCH');
    return city;
  }
  if (!name) throw cityError('CITY_REQUIRED');
  const matches = await db.city.findMany({
    where: {
      isActive: true,
      OR: [
        { cityKey: name },
        { labelEn: { equals: input.city!.trim(), mode: 'insensitive' } },
        { labelAr: { equals: input.city!.trim(), mode: 'insensitive' } },
        { aliases: { has: name } },
      ],
    },
  });
  const inCountry = matches.filter((city) => city.countryCode === input.countryCode);
  if (inCountry.length === 0)
    throw cityError(matches.length ? 'CITY_COUNTRY_MISMATCH' : 'CITY_NOT_IN_CATALOG');
  if (inCountry.length > 1) throw cityError('CITY_AMBIGUOUS');
  return inCountry[0];
}

export function cityError(reason: string) {
  return new AppError(
    'VALIDATION_ERROR',
    'Choose a city listed for your selected country. Contact support if your city is not listed.',
    400,
    { reason },
  );
}
