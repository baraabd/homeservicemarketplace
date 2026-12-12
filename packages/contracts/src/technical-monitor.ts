export const TECHNICAL_INCIDENT_STATUSES = [
  'OPEN',
  'ACKNOWLEDGED',
  'IN_PROGRESS',
  'RESOLVED',
] as const;
export type TechnicalIncidentStatus = (typeof TECHNICAL_INCIDENT_STATUSES)[number];
export const TECHNICAL_INCIDENT_PRIORITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
export type TechnicalIncidentPriority = (typeof TECHNICAL_INCIDENT_PRIORITIES)[number];
export const TECHNICAL_ERROR_CODES = [
  'DEPENDENCY_UNAVAILABLE',
  'INTERNAL_ERROR',
  'NETWORK_ERROR',
  'UPLOAD_NETWORK_ERROR',
  'UPLOAD_FAILED',
  'CLIENT_RUNTIME_ERROR',
  'CLIENT_UNHANDLED_REJECTION',
  'REQUEST_TIMEOUT',
] as const;
export type TechnicalErrorCode = (typeof TECHNICAL_ERROR_CODES)[number];
export const TECHNICAL_ONBOARDING_STEPS = [
  'BASIC_INFO',
  'SERVICES',
  'WORK_AREA',
  'WORKING_HOURS',
  'PORTFOLIO',
  'PUBLIC_PROFILE',
  'REVIEW_SUBMISSION',
  'IDENTITY',
  'LOCATION',
  'SPECIALTIES',
  'EXPERIENCE',
  'AVAILABILITY',
  'PROFILE',
  'CONSENT',
  'REVIEW',
] as const;
export type TechnicalOnboardingStep = (typeof TECHNICAL_ONBOARDING_STEPS)[number];
export const TECHNICAL_OPERATIONS = [
  'portfolio_upload',
  'portfolio_save',
  'availability_save',
  'public_profile_save',
  'onboarding_save',
  'onboarding_submit',
  'api_request',
  'page_render',
] as const;
export type TechnicalOperation = (typeof TECHNICAL_OPERATIONS)[number];

/** Fixed codes and route templates only. Never send message bodies, stack traces or credentials. */
export interface TechnicalIncidentReportRequest {
  source: 'FRONTEND';
  code: TechnicalErrorCode;
  route: string;
  operation?: TechnicalOperation;
  onboardingStep?: TechnicalOnboardingStep;
  statusCode?: number;
  requestId?: string;
  release?: string;
}
export interface TechnicalIncidentReportResponse {
  id: string;
  incidentId: string;
  occurrenceId: string;
}
export interface TechnicalTeamMember {
  id: string;
  displayName: string;
}
export interface TechnicalIncidentSummary {
  id: string;
  number: number;
  title: string;
  code: TechnicalErrorCode;
  route: string;
  status: TechnicalIncidentStatus;
  priority: TechnicalIncidentPriority;
  occurrenceCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  assignee: TechnicalTeamMember | null;
  version: number;
}
export interface TechnicalIncidentOccurrence {
  id: string;
  source: 'SERVER' | 'FRONTEND';
  statusCode: number | null;
  requestId: string | null;
  operation: TechnicalOperation | null;
  onboardingStep: TechnicalOnboardingStep | null;
  release: string | null;
  diagnosticCode: string | null;
  createdAt: string;
}
export interface TechnicalIncidentEvent {
  id: string;
  action: 'CREATED' | 'UPDATED' | 'REOPENED' | 'ESCALATED';
  actor: TechnicalTeamMember | null;
  status: TechnicalIncidentStatus;
  priority: TechnicalIncidentPriority;
  assignee: TechnicalTeamMember | null;
  resolutionCode: string | null;
  note: string | null;
  createdAt: string;
}
export interface TechnicalIncidentDetail extends TechnicalIncidentSummary {
  occurrences: TechnicalIncidentOccurrence[];
  timeline: TechnicalIncidentEvent[];
  /** Detail is bounded; total occurrence count remains available above. */
  hasMoreOccurrences: boolean;
  hasMoreEvents: boolean;
}
export interface TechnicalIncidentListQuery {
  status?: TechnicalIncidentStatus;
  priority?: TechnicalIncidentPriority;
  search?: string;
  page?: number;
  pageSize?: number;
  assigneeId?: string;
}
export interface TechnicalIncidentListResponse {
  items: TechnicalIncidentSummary[];
  total: number;
  page: number;
  pageSize: number;
}
export interface TechnicalIncidentStats {
  active: number;
  critical: number;
  unassigned: number;
  resolved: number;
  occurrencesLast24Hours: number;
}
export const TECHNICAL_RESOLUTION_CODES = [
  'FIX_DEPLOYED',
  'CONFIGURATION_REPAIRED',
  'DEPENDENCY_RECOVERED',
  'DUPLICATE',
  'NOT_REPRODUCIBLE',
] as const;
export type TechnicalResolutionCode = (typeof TECHNICAL_RESOLUTION_CODES)[number];
export interface TechnicalIncidentUpdateRequest {
  expectedVersion: number;
  status?: TechnicalIncidentStatus;
  priority?: TechnicalIncidentPriority;
  assigneeId?: string | null;
  resolutionCode?: TechnicalResolutionCode;
  note?: string;
}
export interface TechnicalAccountCreateRequest {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
}
export interface TechnicalAccountSummary extends TechnicalTeamMember {
  email: string;
  active: boolean;
  createdAt: string;
}
export interface TechnicalAccountUpdateRequest {
  active?: boolean;
  password?: string;
}
