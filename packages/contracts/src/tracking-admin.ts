/** UTC calendar dates, both endpoints inclusive. Omit a filter for "all". */
export interface TrackingAdminQuery {
  from?: string;
  to?: string;
  role?: 'customer' | 'provider' | 'visitor';
  platform?: 'web' | 'ios' | 'android';
  source?: string;
  campaign?: string;
  linkId?: string;
  compare?: 'true' | 'false';
  search?: string;
  eventName?: string;
  category?: string;
  status?: 'stalled' | 'error' | 'help_requested' | TrackingLeadStatus;
  step?: string;
  reason?: string;
  cursor?: string;
  limit?: number;
}

export const TRACKING_KPIS = [
  'visits',
  'linkOpens',
  'fullSiteBrowsers',
  'installs',
  'customerSignups',
  'providerSignups',
  'abandoned',
  'stalledProviders',
] as const;
export type TrackingKpi = (typeof TRACKING_KPIS)[number];

export interface TrackingMetric {
  value: number;
  previous: number | null;
  deltaPercent: number | null;
  series: number[];
}

export interface TrackingOverview {
  canManage: boolean;
  metrics: Record<TrackingKpi, TrackingMetric>;
  uniqueVisitors: number;
  fullSitePercent: number;
  customerInstalls: number;
  providerInstalls: number;
  customerAbandoned: number;
  providerAbandoned: number;
}

export interface TrackingFunnelStep {
  step: string;
  count: number;
  conversionPercent: number | null;
  dropOffPercent: number | null;
  medianSeconds: number | null;
  averageSeconds: number | null;
}
export interface TrackingFunnels {
  customer: TrackingFunnelStep[];
  provider: TrackingFunnelStep[];
}

export interface TrackingList<T> {
  items: T[];
  nextCursor: string | null;
}

export interface TrackingEventItem {
  id: string;
  sessionId: string | null;
  userId: string | null;
  leadId: string | null;
  linkId: string | null;
  role: string;
  platform: string;
  eventName: string;
  eventCategory: string;
  occurredAt: string;
  pagePath: string | null;
  stepName: string | null;
  source: string | null;
  campaign: string | null;
  properties: Record<string, string | number | boolean>;
}

export type TrackingLeadStatus = 'in_progress' | 'abandoned' | 'needs_help' | 'completed';
export interface TrackingLead {
  publicCode?: string;
  id: string;
  sessionId: string;
  userId: string | null;
  role: string;
  contactMasked: string;
  status: string;
  lastCompletedStep: string | null;
  currentStep: string | null;
  hasTechnicalError: boolean;
  errorCount: number;
  lastErrorSummary: string | null;
  frictionReason: string | null;
  helpRequested: boolean;
  assignedAgentId: string | null;
  startedAt: string;
  lastActivityAt: string;
}

export interface TrackingLeadDetail extends TrackingLead {
  adminNotes: string | null;
  canRecover: boolean;
  timeline: TrackingList<TrackingEventItem>;
}

/** PATCH /leads/:id. Only verified registration may mark a lead completed. */
export interface TrackingLeadUpdate {
  status?: Exclude<TrackingLeadStatus, 'completed'>;
  assignedAgentId?: string | null;
  adminNotes?: string;
  requestRecovery?: boolean;
}

export interface TrackingLinkInput {
  slug: string;
  name: string;
  channel: string;
  campaign: string;
  /** Same-site path starting with a single slash. */
  destinationUrl: string;
  appDeepLink?: string;
}

export interface TrackingLinkItem extends Omit<TrackingLinkInput, 'appDeepLink'> {
  id: string;
  appDeepLink: string | null;
  isActive: boolean;
  clicks: number;
  visits: number;
  fullSiteBrowsers: number;
  installs: number;
  signups: number;
  conversionPercent: number | null;
}

export interface TrackingRules {
  fullSiteMinPages: number;
  fullSiteMinScrollPercent: number;
  fullSiteMinScrollPages: number;
  fullSiteMinSeconds: number;
  requiredPageGroups: string[];
  abandonedThresholdMinutes: number;
  providerHesitationSeconds: number;
}

export interface TrackingSettings extends TrackingRules {
  health: {
    mmpConfigured: boolean;
    recoveryConfigured: boolean;
    conversionConfigured: boolean;
    lastMmpAt: string | null;
    pending: number;
    deadLetters: number;
  };
  updatedAt: string;
}

/** Google Search Console values. CTR is a fraction, position is a weighted average. */
export interface SearchConsoleMetrics {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface SearchConsoleRow extends SearchConsoleMetrics {
  key: string;
}

export type SearchConsoleIssue =
  | 'not_configured'
  | 'invalid_config'
  | 'access_denied'
  | 'rate_limited'
  | 'unavailable';

/** null = no row disclosed for that period. Never default unknown traffic to zero. */
export interface SearchComparison {
  current: SearchConsoleMetrics | null;
  previous: SearchConsoleMetrics | null;
}

export interface SearchConsoleInsights {
  previousStart: string;
  previousEnd: string;
  site?: SearchComparison;
  syriaMobile?: SearchComparison;
  /** All devices in Syria, filtered by brand spelling before aggregation. */
  syriaBrand?: SearchComparison;
  syriaQueries?: Array<SearchComparison & { query: string }>;
  homeUrl: string;
  sitemap?: {
    state: 'not_listed' | 'pending' | 'errors' | 'processed' | 'unknown';
    errors?: number;
    warnings?: number;
    lastDownloaded?: string;
  };
  home?: {
    verdict: 'PASS' | 'FAIL' | 'NEUTRAL' | 'UNKNOWN';
    lastCrawlTime?: string;
    canonicalMatches?: boolean;
  };
  failures: Partial<
    Record<
      'site' | 'syriaMobile' | 'syriaBrand' | 'syriaQueries' | 'sitemap' | 'home',
      SearchConsoleIssue
    >
  >;
}

export type SearchConsoleReport =
  | { status: SearchConsoleIssue }
  | {
      status: 'ready';
      siteUrl: string;
      /** Inclusive Pacific calendar dates, plus a UTC retrieval timestamp. */
      startDate: string;
      endDate: string;
      fetchedAt: string;
      totals: SearchConsoleMetrics | null;
      /** Optional during a rolling upgrade. Each section fails independently. */
      insights?: SearchConsoleInsights;
      /** A subset of totals. Omitted on failure, null when no rows are reported. */
      aiTotals?: Omit<SearchConsoleMetrics, 'position'> | null;
      queries: SearchConsoleRow[];
      brandQueries: SearchConsoleRow[];
      /** Distinguish an unavailable brand filter from a successful empty table. */
      brandQueriesIssue?: SearchConsoleIssue;
      pages: SearchConsoleRow[];
      countries: SearchConsoleRow[];
    };
