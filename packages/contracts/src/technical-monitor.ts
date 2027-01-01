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
/** Diagnostic UI context only; it is never evidence of a user's permissions. */
export const TECHNICAL_APPLICATIONS = [
  'SEEKER',
  'PROVIDER',
  'ADMIN',
  'TECHNICAL',
  'UNKNOWN',
] as const;
export type TechnicalApplication = (typeof TECHNICAL_APPLICATIONS)[number];
export const TECHNICAL_APPLICATION_HEADER = 'X-HSM-Application';
export const TECHNICAL_PAGE_HEADER = 'X-HSM-Page';
export const TECHNICAL_INCIDENT_SCOPES = ['active', 'critical', 'unassigned', 'resolved'] as const;
export type TechnicalIncidentScope = (typeof TECHNICAL_INCIDENT_SCOPES)[number];
export const TECHNICAL_HTTP_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
] as const;
export const TECHNICAL_ERROR_TYPES = [
  'TypeError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'URIError',
  'Error',
  'ChunkLoadError',
  'AbortError',
] as const;
export const TECHNICAL_SCRIPTS = [
  'AuthPages.tsx',
  'TechnicalMonitor.tsx',
  'HomeScreen.tsx',
  'App.tsx',
  'main.tsx',
  'bootstrap.tsx',
  'AdminPage.js',
  'AuthPages.js',
  'HomePage.js',
  'ProviderPage.js',
  'JobWizardModal.js',
  'TechnicalMonitor.js',
  'TechnicalAccounts.js',
  'TechnicalPortal.js',
  'bootstrap.js',
  'index.js',
  'vendor.js',
  'bundle.js',
] as const;

/** A single failure observation. No arbitrary console text, stack, headers, URLs or payloads. */
export interface TechnicalIncidentDiagnostics {
  method?: (typeof TECHNICAL_HTTP_METHODS)[number];
  durationMs?: number;
  page?: string;
  errorType?: (typeof TECHNICAL_ERROR_TYPES)[number];
  script?: (typeof TECHNICAL_SCRIPTS)[number];
  line?: number;
  column?: number;
  online?: boolean;
}
export const TECHNICAL_ONBOARDING_STEPS = [
  'BASICS_IDENTITY',
  'SERVICES_EXPERIENCE',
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
  'request_intake_save',
  'request_intake_assist',
  'request_intake_review',
  'request_publish',
  'request_media_upload',
  'request_media_confirm',
  'realtime_connection',
  'realtime_delivery',
  'voice_connection',
  'avatar_upload',
  'reverse_geocode',
  'query_load',
  'mutation_execute',
  'client_action',
  'pagination_overlap',
  'asset_load',
] as const;
export type TechnicalOperation = (typeof TECHNICAL_OPERATIONS)[number];

/** Fixed codes and route templates only. Never send message bodies, stack traces or credentials. */
export interface TechnicalIncidentReportRequest {
  source: 'FRONTEND';
  application?: TechnicalApplication;
  code: TechnicalErrorCode;
  route: string;
  operation?: TechnicalOperation;
  onboardingStep?: TechnicalOnboardingStep;
  statusCode?: number;
  requestId?: string;
  release?: string;
  diagnostics?: TechnicalIncidentDiagnostics;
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
  publicCode?: string;
  /** Most recent operation when available, including on shared API routes. */
  operation?: TechnicalOperation | null;
  /** App of the latest occurrence. A shared endpoint may affect other apps too. */
  application?: TechnicalApplication;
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
  /** Optional for rolling upgrades; new servers return UNKNOWN when origin is unavailable. */
  application?: TechnicalApplication;
  statusCode: number | null;
  requestId: string | null;
  operation: TechnicalOperation | null;
  onboardingStep: TechnicalOnboardingStep | null;
  release: string | null;
  diagnosticCode: string | null;
  diagnostics?: TechnicalIncidentDiagnostics;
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
  scope?: TechnicalIncidentScope;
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
