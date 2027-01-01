// Canonical reference definitions shared by development fixtures and the
// production initializer. This module creates no client and performs no writes.

interface RoleSpec {
  name: string;
  description: string;
}

interface PermissionSpec {
  key: string;
  description: string;
}

export const TECHNICAL_SYSTEM_ROLE = {
  name: 'technical',
  description: 'Restricted technical incident response team',
} as const;

export const SYSTEM_ROLES: RoleSpec[] = [
  { name: 'customer', description: 'End user who books services' },
  { name: 'provider', description: 'Operator who lists and fulfils services' },
  { name: 'admin', description: 'Platform administrator' },
  TECHNICAL_SYSTEM_ROLE,
];

export const PERMISSIONS: PermissionSpec[] = [
  {
    key: 'outbox:replay',
    description: 'Replay dead-lettered outbox events (audited, rate-limited)',
  },
  { key: 'audit:read', description: 'Read administrative activity records' },
  { key: 'portfolio:read', description: 'Read provider portfolio submissions for review' },
  { key: 'portfolio:review', description: 'Approve or reject provider portfolio publication' },
  { key: 'reviews:read', description: 'Read customer reviews of bookings for moderation' },
  { key: 'reviews:moderate', description: 'Hide or restore a customer review' },
  { key: 'support:read', description: 'Read support tickets and their messages' },
  { key: 'support:respond', description: 'Reply to, close or reopen a support ticket' },
  { key: 'user:read:self', description: 'Read own user profile' },
  { key: 'user:write:self', description: 'Update own user profile' },
  { key: 'user:read:any', description: 'Read any user profile (admin)' },
  { key: 'user:write:any', description: 'Update any user profile (admin)' },
  { key: 'role:read', description: 'Read roles' },
  { key: 'role:write', description: 'Manage roles (admin)' },
  { key: 'permission:read', description: 'Read permissions' },
  { key: 'permission:write', description: 'Manage permissions (admin)' },
  // Phase 4 — granting admin access is a NARROWER capability than "is an
  // admin". It gates POST /v1/admin/access-requests/:id/approve|reject, so the
  // ability to mint new administrators can later be withheld from a day-to-day
  // admin role without touching the controller. Seeded onto `admin` today
  // because there is only one admin role.
  { key: 'admin:access:grant', description: 'Approve or reject admin access requests' },
  // Independently revocable global-policy capability; does not follow verification:decide.
  {
    key: 'verification:policy:manage',
    description: 'Read, publish and retire verification policies',
  },
  // Sprint 9B — reading a RESTRICTED identity document is a narrower
  // capability than "is an admin", for the same reason admin:access:grant is.
  //
  // Every admin being able to open every passport makes the access audit
  // meaningless: "who looked at this document?" answers "anyone on the team".
  // Holding it separately means the ability can be withheld from a day-to-day
  // admin role without touching a controller, and the audit trail names a
  // meaningfully smaller set of people.
  //
  // Seeded onto `admin` today because there is only one admin role. Splitting
  // it onto a dedicated reviewer role is a Product/Security decision, recorded
  // in the Sprint 9B report rather than guessed at here.
  {
    key: 'verification:evidence:view',
    description: 'Open restricted provider identity evidence',
  },
  // Deciding on a case is separate again from SEEING the evidence: a trainee
  // reviewer may need to read documents without the authority to approve.
  {
    key: 'verification:decide',
    description: 'Approve, reject or otherwise decide a provider verification case',
  },
];

// R24 definitions are deliberately separate from PERMISSIONS: registration
// and role grants are independent allowlists. Registering a money
// capability must never grant it to any real role, even after repeated seeds.
export const UNGRANTED_MONEY_PERMISSIONS: PermissionSpec[] = [
  {
    key: 'money:purchase:self',
    description: 'Request server-priced purchases for the authenticated provider',
  },
  {
    key: 'money:read:self',
    description: 'Read the authenticated provider subscription money records',
  },
  {
    key: 'money:refund:request:self',
    description: 'Request review of a refund for an owned confirmed subscription payment',
  },
  { key: 'money:review:read', description: 'Read subscription money review projections' },
  { key: 'money:reconciliation:run', description: 'Request bounded sandbox reconciliation runs' },
  { key: 'money:reconciliation:review', description: 'Propose reconciliation exception decisions' },
  {
    key: 'money:reconciliation:approve',
    description: 'Independently approve reconciliation resolution',
  },
  { key: 'money:receipt:view', description: 'Read audited private subscription receipts' },
  {
    key: 'money:receipt:settlement',
    description: 'Record independently permitted incoming subscription settlement evidence',
  },
  {
    key: 'money:receipt:review',
    description: 'Accept verified restricted subscription receipt evidence',
  },
  {
    key: 'money:refund:review',
    description: 'Invoke configured refund policy and transport orchestration',
  },
];

export const ROLE_PERMISSIONS: Record<string, string[]> = {
  // Technical sessions are explicitly restricted by the HTTP and realtime boundaries.
  // No marketplace, user-management or financial permission is implied by membership.
  technical: [],
  customer: ['user:read:self', 'user:write:self'],
  provider: ['user:read:self', 'user:write:self'],
  // Operator replay is registered, never automatically granted (G1/R22).
  admin: [
    'audit:read',
    'portfolio:read',
    'portfolio:review',
    'reviews:read',
    'reviews:moderate',
    'support:read',
    'support:respond',
    'user:read:self',
    'user:write:self',
    'user:read:any',
    'user:write:any',
    'role:read',
    'role:write',
    'permission:read',
    'permission:write',
    'admin:access:grant',
    'verification:policy:manage',
    'verification:evidence:view',
    'verification:decide',
  ],
};
