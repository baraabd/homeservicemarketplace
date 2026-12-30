export const TRACKING_CUSTOMER_STEPS = [
  'signup_started',
  'contact_entered',
  'otp_sent',
  'otp_verified',
  'preferences_set',
  'signup_completed',
] as const;
export const TRACKING_PROVIDER_STEPS = [
  'signup_started',
  'contact_entered',
  'otp_sent',
  'otp_verified',
  'category_selected',
  'documents_uploaded',
  'service_area_set',
  'signup_completed',
] as const;
export const TRACKING_PAGE_GROUPS = [
  'home',
  'services',
  'service_detail',
  'pricing',
  'how_it_works',
  'faq',
  'about',
  'legal',
  'auth',
  'other',
] as const;
export const TRACKING_REASONS = [
  'did_not_understand_steps',
  'otp_problem',
  'document_upload_issue',
  'technical_error',
  'will_complete_later',
] as const;
export const TRACKING_CATEGORIES = [
  'visit',
  'link',
  'engagement',
  'app_install',
  'registration',
  'friction',
  'error',
  'admin_audit',
] as const;
export const TRACKING_ERRORS = [
  'otp_delivery_failed',
  'otp_invalid_or_expired',
  'document_upload_failed',
  'validation_loop',
  'api_timeout',
  'server_5xx',
] as const;
export const TRACKING_FRICTION = [
  'hesitation',
  'step_backtrack',
  'rage_click',
  'dead_click',
  'exit_intent_on_signup',
] as const;
export const TRACKING_DESTINATIONS = [
  '/',
  '/select',
  '/signup',
  '/login',
  '/tools',
  '/explore',
  '/explore/pro',
  '/explore/directory',
  '/home',
  '/provider',
  '/provider/onboarding',
] as const;
export const TRACKING_SCROLL = [25, 50, 75, 90] as const;
export const TRACKING_BATCH_LIMIT = 25;
export type TrackingStep =
  | (typeof TRACKING_CUSTOMER_STEPS)[number]
  | (typeof TRACKING_PROVIDER_STEPS)[number];
export type TrackingReason = (typeof TRACKING_REASONS)[number];
export type TrackingPageGroup = (typeof TRACKING_PAGE_GROUPS)[number];
export type TrackingPlatform = 'web' | 'ios' | 'android';
export type TrackingRole = 'customer' | 'provider' | 'visitor';
export type TrackingUtm = Partial<
  Record<
    'source' | 'medium' | 'campaign' | 'content' | 'term' | 'gclid' | 'fbclid' | 'ttclid',
    string
  >
>;
export interface TrackingContext {
  path: string;
  referrer?: string;
  utm_first: TrackingUtm;
  utm_last: TrackingUtm;
  device_type?: string;
  os?: string;
  browser?: string;
  locale?: string;
  link_slug?: string;
}
export interface TrackingSessionInput {
  session_id: string;
  session_token: string;
  anonymous_id: string;
  install_id?: string;
  platform: TrackingPlatform;
  role: TrackingRole;
  consent_granted: true;
  marketing_consent: boolean;
  recovery_consent: boolean;
  context: TrackingContext;
}
export type TrackingSignal =
  | {
      event_name: 'page_view';
      event_category: 'visit';
      properties: {
        page_view_id: string;
        path: string;
        page_group: TrackingPageGroup;
        title?: string;
        active_duration_ms?: number;
      };
    }
  | {
      event_name: 'scroll_depth';
      event_category: 'engagement';
      properties: { page_view_id: string; path: string; depth: (typeof TRACKING_SCROLL)[number] };
    }
  | {
      event_name: 'engagement_heartbeat';
      event_category: 'engagement';
      properties: { page_view_id: string; path: string; active_duration_ms: number };
    }
  | { event_name: 'link_opened'; event_category: 'link'; properties: { link_slug: string } }
  | {
      event_name: 'registration_error';
      event_category: 'error';
      properties: {
        step_name: TrackingStep;
        error_code: (typeof TRACKING_ERRORS)[number];
        error_category?: string;
        field_name?: string;
        http_status?: number;
        network_type?: string;
        trace_id?: string;
      };
    }
  | {
      event_name: 'ux_friction_detected';
      event_category: 'friction';
      properties: {
        step_name: TrackingStep;
        kind: (typeof TRACKING_FRICTION)[number];
        hesitation_ms?: number;
      };
    };
export type TrackingClientEvent = TrackingSignal & {
  event_id: string;
  idempotency_key: string;
  schema_version: '1.0.0';
  occurred_at: string;
};
