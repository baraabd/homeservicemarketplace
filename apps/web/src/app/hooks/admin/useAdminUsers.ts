import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ListAdminUsersQuery,
  UpdateUserRoleRequest,
  UpdateUserStatusRequest,
} from '@homeservicemarketplace/contracts';

import {
  adminUsersQueryKeys,
  getAdminUser,
  decideAdminAccessRequest,
  getAdminAccessRequest,
  updateAdminUserRole,
  listAdminRoles,
  listAdminUsers,
  updateAdminUserStatus,
} from '../../../lib/admin/admin-users-api';

import { technicalKeys } from '../../../lib/technical/technical-api';
import { adminProvidersQueryKeys } from './useAdminProviders';

// Admin user control hooks (Sprint 6.1).
//
// Polling is intentionally slower than provider-side surfaces — the
// admin doesn't need second-level freshness on a user list, and a
// faster cadence would burn through API rate budgets when several
// admins use the dashboard simultaneously.
const LIST_REFETCH_MS = 60_000;
const ROLES_REFETCH_MS = 5 * 60_000; // five minutes; role table is near-static

export { adminUsersQueryKeys };

export function useAdminUsers(filters: ListAdminUsersQuery = {}) {
  return useQuery({
    queryKey: adminUsersQueryKeys.list(filters),
    queryFn: () => listAdminUsers(filters),
    refetchInterval: LIST_REFETCH_MS,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });
}

export function useAdminUserDetail(userId: string | null | undefined) {
  return useQuery({
    queryKey: adminUsersQueryKeys.detail(userId ?? ''),
    queryFn: () => getAdminUser(userId!),
    enabled: Boolean(userId),
    staleTime: 0,
    gcTime: 0,
  });
}

export function useAdminRoles() {
  return useQuery({
    queryKey: adminUsersQueryKeys.roles(),
    queryFn: listAdminRoles,
    refetchInterval: ROLES_REFETCH_MS,
    staleTime: ROLES_REFETCH_MS,
  });
}

export function useUpdateAdminUserStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, body }: { userId: string; body: UpdateUserStatusRequest }) =>
      updateAdminUserStatus(userId, body),
    // R17-D: read back after ANY outcome — a refused or conflicting change
    // must show the server's current status, not the stale one.
    onSettled: (_data, _error, vars) => {
      // The list view + the detail drawer for THIS user both need to
      // refresh; invalidating the root catches every cached filter
      // permutation in one call.
      qc.invalidateQueries({ queryKey: adminUsersQueryKeys.root });
      qc.invalidateQueries({ queryKey: adminUsersQueryKeys.detail(vars.userId) });
    },
  });
}

export function usePendingAdminRequest(requestId: string | undefined) {
  return useQuery({
    queryKey: adminUsersQueryKeys.review(requestId ?? ''),
    queryFn: () => getAdminAccessRequest(requestId!),
    enabled: Boolean(requestId),
    gcTime: 0,
    retry: false,
  });
}

export type UserRoleIntent =
  | { body: UpdateUserRoleRequest }
  | { requestId: string; decision: 'approve' | 'reject' };

export function useUpdateAdminUserRole(userId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (intent: UserRoleIntent) => {
      if ('requestId' in intent) {
        await decideAdminAccessRequest(intent.requestId, intent.decision);
        return null;
      }
      return updateAdminUserRole(userId, intent.body);
    },
    retry: false,
    onSuccess: (user) => {
      if (user) client.setQueryData(adminUsersQueryKeys.detail(userId), user);
    },
    // Read back conflicts and changed permissions as well as successful writes.
    onSettled: async (_user, _error, intent) => {
      const refresh = [client.invalidateQueries({ queryKey: adminUsersQueryKeys.root })];
      if ('body' in intent && intent.body.role === 'technical') {
        refresh.push(
          client.invalidateQueries({ queryKey: adminUsersQueryKeys.roles() }),
          client.invalidateQueries({ queryKey: technicalKeys.assignees }),
        );
      }
      if ('body' in intent && intent.body.role === 'provider') {
        refresh.push(client.invalidateQueries({ queryKey: adminProvidersQueryKeys.root }));
      }
      await Promise.all(refresh);
    },
  });
}
