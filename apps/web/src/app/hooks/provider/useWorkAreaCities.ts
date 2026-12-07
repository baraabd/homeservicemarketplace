import { useQuery } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import type {
  ProviderWorkAreaCitiesResponse,
  ProviderWorkAreaCity,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';

export const workAreaCitiesKey = (countryCode: string | null) =>
  ['provider', 'work-area-cities', countryCode] as const;

export function useWorkAreaCities(countryCode: string | null) {
  return useQuery<ProviderWorkAreaCitiesResponse, AxiosError>({
    queryKey: workAreaCitiesKey(countryCode),
    queryFn: async ({ signal }) => {
      const { data } = await api.get<ProviderWorkAreaCitiesResponse>(
        '/v1/me/provider/work-area-cities',
        { params: { countryCode }, signal },
      );
      if (data.countryCode !== countryCode || !Array.isArray(data.cities)) {
        throw new AxiosError(
          'The city catalog does not match the selected country.',
          'ERR_BAD_RESPONSE',
        );
      }
      return data;
    },
    enabled: (query) =>
      Boolean(countryCode) &&
      !(
        query.state.error?.response &&
        query.state.error.response.status >= 400 &&
        query.state.error.response.status < 500
      ),
    staleTime: 5 * 60_000,
    retry: (count, error) => (!error.response || error.response.status >= 500) && count < 1,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: (query) =>
      !query.state.error?.response || query.state.error.response.status >= 500,
  });
}

/** Compatibility lookup is restricted to the explicitly selected country. */
export function findWorkAreaCity(
  cities: readonly ProviderWorkAreaCity[],
  id: string | null | undefined,
  name: string | null | undefined,
) {
  if (id) return cities.find((city) => city.id === id);
  const normalize = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase();
  const wanted = name ? normalize(name) : '';
  if (!wanted) return undefined;
  const matches = cities.filter(
    (city) =>
      normalize(city.nameEn) === wanted || (city.nameAr && normalize(city.nameAr) === wanted),
  );
  return matches.length === 1 ? matches[0] : undefined;
}
