import type {
  ListAdminProvidersResponse,
  ProviderActivityPage,
} from '@homeservicemarketplace/contracts';
import { disputeHttpApp, httpSession } from '../support/dispute-http-app';

const dbDescribe = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
jest.setTimeout(180_000);

dbDescribe('Admin provider activity over authenticated HTTP', () => {
  it('scopes every message page to the provider, audits reads without content and applies revocation immediately', async () => {
    const h = await disputeHttpApp();
    const { db, users, prefix } = h.fixture;
    const requestId = prefix + 'activity-request';
    try {
      const admin = await httpSession(h).login(users.reviewer);
      const provider = await db.providerProfile.create({
        data: { userId: users.outsider, displayName: 'Second professional', initials: 'SP' },
      });
      const other = await db.providerProfile.findUniqueOrThrow({
        where: { userId: users.provider },
      });
      const account = await db.user.findUniqueOrThrow({
        where: { id: users.outsider },
        select: { publicCode: true },
      });
      const reference = (code: string) =>
        code.slice(0, 3).toLowerCase() + '- ' + code.slice(3).toLowerCase();
      for (const [field, code] of [
        ['query', provider.publicCode],
        ['query', account.publicCode],
        ['userId', account.publicCode],
      ]) {
        const path =
          '/v1/admin/providers?' + new URLSearchParams({ status: 'ALL', [field]: reference(code) });
        const response = await admin.request<ListAdminProvidersResponse>(path);
        expect(response.status).toBe(200);
        expect(response.body.total).toBe(1);
        expect(response.body.items.map((row) => row.publicCode)).toEqual([provider.publicCode]);
      }
      await db.serviceRequest.create({
        data: {
          id: requestId,
          seekerUserId: users.seeker,
          scheduleType: 'ASAP',
          addressSnapshot: {},
        },
      });
      // Two providers discussing the same request must not share a message history.
      const roomFor = (providerProfileId: string, userId: string) =>
        db.conversation.create({
          data: {
            requestId,
            participants: {
              create: [
                { role: 'PROVIDER', providerProfileId, userId },
                { role: 'SEEKER', userId: users.seeker },
              ],
            },
          },
        });
      const room = await roomFor(provider.id, users.outsider);
      const foreign = await roomFor(other.id, users.provider);
      const common = {
        senderRole: 'SEEKER' as const,
        senderUserId: users.seeker,
        createdAt: new Date(),
      };
      const visible = Array.from({ length: 21 }, (_, i) => ({
        ...common,
        id: prefix + 'msg-' + String(i).padStart(2, '0'),
        conversationId: room.id,
        body: 'Synthetic private message ' + i,
      }));
      await db.message.createMany({
        data: [
          ...visible,
          { ...common, conversationId: room.id, body: 'Deleted text', deletedAt: new Date() },
          { ...common, conversationId: foreign.id, body: 'Other professional only' },
        ],
      });

      const inbox = '/v1/admin/providers/' + provider.id + '/activity/conversations';
      const messages = (id: string) => inbox + '/' + id + '/messages';
      const selected = messages(room.id);
      expect((await admin.request(inbox)).status).toBe(403);
      expect((await admin.request(selected)).status).toBe(403);

      // Change only a fixture-owned grant, never the system administrator role.
      const permission = await db.permission.findUniqueOrThrow({
        where: { key: 'provider:messages:read' },
      });
      const role = await db.role.findUniqueOrThrow({ where: { name: users.reviewer } });
      const grant = { roleId: role.id, permissionId: permission.id };
      await db.rolePermission.create({ data: grant });

      const rooms = await admin.request<ProviderActivityPage>(inbox);
      expect(rooms.status).toBe(200);
      expect(rooms.body.items).toEqual([
        expect.objectContaining({ id: room.id, messageCount: 21 }),
      ]);
      const crossed = await admin.request<ProviderActivityPage>(messages(foreign.id));
      expect(crossed.status).toBe(200);
      expect(crossed.body).toEqual({ items: [], nextCursor: null });

      const first = await admin.request<ProviderActivityPage>(selected);
      expect(first.status).toBe(200);
      expect(first.headers.get('cache-control')).toContain('no-store');
      expect(first.body.items).toHaveLength(20);
      const cursor = first.body.nextCursor!;
      expect(cursor).toBeTruthy();
      const next = selected + '?cursor=' + encodeURIComponent(cursor);
      const last = await admin.request<ProviderActivityPage>(next);
      expect(last.status).toBe(200);
      expect(last.body.nextCursor).toBeNull();
      // All createdAt values tie, so a timestamp-only cursor would lose a row.
      expect([...first.body.items, ...last.body.items]).toEqual(
        visible.reverse().map(({ id, createdAt, senderRole }) => ({
          kind: 'messages',
          id,
          createdAt: createdAt.toISOString(),
          // Text requires a scoped, expiring read through /admin/activity/access.
          body: '',
          senderRole,
        })),
      );
      await db.rolePermission.deleteMany({ where: grant });
      expect((await admin.request(next)).status).toBe(403);
      expect((await admin.request(inbox)).status).toBe(403);

      const events = await db.auditEvent.findMany({
        where: { userId: users.reviewer, type: 'STAFF_REQUEST' },
        select: { metadata: true },
      });
      const audit = events.map((event) => event.metadata);
      expect(audit).toContainEqual(expect.objectContaining({ section: 'conversations' }));
      expect(audit).toContainEqual(
        expect.objectContaining({
          route:
            'admin/providers/:providerProfileId/activity/conversations/:conversationId/messages',
          targets: [provider.id, room.id],
        }),
      );
      for (const secret of [
        'Synthetic private message',
        'Other professional only',
        'Deleted text',
        cursor,
      ])
        expect(JSON.stringify(audit)).not.toContain(secret);
    } finally {
      try {
        await db.conversation.deleteMany({ where: { requestId } });
        await db.providerProfile.deleteMany({ where: { userId: users.outsider } });
      } finally {
        await h.dispose();
      }
    }
  });
});
