import { useQuery } from '@tanstack/react-query';
import type { AnalyticsDateRangeQuery } from '@homeservicemarketplace/contracts';

import {
  getAdminAnalyticsOverview,
  getAdminAnalyticsRevenue,
  getAdminGuestFunnel,
} from '../../../lib/admin/admin-analytics-api';

const REFETCH_MS = 60_000;

export const adminAnalyticsQueryKeys = {
  root: ['admin', 'analytics'] as const,
  guestFunnel: (range: AnalyticsDateRangeQuery) =>
    ['admin', 'analytics', 'guest-funnel', range] as const,
  overview: (range: AnalyticsDateRangeQuery) => ['admin', 'analytics', 'overview', range] as const,
  revenue: (range: AnalyticsDateRangeQuery) => ['admin', 'analytics', 'revenue', range] as const,
};

export function useAdminAnalyticsOverview(range: AnalyticsDateRangeQuery = {}) {
  return useQuery({
    queryKey: adminAnalyticsQueryKeys.overview(range),
    queryFn: () => getAdminAnalyticsOverview(range),
    refetchInterval: REFETCH_MS,
    staleTime: 15_000,
  });
}

export function useAdminAnalyticsRevenue(range: AnalyticsDateRangeQuery = {}) {
  return useQuery({
    queryKey: adminAnalyticsQueryKeys.revenue(range),
    queryFn: () => getAdminAnalyticsRevenue(range),
    refetchInterval: REFETCH_MS,
    staleTime: 15_000,
  });
}

export function useAdminGuestFunnel(range: AnalyticsDateRangeQuery) {
  return useQuery({
    queryKey: adminAnalyticsQueryKeys.guestFunnel(range),
    queryFn: ({ signal }) => getAdminGuestFunnel(range, signal),
    staleTime: 15_000,
    retry: false,
  });
}
