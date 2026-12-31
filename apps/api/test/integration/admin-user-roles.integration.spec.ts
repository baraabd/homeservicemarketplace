import type {
  AdminAccessRequestSummary,
  AdminUserMutationResponse,
  AdminUserSummary,
  UpdateUserRoleRequest,
} from '@homeservicemarketplace/contracts';
import { disputeHttpApp, httpSession, type DisputeHttpApp } from '../support/dispute-http-app';

// The shared HTTP fixture holds the seed and provider-lifecycle advisory locks.
// All edits below are scoped to its synthetic users and their private roles.
const enabled = process.env.RUN_DB_INTEGRATION === '1' && process.env.RUN_REDIS_INTEGRATION === '1';
const suite = enabled ? describe : describe.skip;
type Session = ReturnType<typeof httpSession>;

suite('Admin role management through AppModule, OTP cookies, PostgreSQL and Redis', () => {
  jest.setTimeout(240_000);
  let h: DisputeHttpApp;
  let admin: Session;

  beforeAll(async () => {
    h = await disputeHttpApp({ primaryAdmin: 'reviewer' });
    const { db, users } = h.fixture;
    // The dispute fixture uses a legacy seeker alias and an additional private
    // role. Give our three targets the same memberships as real sign-ups.
    const customer = await db.role.findUniqueOrThrow({ where: { name: 'customer' } });
    await db.userRole.deleteMany({
      where: {
        userId: { in: [users.seeker, users.outsider, users.independent] },
        role: { name: { not: 'admin' } },
      },
    });
    await db.userRole.createMany({
      data: [users.seeker, users.outsider, users.independent].map((userId) => ({
        userId,
        roleId: customer.id,
      })),
    });
    admin = await httpSession(h).login(users.reviewer);
  });

  afterAll(async () => {
    if (!h) return;
    try {
      await h.fixture.db.providerProfile.deleteMany({ where: { userId: h.fixture.users.seeker } });
    } finally {
      await h.dispose();
    }
  });

  async function detail(userId: string) {
    const response = await admin.request<AdminUserSummary>(`/v1/admin/users/${userId}`);
    expect(response.status).toBe(200);
    return response.body;
  }

  function change(userId: string, body: UpdateUserRoleRequest, session = admin, csrf = true) {
    return session.request<AdminUserMutationResponse>(`/v1/admin/users/${userId}/roles`, {
      method: 'PATCH',
      body,
      csrf,
    });
  }

  it('refuses missing authentication, CSRF, non-admin and self edits before any assignment', async () => {
    const { users } = h.fixture;
    const grant: UpdateUserRoleRequest = {
      role: 'customer',
      action: 'grant',
      expectedRoles: ['provider'],
    };
    const provider = await httpSession(h).login(users.provider);
    expect((await change(users.provider, grant, httpSession(h))).status).toBe(401);
    expect((await change(users.provider, grant, provider)).status).toBe(403);
    expect((await change(users.provider, grant, admin, false)).status).toBe(403);
    const self = await detail(users.reviewer);
    expect(self.roleChanges ?? []).toEqual([]);
    expect((await change(users.reviewer, { ...grant, expectedRoles: self.roles })).status).toBe(
      403,
    );
    expect((await detail(users.provider)).roles).toEqual(['provider']);
    expect((await provider.request('/v1/auth/me')).status).toBe(200);
  });

  it('shows the primary only to signed-in admins and rejects ordinary admins with the same grants', async () => {
    const { users } = h.fixture;
    const second = await httpSession(h).login(users.independent);
    expect((await admin.request('/v1/auth/session')).body.isPrimaryAdmin).toBe(true);
    expect((await second.request('/v1/auth/me')).body.isPrimaryAdmin).toBe(false);
    const primary = await second.request<AdminUserSummary>(`/v1/admin/users/${users.reviewer}`);
    expect(primary.body).toMatchObject({ isPrimaryAdmin: true, roleChanges: [] });
    const target = await second.request<AdminUserSummary>(`/v1/admin/users/${users.provider}`);
    expect(target.body.roleChanges).toEqual([]);
    for (const action of ['grant', 'revoke'] as const) {
      expect(
        (
          await change(
            users.provider,
            {
              role: action === 'grant' ? 'customer' : 'provider',
              action,
              expectedRoles: ['provider'],
            },
            second,
          )
        ).status,
      ).toBe(403);
    }
    for (const [route, method, body] of [
      ['status', 'PATCH', { status: 'LOCKED' }],
      ['suspend', 'POST', {}],
      ['restore', 'POST', {}],
    ] as const) {
      expect(
        (await second.request(`/v1/admin/users/${users.reviewer}/${route}`, { method, body }))
          .status,
      ).toBe(403);
    }
    expect((await detail(users.provider)).roles).toEqual(['provider']);
  });

  it('withdraws primary powers from a live session when verification is lost or the actor locks', async () => {
    const { db, users } = h.fixture;
    const where = { id: users.reviewer };
    const { emailVerifiedAt, lockedUntil } = await db.user.findUniqueOrThrow({ where });
    for (const data of [
      { emailVerifiedAt: null },
      { lockedUntil: new Date(Date.now() + 60_000) },
    ]) {
      try {
        await db.user.update({ where, data });
        expect((await detail(users.provider)).roleChanges).toEqual([]);
        expect(
          (
            await change(users.provider, {
              role: 'customer',
              action: 'grant',
              expectedRoles: ['provider'],
            })
          ).status,
        ).toBe(403);
      } finally {
        await db.user.update({ where, data: { emailVerifiedAt, lockedUntil } });
      }
    }
    expect((await detail(users.provider)).roles).toEqual(['provider']);
  });

  it('denies a stale admin cookie even when a private role still provides the three permissions', async () => {
    const { db, users } = h.fixture;
    const reader = await httpSession(h).login(users.reader);
    const permissions = await db.permission.findMany({
      where: { key: { in: ['role:write', 'user:read:any', 'user:write:any'] } },
    });
    expect(permissions).toHaveLength(3);
    const role = await db.role.findUniqueOrThrow({ where: { name: users.reader } });
    await db.rolePermission.createMany({
      data: permissions.map(({ id }) => ({ roleId: role.id, permissionId: id })),
    });
    await db.userRole.deleteMany({ where: { userId: users.reader, role: { name: 'admin' } } });
    const stale = await change(
      users.provider,
      { role: 'customer', action: 'grant', expectedRoles: ['provider'] },
      reader,
    );
    expect(stale.status).toBe(403);
    expect((await detail(users.provider)).roles).toEqual(['provider']);
  });

  it('adds and removes the customer membership while preserving the last usable role', async () => {
    const id = h.fixture.users.provider;
    const grant = await change(id, {
      role: 'customer',
      action: 'grant',
      expectedRoles: ['provider'],
    });
    expect(grant.status).toBe(200);
    expect(grant.body.user.roles.slice().sort()).toEqual(['customer', 'provider']);
    const revoke = await change(id, {
      role: 'customer',
      action: 'revoke',
      expectedRoles: grant.body.user.roles,
    });
    expect(revoke.status).toBe(200);
    expect(revoke.body.user.roles).toEqual(['provider']);
    const last = await change(id, {
      role: 'provider',
      action: 'revoke',
      expectedRoles: ['provider'],
    });
    expect(last.status).toBe(409);
    expect((await detail(id)).roles).toEqual(['provider']);
    const restricted = await httpSession(h).login(id);
    expect((await restricted.request('/v1/auth/session')).body).toMatchObject({
      customerRoleRevoked: true,
    });
    expect((await restricted.request('/v1/me/requests')).status).toBe(200);
    const posting = {
      customServiceText: 'Plumbing assistance',
      description: 'A new service request after removing the customer role.',
      scheduleType: 'ASAP',
      manualAddress: { line1: 'Test Street', city: 'Aleppo', country: 'SY' },
    };
    expect(
      (await restricted.request('/v1/me/requests', { method: 'POST', body: posting })).status,
    ).toBe(403);
    expect(
      (await restricted.request('/v1/me/requests/missing/reopen', { method: 'POST' })).status,
    ).toBe(403);
    const restored = await change(id, {
      role: 'customer',
      action: 'grant',
      expectedRoles: ['provider'],
    });
    expect(restored.status).toBe(200);
    const active = await httpSession(h).login(id);
    expect((await active.request('/v1/auth/session')).body).not.toHaveProperty(
      'customerRoleRevoked',
    );
    // Missing ownership reaches the ordinary lookup again after re-grant.
    expect(
      (await active.request('/v1/me/requests/missing/reopen', { method: 'POST' })).status,
    ).toBe(404);
  });

  it('grants technical access to a second admin, preserves OTP, then revokes access and audits both', async () => {
    const { users, db } = h.fixture;
    const id = users.independent;
    const original = await httpSession(h).login(id);
    const before = await detail(id);
    expect(before.roleChanges).toContainEqual({ action: 'grant', role: 'technical' });
    const assigned = await change(id, {
      role: 'technical',
      action: 'grant',
      expectedRoles: before.roles,
    });
    expect(assigned.status).toBe(200);
    expect(assigned.body.user.roles.slice().sort()).toEqual(['admin', 'customer', 'technical']);
    expect((await original.request('/v1/auth/me')).status).toBe(401);

    const dual = await httpSession(h).login(id);
    expect((await dual.request('/v1/technical/incidents/stats')).status).toBe(200);
    expect((await dual.request('/v1/admin/roles')).status).toBe(200);
    const current = await detail(id);
    expect(current.roleChanges).not.toContainEqual({ action: 'revoke', role: 'admin' });
    expect(
      (
        await change(id, {
          action: 'revoke',
          role: 'admin',
          expectedRoles: current.roles,
        })
      ).status,
    ).toBe(409);
    const revoked = await change(id, {
      role: 'technical',
      action: 'revoke',
      expectedRoles: current.roles,
    });
    expect(revoked.status).toBe(200);
    expect(revoked.body.user.roles.slice().sort()).toEqual(before.roles.slice().sort());
    expect((await dual.request('/v1/technical/incidents/stats')).status).toBe(401);
    const audits = await db.auditEvent.findMany({
      where: {
        userId: users.reviewer,
        type: { in: ['ROLE_ASSIGNED', 'ROLE_REVOKED'] },
        metadata: { path: ['targetUserId'], equals: id },
      },
      orderBy: { createdAt: 'asc' },
    });
    expect(audits.map((row) => row.type)).toEqual(['ROLE_ASSIGNED', 'ROLE_REVOKED']);
    for (const audit of audits)
      expect(audit.metadata).toMatchObject({ targetUserId: id, roleName: 'technical' });
  });

  it('serializes competing grants, preserves the provider draft and blocks self-restoration', async () => {
    const { db, users } = h.fixture;
    const id = users.seeker;
    const before = await detail(id);
    expect(before.roleChanges).toContainEqual({ role: 'provider', action: 'grant' });
    expect(before.roleChanges).not.toContainEqual({ role: 'technical', action: 'grant' });
    expect(
      (
        await change(id, {
          role: 'technical',
          action: 'grant',
          expectedRoles: before.roles,
        })
      ).status,
    ).toBe(409);
    const grant = () =>
      change(id, { role: 'provider', action: 'grant', expectedRoles: before.roles });
    const replies = await Promise.all([grant(), grant()]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 409]);
    const profile = await db.providerProfile.findUniqueOrThrow({ where: { userId: id } });
    expect(profile).toMatchObject({ status: 'DRAFT', verified: false });
    expect(
      await db.auditEvent.count({
        where: {
          userId: users.reviewer,
          type: 'ROLE_ASSIGNED',
          metadata: { path: ['targetUserId'], equals: id },
        },
      }),
    ).toBe(1);

    const revoked = await change(id, {
      role: 'provider',
      action: 'revoke',
      expectedRoles: ['provider', 'customer'],
    });
    expect(revoked.status).toBe(200);
    expect(revoked.body.user.roles).toEqual(['customer']);
    const customer = await httpSession(h).login(id);
    const denied = await customer.request<{ allowed: string[] }>('/v1/me/provider/capabilities');
    expect(denied.status).toBe(200);
    expect(denied.body.allowed).toEqual([]);
    expect(
      (await customer.request('/v1/me/provider/upgrade', { method: 'POST', body: {} })).status,
    ).toBe(403);
    expect((await detail(id)).roles).toEqual(['customer']);
    expect(await db.providerProfile.findUniqueOrThrow({ where: { userId: id } })).toEqual(profile);
    expect((await grant()).status).toBe(200);
    expect(await db.providerProfile.findUniqueOrThrow({ where: { userId: id } })).toEqual(profile);
  });

  it('requires review for administrator grants and keeps the decision history after revocation', async () => {
    const { users } = h.fixture;
    const id = users.outsider;
    const applicant = await httpSession(h).login(id);
    const request = await applicant.request<AdminAccessRequestSummary>('/v1/me/admin-access', {
      method: 'POST',
      body: { justification: 'Synthetic review' },
    });
    expect(request.status).toBe(202);
    const pending = await detail(id);
    expect(pending.pendingAdminAccessRequestId).toBe(request.body.id);
    const second = await httpSession(h).login(users.independent);
    const directory = await second.request<AdminUserSummary>(`/v1/admin/users/${id}`);
    expect(directory.body.pendingAdminAccessRequestId).toBeUndefined();
    expect(directory.body.roleChanges).toEqual([]);
    const path = `/v1/admin/access-requests/${request.body.id}`;
    expect((await second.request('/v1/admin/access-requests')).status).toBe(403);
    expect((await second.request(path)).status).toBe(403);
    for (const decision of ['approve', 'reject']) {
      expect(
        (await second.request(`${path}/${decision}`, { method: 'POST', body: {} })).status,
      ).toBe(403);
    }
    expect(
      (await change(id, { role: 'admin', action: 'grant', expectedRoles: pending.roles })).status,
    ).toBe(403);
    const decision = await admin.request(`/v1/admin/access-requests/${request.body.id}/approve`, {
      method: 'POST',
      body: {},
    });
    expect(decision.status).toBe(200);
    const approved = await detail(id);
    expect(approved.roles.slice().sort()).toEqual(['admin', 'customer']);
    expect(approved.pendingAdminAccessRequestId).toBeUndefined();
    const promoted = await httpSession(h).login(id);
    expect((await promoted.request('/v1/auth/session')).body.isPrimaryAdmin).toBe(false);
    expect(
      (
        await change(
          users.independent,
          { role: 'technical', action: 'grant', expectedRoles: ['admin', 'customer'] },
          promoted,
        )
      ).status,
    ).toBe(403);
    const revoked = await change(id, {
      role: 'admin',
      action: 'revoke',
      expectedRoles: approved.roles,
    });
    expect(revoked.status).toBe(200);
    expect(await detail(id)).toMatchObject({
      roles: ['customer'],
      adminAccessRequestStatus: 'APPROVED',
    });
  });
  it('enables only the requested dispute scope for another administrator and revokes existing sessions', async () => {
    const { users, db } = h.fixture;
    const id = users.independent;
    const role = 'dispute_reader';
    const old = await db.role.findUnique({ where: { name: role } });
    const target = await detail(id);
    const access = '/v1/admin/dispute-workspaces/access';
    const original = await httpSession(h).login(id);
    expect((await original.request(access)).body).toEqual({ canRead: false });
    try {
      const granted = await change(id, { action: 'grant', role, expectedRoles: target.roles });
      expect(granted.status).toBe(200);
      expect((await original.request(access)).status).toBe(401);
      const reader = await httpSession(h).login(id);
      expect((await reader.request(access)).body).toEqual({ canRead: true });
      const scopes = await db.rolePermission.findMany({
        where: { role: { name: role } },
        select: { permission: { select: { key: true } } },
      });
      expect(scopes.map(({ permission }) => permission.key)).toEqual(['dispute:read:any']);
      const revoked = await change(id, {
        action: 'revoke',
        role,
        expectedRoles: granted.body.user.roles,
      });
      expect(revoked.status).toBe(200);
      expect((await reader.request(access)).status).toBe(401);
      expect(revoked.body.user.roles.slice().sort()).toEqual(target.roles.slice().sort());
    } finally {
      if (!old) await db.role.deleteMany({ where: { name: role, userRoles: { none: {} } } });
    }
  });
});
