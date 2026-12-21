import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { IdentityScanSettings } from '@homeservicemarketplace/contracts';
import { api } from '../../../../lib/api';
import { adminProvidersQueryKeys } from '../../../hooks/admin/useAdminProviders';

const path = '/v1/admin/verification/scan-settings';
const queryKey = ['admin', 'identity-scan-settings'] as const;

function readSettings(data: IdentityScanSettings): IdentityScanSettings {
  if (
    (data?.mode !== 'CLAMAV' && data?.mode !== 'MANUAL') ||
    typeof data.configured !== 'boolean' ||
    (data.ready !== null && typeof data.ready !== 'boolean')
  ) {
    throw new Error('Invalid identity screening response');
  }
  return data;
}

export function useIdentityScanSettings() {
  const client = useQueryClient();
  const settings = useQuery({
    queryKey,
    queryFn: async ({ signal }) =>
      readSettings((await api.get<IdentityScanSettings>(path, { signal })).data),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const action = useMutation({
    mutationFn: async (choice: IdentityScanSettings['mode'] | 'TEST') => {
      const response =
        choice === 'TEST'
          ? await api.post<IdentityScanSettings>(`${path}/test`)
          : await api.put<IdentityScanSettings>(path, { mode: choice });
      const result = readSettings(response.data);
      if (choice !== 'TEST' && result.mode !== choice) {
        throw new Error('Unexpected screening mode');
      }
      return result;
    },
    retry: false,
    onSuccess: (next, choice) => {
      const previous = client.getQueryData<IdentityScanSettings>(queryKey);
      client.setQueryData(queryKey, next);
      if (choice !== 'TEST' || previous?.mode !== next.mode) {
        void client.invalidateQueries({ queryKey: adminProvidersQueryKeys.root });
        void client.invalidateQueries({ queryKey: ['admin', 'verification'] });
      }
    },
    // A lost response can mask a committed change. Re-read the authoritative mode and
    // discard any earlier positive probe before offering another save.
    onError: () => client.invalidateQueries({ queryKey }),
  });
  return { settings, action };
}
