import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import type {
  OrganicCalendar,
  OrganicPostInput,
  SearchConsoleReport,
  TrackingAdminQuery,
  TrackingEventItem,
  TrackingFunnels,
  TrackingLead,
  TrackingLeadDetail,
  TrackingLeadUpdate,
  TrackingLinkInput,
  TrackingLinkItem,
  TrackingList,
  TrackingOverview,
  TrackingRules,
  TrackingSettings,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-provider';

const endpoint = '/v1/admin/tracking';
const liveInterval = 15_000;
export const trackingKey = 'admin-tracking';
type Reports = {
  'search-console': SearchConsoleReport;
  'organic-posts': OrganicCalendar;
  overview: TrackingOverview;
  funnels: TrackingFunnels;
  leads: TrackingList<TrackingLead>;
  events: TrackingList<TrackingEventItem>;
  links: TrackingList<TrackingLinkItem>;
  config: TrackingSettings;
} & Record<`leads/${string}`, TrackingLeadDetail>;

export function accessDenied(error: unknown) {
  return isAxiosError(error) && [401, 403].includes(error.response?.status ?? 0);
}

/** Scope all protected queries by operator. Never reuse a previous filter's result. */
export function useReport<K extends keyof Reports>(
  path: K,
  params: TrackingAdminQuery = {},
  live = false,
) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [trackingKey, user?.id, path, params],
    queryFn: async ({ signal }) =>
      (await api.get<Reports[K]>(`${endpoint}/${path}`, { params, signal })).data,
    enabled: !!user?.roles.includes('admin'),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: path !== 'search-console' && path !== 'organic-posts',
    refetchInterval: (query) => (live && !query.state.error ? liveInterval : false),
    refetchIntervalInBackground: false,
  });
}

export function useReportUpdate<T>(write: (input: T) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: write,
    retry: false,
    onSuccess: () => client.invalidateQueries({ queryKey: [trackingKey] }),
  });
}

export const updateLead = ({ id, patch }: { id: string; patch: TrackingLeadUpdate }) =>
  api.patch(`${endpoint}/leads/${encodeURIComponent(id)}`, patch);
export const createLink = (input: TrackingLinkInput) => api.post(`${endpoint}/links`, input);
export const toggleLink = ({ id, isActive }: Pick<TrackingLinkItem, 'id' | 'isActive'>) =>
  api.patch(`${endpoint}/links/${encodeURIComponent(id)}`, { isActive });
export const updateRules = (rules: TrackingRules) => api.put(`${endpoint}/config`, rules);

export async function exportEvents(params: TrackingAdminQuery) {
  const response = await api.get<Blob>(`${endpoint}/events/export`, {
    params,
    responseType: 'blob',
  });
  if (!response.data.type.startsWith('text/csv')) throw new Error('TRACKING_EXPORT_TYPE');
  const url = URL.createObjectURL(response.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = `events-${params.from}-${params.to}.csv`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const saveOrganicPost = (draft: OrganicPostInput) =>
  api.put(endpoint + '/organic-posts', draft);
