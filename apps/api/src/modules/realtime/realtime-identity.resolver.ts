import { Injectable } from '@nestjs/common';
import type { ProviderProfileStatus } from '@homeservicemarketplace/database';
import { ProviderCapability } from '@homeservicemarketplace/contracts';

import { ProviderProfileRepository } from '../../infrastructure/persistence/bids/provider-profile.repository';
import { FreshReadBatch } from '../../infrastructure/persistence/fresh-read-batch';
import { UserRepository } from '../../infrastructure/persistence/iam/user.repository';
import { RoleRepository } from '../../infrastructure/persistence/iam/role.repository';
import { ProviderCapabilityService } from '../provider/capability/provider-capability.service';

// Current authorization facts come from the same durable roles, permissions
// and provider capabilities used by REST. Resolve at handshake, sensitive
// subscription/delivery and periodic recheck; caching token claims or grants
// here would keep revoked access alive after a missed security notification.

export interface RealtimeIdentity {
  roles: string[];
  permissions: string[];
  providerProfileId: string | null;
  providerStatus: ProviderProfileStatus | null;
  mayViewMarketplace: boolean;
}

@Injectable()
export class RealtimeIdentityResolver {
  constructor(
    private readonly users: UserRepository,
    private readonly providerProfiles: ProviderProfileRepository,
    private readonly roleRepository: RoleRepository,
    private readonly capabilities: ProviderCapabilityService,
  ) {}

  private readonly identities = new FreshReadBatch<string, RealtimeIdentity>(async (ids) => {
    if (ids.length === 1) return [await this.resolveOne(ids[0]!)];
    const rows = await this.users.realtimeIdentities(ids);
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.map((id) => {
      const account = byId.get(id);
      const grants = account?.userRoles ?? [];
      const roles = grants.map(({ role }) => role.name);
      const permissions = grants.flatMap(({ role }) =>
        role.rolePermissions.map(({ permission }) => permission.key),
      );
      const profile = account?.providerProfile;
      const live = profile && !profile.deletedAt ? profile : null;
      return {
        roles,
        permissions,
        providerProfileId: live?.id ?? null,
        providerStatus: live?.status ?? null,
        mayViewMarketplace: Boolean(
          account &&
          live &&
          roles.includes('provider') &&
          this.capabilities.canFromProjection(
            { ...live, user: account },
            ProviderCapability.ViewMarketplace,
          ),
        ),
      };
    });
  });

  // A chat participant gate has already checked current profile ownership and
  // booking access. The remaining lookup needs current role names only.
  private readonly memberships = new FreshReadBatch<string, Pick<RealtimeIdentity, 'roles'>>(
    async (ids) => {
      const rows = await this.users.listRoleNamesForUsers(ids);
      const roles = new Map<string, string[]>();
      for (const { userId, role } of rows) {
        const names = roles.get(userId) ?? [];
        names.push(role.name);
        roles.set(userId, names);
      }
      return ids.map((id) => ({ roles: roles.get(id) ?? [] }));
    },
  );

  resolve(userId: string): Promise<RealtimeIdentity>;
  resolve(userId: string, scope: 'roles'): Promise<Pick<RealtimeIdentity, 'roles'>>;
  resolve(userId: string, scope?: 'roles'): Promise<Pick<RealtimeIdentity, 'roles'>> {
    return scope === 'roles' ? this.memberships.get(userId) : this.identities.get(userId);
  }

  private async resolveOne(userId: string): Promise<RealtimeIdentity> {
    const [roleRows, profile, permissions, mayViewMarketplace] = await Promise.all([
      this.users.listRoles(userId),
      this.providerProfiles.findByUserId(userId),
      this.roleRepository.listPermissionKeysForUser(userId),
      this.capabilities.can(userId, ProviderCapability.ViewMarketplace),
    ]);

    const roles = roleRows.filter((r) => r.role.deletedAt === null).map((r) => r.role.name);
    return {
      roles,
      permissions,
      providerProfileId: profile?.id ?? null,
      providerStatus: profile?.status ?? null,
      mayViewMarketplace: roles.includes('provider') && mayViewMarketplace,
    };
  }
}

// Legacy security-bus status eviction signal. Admission and every protected
// delivery additionally use current provider capabilities and role above.
export function providerMayJoinMarketplaceRooms(
  status: ProviderProfileStatus | null,
): status is 'ACTIVE' {
  return status === 'ACTIVE';
}

// Admin room membership is decided by the CURRENT role assignment, never by
// the token's `roles` claim.
export function hasAdminAccess(roles: readonly string[], permissions: readonly string[]): boolean {
  // The admin provider review reads require BOTH current role and this grant.
  // Removing a permission must take effect even if the role name survives.
  return roles.includes('admin') && permissions.includes('user:read:any');
}
