import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  CreateServiceRequestRequest,
  ServiceRequestSummary,
} from '@homeservicemarketplace/contracts';

import { createServiceRequest } from '../../../lib/seeker/requests-api';
import { seekerQueryKeys } from '../../../lib/seeker/query-keys';

// The posting wizard needs this mutation without loading request-history
// pagination. Keep the existing detail cache and root invalidation contract.
export function useCreateServiceRequest() {
  const qc = useQueryClient();
  return useMutation<ServiceRequestSummary, Error, CreateServiceRequestRequest>({
    mutationFn: createServiceRequest,
    onSuccess: (created) => {
      qc.setQueryData(seekerQueryKeys.requests.detail(created.id), created);
      return qc.invalidateQueries({ queryKey: seekerQueryKeys.requests.root });
    },
  });
}
