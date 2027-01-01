import type { AuthOtpChannel } from './iam/response/auth-channel.response';

/** Dedicated work accounts never inherit marketplace or administrator authority. */
export const STAFF_ROLES = [
  'support_agent',
  'content_manager',
  'provider_verifier',
  'operations_manager',
  'data_analyst',
  'internal_auditor',
  'accountant',
  'finance_manager',
  'marketing_manager',
  'security_officer',
  'admin_assistant',
  'hr_manager',
  'dispute_reader',
  'dispute_reviewer',
  'dispute_appeals',
  'dispute_evidence',
] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export const STAFF_GRANTS: Readonly<Record<StaffRole, readonly string[]>> = {
  support_agent: ['support:read', 'support:respond', 'staff:ticket:context'],
  content_manager: ['editorial:read', 'editorial:write', 'editorial:submit'],
  provider_verifier: ['staff:verification:queue', 'staff:verification:review'],
  operations_manager: ['staff:bookings:read'],
  data_analyst: ['staff:metrics:read'],
  internal_auditor: ['staff:audit:read'],
  accountant: ['staff:finance:read', 'staff:finance:settle'],
  finance_manager: ['staff:finance:read', 'staff:finance:approve', 'staff:finance:inspect'],
  marketing_manager: ['staff:campaigns:read', 'staff:campaigns:write'],
  security_officer: ['staff:security:read', 'staff:security:flag'],
  admin_assistant: ['staff:catalog:read'],
  hr_manager: ['staff:roster:read'],
  dispute_reader: ['dispute:read:any'],
  dispute_reviewer: [
    'dispute:read:any',
    'dispute:assign',
    'dispute:request',
    'dispute:propose',
    'dispute:decide',
    'dispute:close',
  ],
  dispute_appeals: ['dispute:read:any', 'dispute:appeal:decide'],
  dispute_evidence: ['dispute:evidence:view'],
};
export function isStaffRole(value: string): value is StaffRole {
  return Object.prototype.hasOwnProperty.call(STAFF_GRANTS, value);
}
export function hasStaffRole(roles: readonly string[]) {
  return roles.some((role) => isStaffRole(role) && !role.startsWith('dispute_'));
}
export function validStaffRoles(roles: readonly string[]) {
  const values = new Set(roles);
  if (!hasStaffRole(roles) || !roles.every(isStaffRole) || roles.length !== values.size)
    return false;
  const scopes = roles.filter((r) => r.startsWith('dispute_') && r !== 'dispute_evidence').length;
  if (scopes > 1 || (values.has('dispute_evidence') && scopes !== 1)) return false;
  if (scopes && !values.has('operations_manager') && !values.has('support_agent')) return false;
  if (values.has('accountant') && values.has('finance_manager')) return false;
  if ((values.has('internal_auditor') || values.has('security_officer')) && values.size !== 1)
    return false;
  return true;
}
export function effectiveStaffPermissions(roles: readonly string[]): string[] {
  return validStaffRoles(roles)
    ? [...new Set(roles.filter(isStaffRole).flatMap((r) => STAFF_GRANTS[r]))].sort()
    : [];
}
// The invite and the login form must refer to the same international contact.
export function isStaffPhoneNumber(value: string): boolean {
  return value.startsWith('+963') ? /^\+9639\d{8}$/u.test(value) : /^\+[1-9]\d{6,14}$/u.test(value);
}

export interface StaffMember {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string | null;
  roles: StaffRole[];
  version: number;
  status: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'EXPIRED';
  acceptedAt: string | null;
  invitationExpiresAt: string;
  expiresAt: string | null;
  activeSessions: number;
}
export interface StaffDirectory {
  otpChannel: AuthOtpChannel;
  members: StaffMember[];
  audit: Array<{
    id: string;
    action: string;
    actorId: string | null;
    targetId: string | null;
    createdAt: string;
    reason: string | null;
  }>;
}
export interface StaffInviteInput {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber?: string;
  expectedChannel?: AuthOtpChannel;
  roles: StaffRole[];
  expiresAt?: string | null;
  reason: string;
}
export interface StaffChangeInput {
  action: 'roles' | 'suspend' | 'restore' | 'revoke_sessions' | 'renew_invite' | 'add_phone';
  phoneNumber?: string;
  expectedVersion: number;
  roles?: StaffRole[];
  expiresAt?: string | null;
  reason: string;
}
export const STAFF_AREAS = [
  'support',
  'content',
  'verification',
  'operations',
  'analytics',
  'audit',
  'finance',
  'campaigns',
  'security',
  'catalog',
  'roster',
  'disputes',
] as const;
export type StaffArea = (typeof STAFF_AREAS)[number];
export type StaffAction =
  | 'claim'
  | 'release'
  | 'close'
  | 'escalate'
  | 'flag_event'
  | 'availability'
  | 'reply'
  | 'ticket_context'
  | 'save_draft'
  | 'submit_draft'
  | 'request_correction'
  | 'settle'
  | 'approve'
  | 'create_link'
  | 'inspect';
export interface StaffWorkItem {
  id: string;
  title: string;
  subtitle: string;
  status: string;
  updatedAt: string;
  version: string;
  fields: Array<{ label: string; value: string }>;
  actions: StaffAction[];
}
export interface StaffWorkResponse {
  roles: StaffRole[];
  permissions: string[];
  areas: StaffArea[];
  area: StaffArea;
  items: StaffWorkItem[];
  nextCursor: string | null;
  actions: StaffAction[];
  available?: boolean;
}
export interface StaffActionInput {
  action: StaffAction;
  id?: string;
  version?: string;
  data?: Record<string, unknown>;
}
export interface StaffActionResult {
  ok: true;
  fields?: StaffWorkItem['fields'];
  expiresAt?: string;
}
