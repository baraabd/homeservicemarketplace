import type {
  AdminAccessRequestReviewItem,
  AdminAccessRequestMutationResponse,
  AdminUserMutationResponse,
  UpdateUserRoleRequest,
  AdminUserSummary,
  ListAdminRolesResponse,
  ListAdminUsersQuery,
  ListAdminUsersResponse,
  UpdateUserStatusRequest,
} from '@homeservicemarketplace/contracts';

import { api } from '../api';

export const adminUsersQueryKeys = {
  root: ['admin', 'users'] as const,
  list: (filters: ListAdminUsersQuery) => ['admin', 'users', 'list', filters] as const,
  detail: (userId: string) => ['admin', 'users', 'detail', userId] as const,
  review: (id: string) => ['admin', 'access-requests', id] as const,
  roles: () => ['admin', 'roles'] as const,
};

// Admin user control API client (Sprint 6.1). Targets:
//   GET   /v1/admin/users
//   GET   /v1/admin/users/:userId
//   PATCH /v1/admin/users/:userId/status
//   PATCH /v1/admin/users/:userId/roles
//   GET   /v1/admin/roles
//
// All admin requests pass through axios with `withCredentials` so
// cookie-mode auth keeps working in the browser; the wire shape is
// the same as mobile-mode bearer auth (the backend folds CSRF).

export async function listAdminUsers(
  query: ListAdminUsersQuery = {},
): Promise<ListAdminUsersResponse> {
  const params: Record<string, string | number> = {};
  // Sprint 6.1 prefers `query` on the wire; fall back to `q` for
  // any caller still using the legacy alias.
  if (query.query) params.query = query.query;
  if (query.q && !query.query) params.q = query.q;
  if (query.status) params.status = query.status;
  if (query.role) params.role = query.role;
  if (query.limit !== undefined) params.limit = query.limit;
  if (query.cursor) params.cursor = query.cursor;
  const { data } = await api.get<ListAdminUsersResponse>('/v1/admin/users', { params });
  return data;
}

export async function getAdminUser(userId: string): Promise<AdminUserSummary> {
  const { data } = await api.get<AdminUserSummary>(`/v1/admin/users/${encodeURIComponent(userId)}`);
  return data;
}

export async function updateAdminUserStatus(
  userId: string,
  body: UpdateUserStatusRequest,
): Promise<AdminUserMutationResponse> {
  const { data } = await api.patch<AdminUserMutationResponse>(
    `/v1/admin/users/${encodeURIComponent(userId)}/status`,
    body,
  );
  return data;
}

export async function listAdminRoles(): Promise<ListAdminRolesResponse> {
  const { data } = await api.get<ListAdminRolesResponse>('/v1/admin/roles');
  return data;
}

export async function updateAdminUserRole(userId: string, body: UpdateUserRoleRequest) {
  const { data } = await api.patch<AdminUserMutationResponse>(
    `/v1/admin/users/${encodeURIComponent(userId)}/roles`,
    body,
  );
  return data.user;
}

// Administrator grants always go through the separate access review service.
export async function getAdminAccessRequest(requestId: string) {
  const { data } = await api.get<AdminAccessRequestReviewItem>(
    `/v1/admin/access-requests/${encodeURIComponent(requestId)}`,
  );
  return data;
}

export async function decideAdminAccessRequest(requestId: string, decision: 'approve' | 'reject') {
  await api.post<AdminAccessRequestMutationResponse>(
    `/v1/admin/access-requests/${encodeURIComponent(requestId)}/${decision}`,
    {},
  );
}
