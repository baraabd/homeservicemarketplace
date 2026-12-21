import type {
  AdminAnalyticsOverview,
  AdminAnalyticsRevenue,
  AnalyticsDateRangeQuery,
} from '@homeservicemarketplace/contracts';

import { api } from '../api';

export async function getAdminAnalyticsOverview(
  range: AnalyticsDateRangeQuery = {},
): Promise<AdminAnalyticsOverview> {
  const params: Record<string, string> = {};
  if (range.from) params.from = range.from;
  if (range.to) params.to = range.to;
  const { data } = await api.get<AdminAnalyticsOverview>('/v1/admin/analytics/overview', {
    params,
  });
  return data;
}

export async function getAdminAnalyticsRevenue(
  range: AnalyticsDateRangeQuery = {},
): Promise<AdminAnalyticsRevenue> {
  const params: Record<string, string> = {};
  if (range.from) params.from = range.from;
  if (range.to) params.to = range.to;
  const { data } = await api.get<AdminAnalyticsRevenue>('/v1/admin/analytics/revenue', {
    params,
  });
  return data;
}
