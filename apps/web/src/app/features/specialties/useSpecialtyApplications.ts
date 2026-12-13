import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ListMyCategoryApplicationsResponse } from '@homeservicemarketplace/contracts';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import { listMyCategoryApplications } from '../../../lib/provider/provider-profile-api';

export function useSpecialtyApplications(providerId?: string) {
  const client = useQueryClient();
  const key = [...providerQueryKeys.profile.root, 'specialties', providerId] as const;
  return useQuery({
    queryKey: key,
    queryFn: async () => {
      const previous = client.getQueryData<ListMyCategoryApplicationsResponse>(key);
      const next = await listMyCategoryApplications();
      if (
        previous?.items.some(
          (item) =>
            item.status === 'PENDING' &&
            !item.supersededAt &&
            !next.items.some(
              (current) =>
                current.id === item.id && current.status === 'PENDING' && !current.supersededAt,
            ),
        )
      ) {
        void client.invalidateQueries({ queryKey: providerQueryKeys.profile.get() });
        void client.invalidateQueries({ queryKey: providerQueryKeys.availableRequests.root });
      }
      return next;
    },
    retry: false,
    enabled: !!providerId,
    refetchInterval: (query) =>
      query.state.data?.items.some((row) => row.status === 'PENDING' && !row.supersededAt)
        ? 15_000
        : false,
  });
}
