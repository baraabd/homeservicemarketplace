import { randomUUID } from 'node:crypto';
import type { StaffMember, StaffWorkResponse, StaffRole } from '@homeservicemarketplace/contracts';
import { disputeHttpApp, httpSession, type DisputeHttpApp } from '../support/dispute-http-app';

const suite =
  process.env.RUN_DB_INTEGRATION === '1' && process.env.RUN_REDIS_INTEGRATION === '1'
    ? describe
    : describe.skip;
type Client = ReturnType<typeof httpSession>;
const path = '/v1/staff/work';
suite('Specialist workspaces through real OTP sessions, AppModule, PostgreSQL and Redis', () => {
  jest.setTimeout(180000);
  let h: DisputeHttpApp, owner: Client;
  const ids: string[] = [];
  const slug = 'guide-' + randomUUID();
  const campaign = 'team-' + randomUUID().slice(0, 8);
  beforeAll(async () => {
    h = await disputeHttpApp({ primaryAdmin: 'reviewer', isolateRateLimits: true });
    owner = await httpSession(h).login(h.fixture.users.reviewer);
  });
  afterAll(async () => {
    if (!h) return;
    try {
      const { db } = h.fixture;
      await db.editorialChange.deleteMany({ where: { slug } });
      await db.editorialArticle.deleteMany({ where: { slug } });
      await db.trackingLink.deleteMany({ where: { name: campaign } });
      await db.auditEvent.deleteMany({ where: { userId: { in: ids } } });
      await db.emailDelivery.deleteMany({ where: { userId: { in: ids } } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    } finally {
      await h.dispose();
    }
  });
  async function worker(roles: StaffRole[]) {
    const local = 'it-work-' + randomUUID();
    h.enrol(local);
    const res = await owner.request<{ member: StaffMember }>('/v1/admin/team/invite', {
      method: 'POST',
      body: {
        firstName: 'Team',
        lastName: 'Member',
        email: local + '@example.test',
        roles,
        reason: 'Synthetic workload approval',
      },
    });
    expect(res.status).toBe(201);
    ids.push(res.body.member.id);
    return httpSession(h).login(local);
  }
  const post = (client: Client, body: unknown, csrf = true) =>
    client.request(path, { method: 'POST', body, csrf });
  it('prevents ordinary and admin accounts using a specialist workspace and rejects invalid grants', async () => {
    expect((await owner.request(path)).status).toBe(403);
    expect((await httpSession(h).request(path)).status).toBe(401);
  });
  it('permits a draft and submission but no stale write, publication, arbitrary link or data export', async () => {
    const staff = await worker([
      'content_manager',
      'marketing_manager',
      'data_analyst',
      'provider_verifier',
      'operations_manager',
      'admin_assistant',
      'hr_manager',
    ]);
    const body = {
      action: 'save_draft',
      version: '0',
      id: slug,
      data: { title: 'دليل', body: 'نص الدليل', summary: 'ملخص', category: 'planning' },
    };
    expect((await post(staff, body, false)).status).toBe(403);
    expect((await post(staff, body)).status).toBe(200);
    expect((await post(staff, body)).status).toBe(409);
    const response = await staff.request<StaffWorkResponse>(path + '?area=content');
    expect(response.status).toBe(200);
    expect(response.body.items.find((t) => t.id === slug)?.version).toBe('1');
    expect((await post(staff, { action: 'submit_draft', id: slug, version: '1' })).status).toBe(
      200,
    );
    expect((await post(staff, { ...body, version: '2' })).status).toBe(409);
    expect(
      (
        await staff.request('/v1/admin/editorial/articles/' + slug + '/review', {
          method: 'POST',
          body: { decision: 'publish', version: 2 },
        })
      ).status,
    ).toBe(403);
    expect(
      (await h.fixture.db.editorialArticle.findUniqueOrThrow({ where: { slug } })).publishedAt,
    ).toBeNull();
    for (const area of response.body.areas) {
      const result = await staff.request<StaffWorkResponse>(path + '?area=' + area);
      expect([area, result.status]).toEqual([area, 200]);
      expect(JSON.stringify(result.body)).not.toContain('@example.test');
    }
    const data = { name: campaign, source: 'search', medium: 'organic', path: '/' };
    expect((await post(staff, { action: 'create_link', data })).status).toBe(200);
    expect(
      (await post(staff, { action: 'create_link', data: { ...data, path: '//other' } })).status,
    ).toBe(400);
    for (const area of ['support', 'finance', 'audit', 'disputes', 'security'])
      expect((await staff.request(path + '?area=' + area)).status).toBe(403);
    expect((await post(staff, { action: 'availability', data: { available: true } })).status).toBe(
      403,
    );
  });
  it('limits ticket text and timed context to the assignee and rejects a stale reply after release', async () => {
    const first = await worker(['support_agent', 'dispute_reader']);
    const second = await worker(['support_agent']);
    const { db, users } = h.fixture;
    const ticket = await db.supportTicket.create({
      data: {
        requesterUserId: users.seeker,
        subject: 'Test subject',
        creationKey: randomUUID(),
        messages: {
          create: {
            authorUserId: users.seeker,
            body: 'Only the assigned agent',
            authorRole: 'REQUESTER',
            idempotencyKey: randomUUID(),
          },
        },
      },
    });
    const id = ticket.id;
    const show = async (client: Client) => {
      const response = await client.request<StaffWorkResponse>(path + '?area=support');
      expect(response.status).toBe(200);
      return response.body.items.find((t) => t.id === id);
    };
    expect((await post(first, { action: 'availability', data: { available: true } })).status).toBe(
      200,
    );
    expect((await show(first))?.fields).toEqual([]);
    expect((await post(first, { action: 'claim', id, version: '0' })).status).toBe(200);
    expect((await show(first))?.fields[0]?.value).toBe('Only the assigned agent');
    expect(await show(second)).toBeUndefined();
    const context = {
      action: 'ticket_context',
      id,
      version: '1',
      data: { reason: 'Confirm the booking count' },
    };
    expect((await post(second, context)).status).toBe(404);
    expect((await post(first, context)).body).toMatchObject({
      ok: true,
      expiresAt: expect.any(String),
    });
    const reply = { action: 'reply', id, version: '1', data: { message: 'Scoped answer' } };
    expect((await post(second, reply)).status).toBe(404);
    expect((await post(first, reply)).status).toBe(200);
    expect((await post(first, reply)).status).toBe(409);
    expect((await post(first, { action: 'release', version: '2', id })).status).toBe(200);
    expect((await post(first, { ...reply, version: '3' })).status).toBe(404);
    expect((await post(second, { action: 'claim', id, version: '3' })).status).toBe(200);
    const close = {
      action: 'close',
      id,
      version: '4',
      data: { reason: 'Issue resolved with requester' },
    };
    expect((await post(first, close)).status).toBe(404);
    expect((await post(second, close)).status).toBe(200);
    expect(await show(second)).toBeUndefined();
    expect((await first.request('/v1/admin/dispute-workspaces/access')).status).toBe(200);
    expect((await first.request('/v1/admin/dispute-workspaces/activation')).status).toBe(403);
    expect(
      await db.auditEvent.count({ where: { type: 'STAFF_WORK_DENIED', userId: { in: ids } } }),
    ).toBeGreaterThan(0);
  });
  it.each(['security_officer', 'internal_auditor', 'accountant', 'finance_manager'] as const)(
    'redacts private data and rejects other areas for %s',
    async (role) => {
      const staff = await worker([role]);
      if (role === 'security_officer') {
        const { db, users } = h.fixture;
        const event = await db.auditEvent.create({
          data: { type: 'LOGIN_LOCKED', userId: users.seeker, metadata: {} },
        });
        const data = { reason: 'Request a review of this event' };
        expect(
          (
            await post(staff, {
              action: 'flag_event',
              id: event.id,
              version: event.createdAt.toISOString(),
              data,
            })
          ).status,
        ).toBe(200);
        expect(
          await db.notification.count({
            where: { userId: users.reviewer, dedupeKey: 'staff.security:' + event.id },
          }),
        ).toBe(1);
      }
      const result = await staff.request<StaffWorkResponse>(path);
      expect(result.status).toBe(200);
      expect(result.body.areas).toHaveLength(1);
      expect(JSON.stringify(result.body)).not.toMatch(
        /@example.test|ipAddress|userAgent|receiptDigest|storageKey|metadata/,
      );
      expect((await staff.request(path + '?area=roster')).status).toBe(403);
      expect((await staff.request('/v1/admin/users')).status).toBe(403);
    },
  );
});
