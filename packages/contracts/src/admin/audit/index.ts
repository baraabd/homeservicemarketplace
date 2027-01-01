// Admin audit log read.
//
//   GET /v1/admin/audit?type&userId&limit&cursor      — legacy (kept callable)
//   GET /v1/admin/audit-logs?actor&action&limit&cursor — Sprint 6.6 canonical
//
// Read-only — no write paths here. Mutations are written by the
// service layer of the admin sprints (6.1, 6.2, 6.3, 6.5).
//
// Sensitive keys in `metadata.previousValue` / `metadata.newValue`
// (JWT_SECRET, DATABASE_URL, refreshToken, STRIPE_SECRET)
// are redacted server-side to "<redacted>" before they leave the API.

// ─── Legacy surface ─────────────────────────────────────────────

export interface ListAuditEventsQuery {
  type?: string;
  userId?: string;
  limit?: number;
  cursor?: string;
}

export interface AdminAuditEvent {
  id: string;
  userId: string | null;
  type: string;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
}

export interface ListAuditEventsResponse {
  items: AdminAuditEvent[];
  nextCursor: string | null;
}

// ─── Sprint 6.6 canonical surface ───────────────────────────────

// Wire field names per the Sprint 6.6 spec: `actor` (admin user id)
// and `action` (audit type) instead of `userId` / `type`. The data
// is the same — just renamed for the admin lens.
export const ADMIN_AUDIT_CATEGORIES = [
  'SECURITY',
  'ADMINISTRATION',
  'IDENTITY',
  'FINANCE',
  'SUPPORT',
  'ACCESS',
] as const;
export type AdminAuditCategory = (typeof ADMIN_AUDIT_CATEGORIES)[number];

// Group by persisted event type before paging. A read of a financial page
// is an access event; a recorded settlement is a finance event.
export function adminAuditCategory(type: string): AdminAuditCategory {
  if (type === 'STAFF_WORK_ACCESS') return 'ACCESS';
  if (type === 'STAFF_WORK_DENIED' || type.startsWith('PRIMARY_ADMIN_')) return 'SECURITY';
  if (type === 'STAFF_REQUEST' || type.endsWith('_VIEWED') || type.endsWith('_READ'))
    return 'ACCESS';
  if (type.startsWith('MONEY_')) return 'FINANCE';
  if (type.startsWith('VERIFICATION_')) return 'IDENTITY';
  if (/^(ADMIN_)?(DISPUTE|SUPPORT)_/.test(type)) return 'SUPPORT';
  if (
    /^(LOGIN|LOGOUT|REFRESH|SESSION|MFA|OAUTH|OTP|PHONE|EMAIL|USER|ROLE|ADMIN_ACCESS|ADMIN_USER)_?/.test(
      type,
    )
  )
    return 'SECURITY';
  return 'ADMINISTRATION';
}

export interface ListAdminAuditLogsQuery {
  category?: AdminAuditCategory;
  requestId?: string;
  actor?: string;
  /** UTC instants bounding a local calendar range, inclusive start and exclusive end. */
  from?: string;
  until?: string;
  action?: string;
  limit?: number;
  cursor?: string;
}

export interface AdminAuditLog {
  id: string;
  actor: string | null;
  /** Current directory attributes, never inferred to be historical grants. */
  actorName?: string | null;
  actorRoles?: string[];
  category?: AdminAuditCategory;
  action: string;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
}

export interface ListAdminAuditLogsResponse {
  items: AdminAuditLog[];
  nextCursor: string | null;
}
