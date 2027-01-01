import type {
  ActivityCaseReview,
  ActivityChatRead,
  ActivityPage,
  ActivityRequest,
  ActivitySummary,
  ActivityUser,
} from '@homeservicemarketplace/contracts';
import { disputeHttpApp, httpSession } from '../support/dispute-http-app';

const dbDescribe = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
jest.setTimeout(180_000);

dbDescribe('Admin user activity across HTTP and PostgreSQL', () => {
  it('traces an actual request, separates drafts and competing providers, and audits each scoped read and pin', async () => {
    const h = await disputeHttpApp({ primaryAdmin: 'reviewer' });
    const { db, users, prefix } = h.fixture;
    const root = '/v1/admin/activity';
    const categoryId = prefix + 'ac';
    const draftId = prefix + 'draft';
    const hidden = 'Synthetic private text for this case only';
    const privateDraft = 'Synthetic unpublished draft';
    try {
      const admin = await httpSession(h).login(users.reviewer);
      const customer = await httpSession(h).login(users.seeker);
      const second = await httpSession(h).login(users.independent);
      const dispute = await h.fixture.assigned();
      const booking = await db.booking.findUniqueOrThrow({ where: { id: dispute.bookingId } });
      const { requestId, providerId } = booking;
      const alternate = await db.providerProfile.create({
        data: { userId: users.outsider, displayName: 'Another provider', initials: 'AP' },
      });
      await db.user.update({
        where: { id: users.seeker },
        data: { firstName: 'لِين', lastName: 'الخطـيب' },
      });
      const service = 'خدمة ' + prefix;
      await db.serviceCategory.create({
        data: {
          id: categoryId,
          slug: categoryId,
          labelAr: service,
          labelEn: 'Test service',
          icon: 'test',
        },
      });
      await db.serviceRequest.update({
        where: { id: requestId },
        data: {
          categoryId,
          createdAt: new Date('2026-03-31T21:00:00Z'),
          addressSnapshot: { city: 'حلب', line1: 'never display street' },
          targetProviderId: alternate.id,
        },
      });
      await db.requestIntakeDraft.createMany({
        data: (['DRAFT', 'DISCARDED'] as const).map((status, i) => ({
          id: i ? draftId + '-removed' : draftId,
          categoryId,
          userId: users.seeker,
          specialty: 'test',
          workType: 'REPAIR' as const,
          templateVersion: '1',
          answers: {},
          description: privateDraft,
          status,
        })),
      });
      await db.bid.create({
        data: {
          id: prefix + 'bid',
          requestId,
          providerId: alternate.id,
          amount: 3100,
          currency: 'SAR',
          amountScale: 2,
          pricingType: 'FIXED',
          status: 'REJECTED',
        },
      });
      const participants = (userId: string, providerProfileId: string) => ({
        create: [
          { role: 'SEEKER' as const, userId: users.seeker },
          { role: 'PROVIDER' as const, userId, providerProfileId },
        ],
      });
      const room = await db.conversation.create({
        data: {
          bookingId: booking.id,
          requestId,
          participants: participants(users.provider, providerId),
        },
      });
      const other = await db.conversation.create({
        data: { requestId, participants: participants(users.outsider, alternate.id) },
      });
      const message = await db.message.create({
        data: {
          conversationId: room.id,
          senderUserId: users.seeker,
          senderRole: 'SEEKER',
          body: hidden,
        },
      });
      const competing = await db.message.create({
        data: {
          conversationId: other.id,
          senderUserId: users.seeker,
          senderRole: 'SEEKER',
          body: 'Different professional',
        },
      });
      expect((await customer.request(root + '/users')).status).toBe(403);
      expect((await admin.request(root + '/users?limit=999')).status).toBe(400);
      expect((await admin.request(root + '/bids?min=6&max=3')).status).toBe(400);
      const byUser = '?userId=' + users.seeker;
      const byJob = '?requestId=' + requestId;
      const profile = await admin.request<ActivityUser>(root + '/users/' + users.seeker);
      expect(profile.status).toBe(200);
      expect(profile.body.counts).toMatchObject({
        requests: 1,
        drafts: 1,
        bids: 0,
        chats: 2,
        cases: 1,
      });
      const search = new URLSearchParams({
        query: 'الخطيب لين',
        activity: 'draft',
        service,
        sort: 'chats',
      });
      const directory = '/v1/admin/users?view=activity';
      expect((await admin.request(directory + '&limit=51')).status).toBe(400);
      expect((await admin.request('/v1/admin/users?view=other')).status).toBe(400);
      expect((await admin.request('/v1/admin/users?page=1')).status).toBe(400);
      expect((await admin.request(directory + '&cursor=other')).status).toBe(400);
      const result = await admin.request<ActivityPage<'users'>>(directory + '&' + search);
      expect(result.headers.get('cache-control')).toContain('no-store');
      expect(result.headers.get('etag')).toBeTruthy();
      expect(result.body.items.map((u) => u.id)).toEqual([users.seeker]);
      for (const q of ['%', 'ـ', '_%']) {
        const literal = await admin.request<ActivityPage<'users'>>(
          root + '/users' + byUser + '&q=' + encodeURIComponent(q),
        );
        expect(literal.body.total).toBe(0);
      }
      const byDay = (day: string) =>
        admin.request<ActivityPage<'requests'>>(
          root + '/requests' + byUser + '&from=' + day + '&to=' + day,
        );
      expect((await byDay('2026-03-31')).body.total).toBe(0);
      expect((await byDay('2026-04-01')).body.total).toBe(1);
      expect((await byDay('2026-04-31')).status).toBe(400);
      const drafts = await admin.request<ActivityPage<'drafts'>>(root + '/drafts' + byUser);
      expect(drafts.body.items.map((d) => d.id)).toEqual([draftId]);
      expect(JSON.stringify(drafts.body)).not.toContain(privateDraft);
      const draftAccess = root + '/access/drafts/' + draftId;
      const reason = { reason: 'SAFETY', reference: 'case-123' };
      expect((await second.request(draftAccess, { method: 'POST', body: reason })).status).toBe(
        403,
      );
      expect(
        (await admin.request(draftAccess, { method: 'POST', body: reason })).body.description,
      ).toEqual(privateDraft);
      const job = await admin.request<ActivityRequest>(root + '/requests/' + requestId);
      expect(job.body.publicCode).toMatch(/^R[0-9]{2}[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/u);
      const byCode = await admin.request<ActivityRequest>(
        root + '/requests/' + job.body.publicCode,
      );
      expect(byCode.body.publicCode).toBe(job.body.publicCode);
      expect(byCode.body.id).toBe(requestId);
      expect(job.body.winner?.id).toBe(booking.bidId);
      expect(job.body.invited?.providerId).toBe(alternate.id);
      expect(job.body.bidCount).toBe(2);
      expect(JSON.stringify(job.body)).not.toContain('never display street');
      const losers = await admin.request<ActivityPage<'requests'>>(
        root + '/requests' + byUser + '&activity=accepted&pro=' + alternate.id,
      );
      expect(losers.body.total).toBe(0);
      const jobs = await admin.request<ActivityPage<'requests'>>(
        root + '/requests' + byUser + '&activity=case&q=' + room.id,
      );
      expect(jobs.body.items.map((r) => r.id)).toEqual([requestId]);
      const bids = await admin.request<ActivityPage<'bids'>>(
        root + '/bids' + byJob + '&sort=price&min=1&max=1',
      );
      expect(bids.body.items.map((b) => b.id)).toEqual([booking.bidId]);
      const cases = await admin.request<ActivityPage<'cases'>>(
        root + '/cases' + byJob + '&activity=open',
      );
      expect(cases.body.items.map((d) => d.id)).toEqual([dispute.id]);
      const summary = await admin.request<ActivitySummary>(
        root + '/summary?service=' + encodeURIComponent(service),
      );
      expect(summary.body).toMatchObject({
        requests: 1,
        drafts: 1,
        accepted: 1,
        withoutBids: 0,
        openCases: 1,
        canReadDrafts: true,
        canReadMessages: false,
      });
      const chats = await admin.request<ActivityPage<'chats'>>(
        root + '/chats' + byJob + '&limit=1&page=2',
      );
      expect(chats.body.total).toBe(2);
      expect(chats.body.items).toHaveLength(1);
      expect(JSON.stringify(chats.body)).not.toContain(hidden);
      const grantPath = root + '/access/chats/' + room.id;
      const open = { method: 'POST', body: { reason: 'DISPUTE', reference: dispute.id } };
      expect((await admin.request(grantPath, open)).status).toBe(403);
      const permission = await db.permission.findUniqueOrThrow({
        where: { key: 'provider:messages:read' },
      });
      const role = await db.role.findUniqueOrThrow({ where: { name: users.reviewer } });
      const permissionPair = { roleId: role.id, permissionId: permission.id };
      await db.rolePermission.create({ data: permissionPair });
      expect((await admin.request(grantPath, { ...open, csrf: false })).status).toBe(403);
      expect((await admin.request(root + '/access/chats/' + other.id, open)).status).toBe(403);
      const grant = await admin.request<ActivityChatRead>(grantPath, open);
      expect(grant.status).toBe(200);
      expect(grant.headers.get('cache-control')).toContain('no-store');
      expect(grant.body.items.map((m) => m.body)).toEqual([hidden]);
      const grantId = grant.body.grantId;
      const findMessage = (query: string) =>
        admin.request<ActivityChatRead>(grantPath, {
          method: 'POST',
          body: { grantId, query },
        });
      expect((await findMessage('synthetic')).body.items.map((item) => item.id)).toEqual([
        message.id,
      ]);
      expect((await findMessage('%')).body.items).toEqual([]);
      const access = root + '/access/cases/' + dispute.id;
      const pin = { conversationId: room.id, messageId: message.id, grantId, pinned: true };
      expect(
        (
          await admin.request(access + '/pins', {
            method: 'POST',
            body: { ...pin, messageId: competing.id },
          })
        ).status,
      ).toBe(404);
      const pinned = await admin.request<ActivityCaseReview>(access + '/pins', {
        method: 'POST',
        body: pin,
      });
      expect(pinned.body.pins.map((p) => p.messageId)).toEqual([message.id]);
      const note = await admin.request<ActivityCaseReview>(access + '/notes', {
        method: 'POST',
        body: { body: 'Test internal note' },
      });
      expect(note.body.notes[0]?.body).toBe('Test internal note');
      const review = await admin.request<ActivityCaseReview>(access);
      expect(review.body.pins.map((item) => item.messageId)).toEqual([message.id]);
      expect(
        (await db.adminReviewNote.findFirstOrThrow({ where: { disputeId: dispute.id } }))
          .contentCipher,
      ).not.toContain('Test internal note');
      expect(
        (await admin.request(root + '/access/close', { method: 'POST', body: { grantId } })).status,
      ).toBe(200);
      expect((await admin.request(grantPath, { method: 'POST', body: { grantId } })).status).toBe(
        403,
      );
      await db.rolePermission.deleteMany({ where: permissionPair });
      expect((await admin.request(grantPath, open)).status).toBe(403);
      expect(
        await db.conversationParticipant.count({
          where: { conversationId: room.id, lastReadAt: { not: null } },
        }),
      ).toBe(0);
      const audits = await db.auditEvent.findMany({
        where: { userId: users.reviewer },
        select: { metadata: true },
      });
      for (const secret of [grantId, hidden, privateDraft, 'Test internal note'])
        expect(JSON.stringify(audits)).not.toContain(secret);
    } finally {
      await db.conversation.deleteMany({ where: { request: { seekerUserId: users.seeker } } });
      await db.requestIntakeDraft.deleteMany({ where: { userId: users.seeker } });
      await db.serviceRequest.updateMany({
        where: { seekerUserId: users.seeker },
        data: { targetProviderId: null, categoryId: null },
      });
      await db.providerProfile.deleteMany({ where: { userId: users.outsider } });
      await db.serviceCategory.deleteMany({ where: { id: categoryId } });
      await h.dispose();
    }
  });
});
