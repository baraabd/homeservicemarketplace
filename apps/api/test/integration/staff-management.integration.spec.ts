import { randomUUID } from 'node:crypto';
import {
  STAFF_ROLES,
  hasStaffRole,
  type StaffDirectory,
  type StaffMember,
} from '@homeservicemarketplace/contracts';
import {
  canonicalStaffRole,
  staffRoleSelect,
} from '../../src/modules/staff-management/require-staff';
import { disputeHttpApp, httpSession, type DisputeHttpApp } from '../support/dispute-http-app';

const enabled = process.env.RUN_DB_INTEGRATION === '1' && process.env.RUN_REDIS_INTEGRATION === '1';
const suite = enabled ? describe : describe.skip;
type Session = ReturnType<typeof httpSession>;
const path = '/v1/admin/team';
const reason = 'Constrained team assignment';
const makeInput = (local: string) => ({
  firstName: 'أحمد',
  lastName: 'سالم',
  email: local + '@example.test',
  roles: ['support_agent'],
  reason,
});

suite('Staff management with real HTTP, OTP, PostgreSQL and Redis', () => {
  jest.setTimeout(240_000);
  let h: DisputeHttpApp;
  let owner: Session;
  const recipients = new Set<string>();

  beforeAll(async () => {
    h = await disputeHttpApp({ primaryAdmin: 'reviewer', isolateRateLimits: true });
    owner = await httpSession(h).login(h.fixture.users.reviewer);
  });
  afterAll(async () => {
    if (!h) return;
    try {
      const { db } = h.fixture;
      const users = await db.user.findMany({
        where: { email: { in: [...recipients] } },
        select: { id: true },
      });
      const ids = users.map((user) => user.id);
      await db.auditEvent.deleteMany({ where: { userId: { in: ids } } });
      await db.emailDelivery.deleteMany({ where: { userId: { in: ids } } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    } finally {
      await h.dispose();
    }
  });

  function recipient() {
    const local = 'it-staff-' + randomUUID();
    h.enrol(local);
    recipients.add(local + '@example.test');
    return local;
  }
  function invite(local: string, extra: Record<string, unknown> = {}, actor = owner, csrf = true) {
    return actor.request<{ member: StaffMember }>(path + '/invite', {
      method: 'POST',
      body: { ...makeInput(local), ...extra },
      csrf,
    });
  }
  function change(member: StaffMember, action: string, extra: Record<string, unknown> = {}) {
    return owner.request<{ member: StaffMember }>(path + '/' + member.id, {
      method: 'POST',
      body: { action, expectedVersion: member.version, reason, ...extra },
    });
  }
  async function directory() {
    const response = await owner.request<StaffDirectory>(path);
    expect(response.status).toBe(200);
    return response.body;
  }

  it('reserves the directory and all invitations for the verified primary administrator', async () => {
    const other = await httpSession(h).login(h.fixture.users.independent);
    const local = recipient();
    expect((await httpSession(h).request(path)).status).toBe(401);
    expect((await other.request(path)).status).toBe(403);
    expect((await invite(local, {}, other)).status).toBe(403);
    expect((await invite(local, {}, owner, false)).status).toBe(403);
    expect((await invite(local, { email: h.fixture.users.seeker + '@example.test' })).status).toBe(
      409,
    );
    for (const roles of [
      ['admin'],
      ['technical', 'support_agent'],
      ['accountant', 'finance_manager'],
      ['dispute_reader'],
      ['support_agent', 'dispute_evidence'],
    ]) {
      expect((await invite(local, { roles })).status).toBe(400);
    }
    expect((await invite(local, { expiresAt: new Date(0).toISOString() })).status).toBe(400);
    expect((await directory()).members.some((row) => row.email === makeInput(local).email)).toBe(
      false,
    );
  });

  it('installs only canonical grants and prevents mixed accounts even for direct assignments', async () => {
    const { db, users } = h.fixture;
    const names = STAFF_ROLES.filter((role) => hasStaffRole([role]));
    const roles = await db.role.findMany({
      where: { name: { in: names } },
      select: staffRoleSelect,
    });
    expect(roles).toHaveLength(names.length);
    expect(roles.every(canonicalStaffRole)).toBe(true);
    const {
      body: { member },
    } = await invite(recipient(), {
      roles: ['support_agent', 'dispute_reader', 'dispute_evidence'],
    });
    expect(member.roles).toEqual(['dispute_evidence', 'dispute_reader', 'support_agent']);
    for (const name of ['admin', 'technical', 'customer', 'provider']) {
      const { id: roleId } = await db.role.findUniqueOrThrow({ where: { name } });
      await expect(db.userRole.create({ data: { userId: member.id, roleId } })).rejects.toThrow(
        'Incompatible account and role',
      );
    }
    await expect(
      db.userRole.create({ data: { userId: users.seeker, roleId: roles[0]!.id } }),
    ).rejects.toThrow('Incompatible account and role');
  });

  it('requires proof before activation and confines the resulting identity to work and session APIs', async () => {
    const local = recipient();
    const response = await invite(local);
    expect(response.status).toBe(201);
    const { member } = response.body;
    expect(member).toMatchObject({
      status: 'INVITED',
      acceptedAt: null,
      activeSessions: 0,
      version: 1,
    });
    expect((await invite(local)).status).toBe(409);
    const staff = await httpSession(h).login(local);
    expect((await staff.request('/v1/auth/session')).body).toMatchObject({
      roles: ['support_agent'],
      id: member.id,
      customerRoleRevoked: true,
    });
    expect((await staff.request('/v1/auth/me')).status).toBe(200);
    expect((await staff.request('/v1/auth/refresh', { method: 'POST' })).status).toBe(200);
    for (const route of [
      path,
      '/v1/admin/users',
      '/v1/me/admin-access',
      '/v1/technical/incidents',
      '/v1/me/realtime-policy',
    ]) {
      expect((await staff.request(route)).status).toBe(403);
    }
    expect(
      (await staff.request('/v1/auth/email/challenge', { method: 'POST', body: {} })).status,
    ).toBe(403);
    const { members, audit } = await directory();
    const active = members.find((row) => row.id === member.id)!;
    expect(active).toMatchObject({ status: 'ACTIVE', activeSessions: 1, version: 2 });
    const events = audit.filter((row) => row.targetId === member.id);
    expect(events.map((row) => row.action)).toEqual(
      expect.arrayContaining(['invite', 'accept_invite']),
    );
    expect(JSON.stringify(events)).not.toContain(member.email);
    expect((await change(member, 'suspend')).status).toBe(409);
    const results = await Promise.all(
      ['content_manager', 'provider_verifier'].map((role) =>
        change(active, 'roles', { roles: [role] }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 200)!.body.member.activeSessions).toBe(0);
    expect((await staff.request('/v1/auth/me')).status).toBe(401);
    expect((await staff.request('/v1/auth/refresh', { method: 'POST' })).status).toBe(401);
  });

  it('rejects a correct code when an invitation expires between OTP issue and proof', async () => {
    const local = recipient();
    const {
      body: { member },
    } = await invite(local);
    const email = makeInput(local).email;
    const visitor = httpSession(h);
    const {
      body: { challengeId },
    } = await visitor.request<{ challengeId: string }>('/v1/auth/login', {
      method: 'POST',
      body: { email },
    });
    const code = await h.otp(email);
    const { db } = h.fixture;
    const where = { userId: member.id };
    await db.staffAccount.update({ where, data: { invitationExpiresAt: new Date(0) } });
    const prove = () =>
      visitor.request('/v1/auth/verify-otp', { method: 'POST', body: { challengeId, code } });
    expect((await prove()).status).toBe(400);
    expect((await change(member, 'renew_invite')).status).toBe(200);
    expect((await prove()).status).toBe(400);
    expect((await db.staffAccount.findUniqueOrThrow({ where })).acceptedAt).toBeNull();
    expect(await db.session.count({ where })).toBe(0);
  });

  it('denies access and refresh when an out-of-band role change leaves a stale session', async () => {
    const local = recipient();
    const {
      body: { member },
    } = await invite(local);
    const staff = await httpSession(h).login(local);
    const { db } = h.fixture;
    const where = { userId: member.id };
    const { id: roleId } = await db.role.findUniqueOrThrow({ where: { name: 'content_manager' } });
    await db.userRole.create({ data: { ...where, roleId } });
    expect((await staff.request('/v1/auth/session')).status).toBe(401);
    expect((await staff.request('/v1/auth/me')).status).toBe(401);
    await db.userRole.deleteMany({ where });
    expect((await staff.request('/v1/auth/refresh', { method: 'POST' })).status).toBe(401);
  });

  it('expires invitations and live access separately, invalidating stale sessions on every change', async () => {
    const local = recipient();
    const {
      body: { member },
    } = await invite(local);
    const { db } = h.fixture;
    const where = { userId: member.id };
    await db.staffAccount.update({ where, data: { invitationExpiresAt: new Date(0) } });
    const current = async () => (await directory()).members.find((row) => row.id === member.id)!;
    expect((await current()).status).toBe('EXPIRED');
    expect((await change(member, 'renew_invite')).body.member.status).toBe('INVITED');
    const staff = await httpSession(h).login(local);
    const revoked = (await change(await current(), 'revoke_sessions')).body.member;
    expect(revoked.activeSessions).toBe(0);
    expect((await staff.request('/v1/auth/me')).status).toBe(401);
    const suspended = (await change(revoked, 'suspend')).body.member;
    expect(suspended.status).toBe('SUSPENDED');
    expect((await change(suspended, 'restore')).body.member.status).toBe('ACTIVE');
    await db.emailDelivery.deleteMany({ where });
    const restored = await httpSession(h).login(local);
    await db.staffAccount.update({ where, data: { expiresAt: new Date(0) } });
    expect((await current()).status).toBe('EXPIRED');
    expect((await restored.request('/v1/auth/session')).status).toBe(401);
    expect((await restored.request('/v1/auth/refresh', { method: 'POST' })).status).toBe(401);
  });
});
