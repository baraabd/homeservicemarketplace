import {
  TRACKING_KPIS,
  type TrackingOverview,
  type SearchConsoleReport,
  type TrackingLeadDetail,
  type TrackingEventItem,
  type TrackingSettings,
  type TrackingFunnels,
} from '@homeservicemarketplace/contracts';

const dailyCounts = [2, 8, 1, 7, 5, 4, 0];
export const overview: TrackingOverview = {
  canManage: true,
  metrics: Object.fromEntries(
    TRACKING_KPIS.map((key, index) => [
      key,
      {
        value: index === 0 ? 27 : 1,
        previous: 2,
        deltaPercent: index === 0 ? 1250 : -50,
        series: index === 0 ? dailyCounts : [0, 0, 1, 0, 0, 0, 0],
      },
    ]),
  ) as TrackingOverview['metrics'],
  uniqueVisitors: 22,
  fullSitePercent: 3.7,
  customerInstalls: 0,
  providerInstalls: 1,
  customerAbandoned: 1,
  providerAbandoned: 0,
};
export const eventItem: TrackingEventItem = {
  id: 'event-1',
  sessionId: 'session-1',
  leadId: 'c271cd4f-1108-4103-9aed-7a8efed39211',
  userId: null,
  linkId: null,
  role: 'provider',
  platform: 'android',
  eventName: 'registration_error',
  eventCategory: 'error',
  occurredAt: '2026-12-29T16:24:30.000Z',
  pagePath: '/provider/onboarding',
  stepName: 'documents_uploaded',
  source: 'social',
  campaign: 'Winter',
  properties: { error_code: 'document_upload_failed', http_status: 503 },
};
export const lead: TrackingLeadDetail = {
  id: eventItem.leadId!,
  sessionId: 'session-1',
  userId: null,
  role: 'provider',
  contactMasked: '+963****42',
  status: 'needs_help',
  lastCompletedStep: 'category_selected',
  currentStep: 'documents_uploaded',
  hasTechnicalError: true,
  errorCount: 1,
  lastErrorSummary: 'document_upload_failed',
  frictionReason: 'document_upload_issue',
  helpRequested: true,
  assignedAgentId: null,
  startedAt: '2026-12-29T16:20:00.000Z',
  lastActivityAt: eventItem.occurredAt,
  adminNotes: null,
  canRecover: true,
  timeline: { items: [eventItem], nextCursor: null },
};
export const settings: TrackingSettings = {
  fullSiteMinPages: 5,
  fullSiteMinScrollPercent: 75,
  fullSiteMinScrollPages: 3,
  fullSiteMinSeconds: 120,
  requiredPageGroups: ['home', 'services'],
  abandonedThresholdMinutes: 30,
  providerHesitationSeconds: 90,
  health: {
    mmpConfigured: false,
    recoveryConfigured: true,
    conversionConfigured: false,
    lastMmpAt: null,
    pending: 2,
    deadLetters: 0,
  },
  updatedAt: eventItem.occurredAt,
};
const start = {
  step: 'signup_started',
  count: 10,
  conversionPercent: 70,
  dropOffPercent: 30,
  medianSeconds: 11,
  averageSeconds: 14,
};
const contact = {
  step: 'contact_entered',
  count: 7,
  conversionPercent: null,
  dropOffPercent: null,
  medianSeconds: null,
  averageSeconds: null,
};
export const funnels: TrackingFunnels = { customer: [start, contact], provider: [start, contact] };

const searchMetric = { clicks: 5, impressions: 80, ctr: 0.0625, position: 2.4 };
export const searchReport = {
  status: 'ready',
  siteUrl: 'sc-domain:bamrak.com',
  startDate: '2026-11-30',
  endDate: '2026-12-27',
  fetchedAt: '2026-12-30T06:00:00Z',
  totals: { clicks: 10, impressions: 200, ctr: 0.05, position: 6.7 },
  aiTotals: { clicks: 1, impressions: 50, ctr: 0.02 },
  brandQueries: [{ key: 'بأمرك سوريا', ...searchMetric }],
  queries: [{ key: 'خدمات منزلية', ...searchMetric }],
  pages: [{ key: 'https://bamrak.com/cities/damascus/electrical', ...searchMetric }],
  countries: [{ key: 'SYR', ...searchMetric }],
} satisfies SearchConsoleReport;
