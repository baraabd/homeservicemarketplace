import type { AdminUserStatus } from './list-admin-users.query';

// PATCH /v1/admin/users/:userId/status
//
// Sprint 6.1 canonical wire shape. Replaces the legacy POST
// /:userId/suspend + POST /:userId/restore pair (which stays callable
// for backward compat). ACTIVE restores access (`isActive=true`); an account
// without a verified email or phone remains PENDING_VERIFICATION until its
// owner completes verification. SUSPENDED / LOCKED disable access. Direct
// PENDING_VERIFICATION / DELETED requests are rejected: this action cannot
// remove contact verification or delete an account.
//
// Only the length of an optional `reason` is recorded in audit metadata,
// alongside the previous and resulting account status.
export interface UpdateUserStatusRequest {
  status: Exclude<AdminUserStatus, 'PENDING_VERIFICATION' | 'DELETED'>;
  reason?: string | null;
}
