import { useQuery } from '@tanstack/react-query';
import type {
  AvailableJobSummary,
  ListAvailableJobsQuery,
} from '@homeservicemarketplace/contracts';

import { useDomainInterval } from '../../../lib/realtime/use-realtime-interval';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import { listAvailableJobs } from '../../../lib/provider/provider-jobs-api';

export function useAvailableJobs(filters: ListAvailableJobsQuery = {}) {
  return useQuery({
    queryKey: providerQueryKeys.jobs.available({
      categoryId: filters.categoryId,
      city: filters.city,
    }),
    queryFn: () => listAvailableJobs(filters),
    ...useDomainInterval('jobs'),
    // Stale-while-revalidate semantics: we always show the cached
    // page if we have one, then refresh in the background.
    staleTime: 5_000,
  });
}

export type AvailableJob = AvailableJobSummary;
