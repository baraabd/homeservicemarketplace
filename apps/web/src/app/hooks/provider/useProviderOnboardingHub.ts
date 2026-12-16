import { useQuery } from '@tanstack/react-query';
import type { AxiosError } from 'axios';
import type { ProviderOnboardingHubView } from '@homeservicemarketplace/contracts';

import { getOnboardingHub } from '../../../lib/provider/provider-onboarding-hub-api';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import {
  isTerminalQueryError,
  useRealtimeInterval,
} from '../../../lib/realtime/use-realtime-interval';

export function useProviderOnboardingHub(options: { enabled?: boolean } = {}) {
  const refresh = useRealtimeInterval(30_000, { readyMs: 60_000 });
  return useQuery<ProviderOnboardingHubView, AxiosError>({
    queryKey: providerQueryKeys.onboarding.hub(),
    queryFn: getOnboardingHub,
    enabled: options.enabled ?? true,
    ...refresh,
    // A waiting provider can miss a review notification while offline.
    refetchInterval: (query) =>
      query.state.data?.status === 'SUBMITTED' ? refresh.refetchInterval(query) : false,
    retry: (failureCount, err) => !isTerminalQueryError(err) && failureCount < 2,
  });
}
