import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ActivityCaseReview, ActivityReviewPinInput } from '@homeservicemarketplace/contracts';
import { api } from '@/lib/api';
import { adminUsersQueryKeys } from '@/lib/admin/admin-users-api';
import { requestStatus } from '../../admin-provider-review/api';
import { accessPath, privateOptions, useDetail } from './detail-data';

export function useCaseReview(id?: string, onDenied?: () => void) {
  const { viewer, summary } = useDetail();
  const client = useQueryClient();
  const key = [...adminUsersQueryKeys.root, 'activity', viewer, 'review', id];
  const path = accessPath + '/cases/' + encodeURIComponent(id ?? '');
  const enabled = !!id && summary.canReadCases;
  const query = useQuery({
    ...privateOptions,
    enabled,
    queryKey: key,
    queryFn: async ({ signal }) => (await api.get<ActivityCaseReview>(path, { signal })).data,
  });
  const data = enabled && query.isSuccess && !query.isFetching ? query.data : undefined;
  const [writing, setWriting] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
    },
    [],
  );
  async function write(body: ActivityReviewPinInput | { body: string }) {
    if (!data?.canWrite || pending.current) return false;
    const controller = new AbortController();
    pending.current = controller;
    setWriting(true);
    setFailed(false);
    try {
      const result = await api.post<ActivityCaseReview>(
        path + ('pinned' in body ? '/pins' : '/notes'),
        body,
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return false;
      client.setQueryData(key, result.data);
      return true;
    } catch (error) {
      if (!controller.signal.aborted) {
        setFailed(true);
        if ([401, 403, 404, 410].includes(requestStatus(error) ?? 0)) {
          if (onDenied) onDenied();
          else void query.refetch();
        }
      }
      return false;
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setWriting(false);
      }
    }
  }
  return { data, writing, failed, write, query };
}
