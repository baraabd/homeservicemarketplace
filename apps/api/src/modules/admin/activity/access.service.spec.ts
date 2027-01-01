import { randomBytes, randomUUID } from 'node:crypto';
import { GUARDS_METADATA, HEADERS_METADATA } from '@nestjs/common/constants';
import type { AppConfigService } from '../../../config/app-config.service';
import { WorkspaceCipher } from '../../disputes/workspace/workspace-cipher.service';
import { WorkspacePrivateLifecycle } from '../../disputes/workspace/workspace-private-lifecycle.service';
import { workspacePolicy } from '../../disputes/workspace/workspace.policy';
import { CsrfGuard } from '../../iam/authentication/guards/csrf.guard';
import { CurrentAdminGuard } from '../../iam/authorization/guards/current-admin.guard';
import { PermissionsGuard } from '../../iam/authorization/guards/permissions.guard';
import { PrimaryAdminGuard } from '../../iam/authorization/guards/primary-admin.guard';
import { PERMISSIONS_KEY } from '../../iam/authorization/decorators/permissions.decorator';
import { ActivityAccessController } from './access.controller';
import { ActivityAccessService } from './access.service';

const admin = {
  id: 'reviewer',
  sessionId: 'session-original',
  jti: 'token-original',
  roles: ['admin'],
};
const safety = { reason: 'SAFETY', reference: 'INC-303' };
const dispute = { reason: 'DISPUTE', reference: 'case-1' };
const author = { firstName: 'Case', lastName: 'Reviewer', deletedAt: null };
const grantId = randomUUID();
const room = {
  request: { id: 'req', seekerUserId: 'customer' },
  bookingId: 'booking',
  booking: {
    requestId: 'req',
    request: { seekerUserId: 'customer' },
    seekerUserId: 'customer',
    providerId: 'profile',
  },
  participants: [
    { role: 'SEEKER', userId: 'customer', user: { deletedAt: null } },
    {
      role: 'PROVIDER',
      userId: 'pro',
      user: { deletedAt: null },
      providerProfileId: 'profile',
      provider: { userId: 'pro', deletedAt: null },
    },
  ],
};
const review = {
  bookingId: 'booking',
  status: 'OPEN',
  openedById: 'customer',
  booking: {
    seekerUserId: 'customer',
    request: { seekerUserId: 'customer' },
    provider: { userId: 'pro' },
  },
  workspace: {
    seekerUserId: 'customer',
    providerUserId: 'pro',
    assignedToUserId: 'reviewer',
    state: 'GATHERING',
    privateTextErasedAt: null,
  },
};
const liveGrant = {
  id: grantId,
  sessionId: admin.sessionId,
  targetId: 'room',
  targetType: 'CHAT',
  ...dispute,
  expiresAt: new Date(Date.now() + 600000),
};
const pin = { messageId: 'msg', conversationId: 'room', grantId, pinned: true };

function fixture() {
  const values: Record<string, string> = {
    PRIMARY_ADMIN_USER_ID: admin.id,
    DISPUTE_PRIVATE_ACTIVE_KEY: 'test',
    DISPUTE_PRIVATE_KEYS_JSON: JSON.stringify({ test: randomBytes(32).toString('base64') }),
  };
  const config = { get: (key: string) => values[key] } as AppConfigService;
  const cipher = new WorkspaceCipher(config);
  const tx = {
    $queryRaw: jest.fn(),
    userRole: { findFirst: jest.fn().mockResolvedValue({ roleId: 'admin' }) },
    user: { findFirst: jest.fn().mockResolvedValue({ id: admin.id }) },
    session: { findFirst: jest.fn().mockResolvedValue({ id: admin.sessionId }) },
    conversation: { findFirst: jest.fn().mockResolvedValue(room) },
    message: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue({ id: 'msg' }),
    },
    requestIntakeDraft: {
      findFirst: jest.fn().mockResolvedValue({
        userId: 'customer',
        description: 'private draft description',
        workType: 'REPAIR',
        specialty: 'AC',
      }),
    },
    adminActivityGrant: {
      create: jest.fn().mockImplementation(({ data }) => ({ ...data, id: grantId })),
      findFirst: jest.fn().mockResolvedValue(liveGrant),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    adminReviewPin: {
      findMany: jest.fn().mockResolvedValue([]),
      upsert: jest.fn(),
      deleteMany: jest.fn(),
    },
    adminReviewNote: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      deleteMany: jest.fn(),
    },
    dispute: {
      findFirst: jest.fn().mockResolvedValue(review),
      findUnique: jest.fn().mockResolvedValue({ bookingId: 'booking' }),
    },
    supportTicket: { findFirst: jest.fn().mockResolvedValue({ id: 'support' }) },
    auditEvent: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const audit = { record: jest.fn() };
  const transactions = { run: (fn: (db: typeof tx) => unknown) => fn(tx) };
  const service = new ActivityAccessService(transactions as never, audit as never, config, cipher);
  return { service, tx, audit, values };
}

describe('Activity review authorization', () => {
  it('uses live guards, primary-only drafts, CSRF, explicit permissions and non-cacheable responses', () => {
    const api = ActivityAccessController;
    expect(Reflect.getMetadata(GUARDS_METADATA, api)).toEqual(
      expect.arrayContaining([CsrfGuard, CurrentAdminGuard, PermissionsGuard]),
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, api.prototype.draft)).toContain(PrimaryAdminGuard);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, api.prototype.chat)).toEqual([
      'user:read:any',
      'provider:messages:read',
      'customer:messages:read',
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, api.prototype.draft)).toEqual([
      'user:read:any',
      'request:drafts:read',
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, api.prototype.audit)).toEqual([
      'user:read:any',
      'audit:read',
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, api.prototype.pin)).toEqual(
      expect.arrayContaining([
        'dispute:read:any',
        'dispute:request',
        'provider:messages:read',
        'customer:messages:read',
      ]),
    );
    for (const fn of [
      api.prototype.chat,
      api.prototype.draft,
      api.prototype.review,
      api.prototype.note,
      api.prototype.pin,
      api.prototype.close,
      api.prototype.audit,
    ]) {
      expect(Reflect.getMetadata(HEADERS_METADATA, fn)).toContainEqual({
        name: 'Cache-Control',
        value: 'private, no-store',
      });
    }
  });

  it.each([
    {},
    { ...safety, reference: '' },
    { ...safety, reference: 'private free text' },
    { ...safety, grantId },
    { grantId, query: 'q'.repeat(121) },
    { reason: 'OTHER', reference: 'INC-1' },
  ])('rejects invalid reason, reference or ambiguous payload', (input) => {
    const { service, tx } = fixture();
    expect(() => service.chat(admin, 'room', input)).toThrow('Invalid review request.');
    expect(tx.conversation.findFirst).not.toHaveBeenCalled();
  });

  it('checks live permission and session before reading, even with a grant', async () => {
    const { service, tx } = fixture();
    tx.userRole.findFirst.mockResolvedValueOnce(null);
    await expect(service.chat(admin, 'room', { grantId })).rejects.toMatchObject({ status: 403 });
    tx.session.findFirst.mockResolvedValueOnce(null);
    await expect(service.chat(admin, 'room', { grantId })).rejects.toMatchObject({ status: 403 });
    expect(tx.session.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: admin.sessionId,
          currentJti: admin.jti,
          userId: admin.id,
          revokedAt: null,
        }),
      }),
    );
    expect(tx.adminActivityGrant.findFirst).not.toHaveBeenCalled();
    expect(tx.message.findMany).not.toHaveBeenCalled();
  });

  it.each([{ sessionId: '' }, { jti: '' }, { roles: ['customer'] }, { accessExpiresAtSeconds: 1 }])(
    'refuses private content with stale or incomplete session claims',
    async (claims) => {
      const { service, tx } = fixture();
      const actor = { ...admin, ...claims };
      await expect(service.chat(actor, 'room', { grantId })).rejects.toMatchObject({ status: 403 });
      await expect(service.draft(actor, 'draft', safety)).rejects.toMatchObject({ status: 403 });
      expect(tx.requestIntakeDraft.findFirst).not.toHaveBeenCalled();
      expect(tx.message.findMany).not.toHaveBeenCalled();
    },
  );

  it('binds grant continuation to the authenticated user, session, room, type and fixed expiry', async () => {
    const { service, tx } = fixture();
    tx.adminActivityGrant.findFirst.mockResolvedValueOnce(null);
    await expect(service.chat(admin, 'different-room', { grantId })).rejects.toMatchObject({
      status: 403,
    });
    expect(tx.adminActivityGrant.findFirst).toHaveBeenCalledWith({
      where: {
        id: grantId,
        sessionId: admin.sessionId,
        session: { userId: admin.id },
        expiresAt: { gt: expect.any(Date) },
        targetType: 'CHAT',
        targetId: 'different-room',
      },
    });
    tx.adminActivityGrant.findFirst.mockResolvedValueOnce({ ...liveGrant, expiresAt: new Date(0) });
    await expect(service.chat(admin, 'room', { grantId })).rejects.toMatchObject({ status: 403 });
    expect(tx.message.findMany).not.toHaveBeenCalled();
  });

  it('returns a ten-minute viewing window without exposing attachment keys or logging content', async () => {
    const { service, tx, audit } = fixture();
    tx.message.findMany.mockResolvedValue(
      Array.from({ length: 51 }, (_, i) => ({
        id: 'msg-' + (100 - i),
        senderRole: 'SEEKER',
        body: 'private message text',
        createdAt: new Date(5000),
        photo: { messageId: 'msg', objectKey: 'private-photo' },
      })),
    );
    const start = Date.now();
    const first = await service.chat(admin, 'room', dispute);
    expect(Date.parse(first.expiresAt)).toBeGreaterThanOrEqual(start + 600000);
    expect(Date.parse(first.expiresAt)).toBeLessThanOrEqual(Date.now() + 600000);
    expect(first.nextCursor).toBe('1970-01-01T00:00:05.000Z|msg-51');
    expect(first.items).toHaveLength(50);
    expect(first.items[0]).toMatchObject({ id: 'msg-51', hasPhoto: true });
    expect(JSON.stringify(first)).not.toContain('private-photo');
    const page = await service.chat(admin, 'room', {
      grantId,
      query: 'secret string',
      cursor: first.nextCursor,
    });
    expect(page.expiresAt).toBe(liveGrant.expiresAt.toISOString());
    expect(tx.message.findMany.mock.calls[1][0].where).toMatchObject({
      deletedAt: null,
      conversationId: 'room',
      conversation: { deletedAt: null },
      body: { contains: 'secret string' },
      OR: [
        { createdAt: { lt: new Date(5000) } },
        { createdAt: new Date(5000), id: { lt: 'msg-51' } },
      ],
    });
    expect(tx.adminActivityGrant.create).toHaveBeenCalledTimes(1);
    await service.close(admin, { grantId });
    expect(tx.adminActivityGrant.delete).toHaveBeenCalledWith({ where: { id: grantId } });
    const events = audit.record.mock.calls.map(([event]) => event.metadata);
    expect(events.map((e) => e.action)).toEqual(['OPEN', 'READ', 'CLOSE']);
    for (const sensitive of [
      grantId,
      admin.sessionId,
      'private message text',
      'secret string',
      'private-photo',
    ]) {
      expect(JSON.stringify(events)).not.toContain(sensitive);
    }
  });

  it('returns no protected view on audit persistence failure', async () => {
    const { service, audit } = fixture();
    audit.record.mockRejectedValue(new Error('audit unavailable'));
    await expect(service.chat(admin, 'room', safety)).rejects.toThrow('audit unavailable');
    await expect(service.draft(admin, 'draft', safety)).rejects.toThrow('audit unavailable');
  });

  it('rejects unmatched bookings, invalid support tickets and mismatched participant identities', async () => {
    const { service, tx } = fixture();
    tx.dispute.findFirst.mockResolvedValueOnce({ ...review, bookingId: 'other-booking' });
    await expect(service.chat(admin, 'room', dispute)).rejects.toMatchObject({ status: 403 });
    tx.supportTicket.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.chat(admin, 'room', { reason: 'SUPPORT', reference: '29' }),
    ).rejects.toMatchObject({ status: 403 });
    expect(tx.supportTicket.findFirst.mock.calls[0][0].where).toMatchObject({
      ticketNumber: 29,
      requesterUserId: { in: ['customer', 'pro'] },
      closedAt: null,
      status: { not: 'CLOSED' },
    });
    tx.conversation.findFirst.mockResolvedValueOnce({
      ...room,
      booking: { ...room.booking, providerId: 'different' },
    });
    await expect(service.chat(admin, 'room', safety)).rejects.toMatchObject({ status: 404 });
    expect(tx.message.findMany).not.toHaveBeenCalled();
  });

  it('applies the directory ownership and archive rules on direct case and booking-only room reads', async () => {
    const { service, tx } = fixture();
    const request = { seekerUserId: 'other' };
    tx.dispute.findFirst.mockResolvedValueOnce({
      ...review,
      booking: { ...review.booking, request },
    });
    await expect(service.review(admin, 'case-1')).rejects.toMatchObject({ status: 404 });
    expect(tx.dispute.findFirst.mock.calls[0][0].where.booking).toMatchObject({
      seeker: { deletedAt: null },
      provider: { OR: [{ userId: null }, { user: { deletedAt: null } }] },
    });
    tx.conversation.findFirst.mockResolvedValueOnce({
      ...room,
      request: null,
      booking: { ...room.booking, request },
    });
    await expect(service.chat(admin, 'room', safety)).rejects.toMatchObject({ status: 404 });
    expect(tx.conversation.findFirst.mock.calls[0][0].where.AND).toContainEqual({
      OR: [{ bookingId: { not: null } }, { messages: { some: { deletedAt: null } } }],
    });
    expect(tx.adminReviewNote.findMany).not.toHaveBeenCalled();
    expect(tx.message.findMany).not.toHaveBeenCalled();
  });

  it('excludes admins involved in the booking, its original workspace, or the chat', async () => {
    const { service, tx } = fixture();
    tx.dispute.findFirst.mockResolvedValueOnce({
      ...review,
      workspace: { ...review.workspace, providerUserId: admin.id },
    });
    await expect(service.review(admin, 'case-1')).rejects.toMatchObject({ status: 404 });
    await expect(service.review({ ...admin, id: 'customer' }, 'case-1')).rejects.toMatchObject({
      status: 404,
    });
    await expect(service.chat({ ...admin, id: 'pro' }, 'room', safety)).rejects.toMatchObject({
      status: 404,
    });
    expect(tx.adminReviewNote.findMany).not.toHaveBeenCalled();
  });

  it('limits draft access to a verified primary admin and saved unpublished intake', async () => {
    const { service, tx, audit, values } = fixture();
    expect(() => service.draft(admin, 'draft', dispute)).toThrow('Invalid review request');
    values.PRIMARY_ADMIN_USER_ID = 'another';
    await expect(service.draft(admin, 'draft', safety)).rejects.toMatchObject({ status: 403 });
    expect(tx.requestIntakeDraft.findFirst).not.toHaveBeenCalled();
    values.PRIMARY_ADMIN_USER_ID = admin.id;
    const result = await service.draft(admin, 'draft', safety);
    expect(tx.requestIntakeDraft.findFirst.mock.calls[0][0]).toMatchObject({
      where: { id: 'draft', status: { in: ['DRAFT', 'REVIEWED'] }, snapshot: null },
      select: { userId: true, description: true, specialty: true, workType: true },
    });
    expect(result.description).toEqual('private draft description');
    expect(result).not.toHaveProperty('userId');
    expect(JSON.stringify(audit.record.mock.calls[0][0])).not.toContain(result.description);
  });
});

describe('Internal review artifacts', () => {
  it('persists authenticated encrypted notes and only an ID in the activity record', async () => {
    const { service, tx, audit } = fixture();
    const body = 'authored internal observation';
    tx.adminReviewNote.create.mockImplementation(({ data }) => {
      tx.adminReviewNote.findMany.mockResolvedValue([{ ...data, createdAt: new Date(), author }]);
    });
    const result = await service.note(admin, 'case-1', { body });
    expect(result.notes[0]).toMatchObject({ body, authorName: 'Case Reviewer' });
    expect(JSON.stringify(tx.adminReviewNote.create.mock.calls)).not.toContain(body);
    expect(JSON.stringify(audit.record.mock.calls[0][0])).not.toContain(body);
    expect(audit.record.mock.calls[0][0].metadata.noteId).toBe(result.notes[0].id);
  });

  it('keeps unavailable private storage explicit and never falls back to plaintext', async () => {
    const { service, tx, values } = fixture();
    delete values.DISPUTE_PRIVATE_ACTIVE_KEY;
    await expect(service.review(admin, 'case-1')).resolves.toMatchObject({
      notesAvailable: false,
      notes: [],
    });
    await expect(service.note(admin, 'case-1', { body: 'new note' })).rejects.toMatchObject({
      status: 503,
    });
    expect(tx.adminReviewNote.create).not.toHaveBeenCalled();
  });

  it.each([
    { assignedToUserId: 'someone-else' },
    { state: 'CLOSED' },
    { privateTextErasedAt: new Date() },
  ])('blocks writes to closed, erased, or unassigned cases', async (changes) => {
    const { service, tx } = fixture();
    tx.dispute.findFirst.mockResolvedValue({
      ...review,
      workspace: { ...review.workspace, ...changes },
    });
    await expect(service.note(admin, 'case-1', { body: 'note' })).rejects.toThrow();
    expect(tx.adminReviewNote.create).not.toHaveBeenCalled();
  });

  it('only links messages in the exact authorized dispute chat and never copies message text', async () => {
    const { service, tx } = fixture();
    await expect(service.pin(admin, 'different', pin)).rejects.toMatchObject({ status: 403 });
    tx.adminActivityGrant.findFirst.mockResolvedValueOnce({ ...liveGrant, ...safety });
    await expect(service.pin(admin, 'case-1', pin)).rejects.toMatchObject({ status: 403 });
    tx.message.findFirst.mockResolvedValueOnce(null);
    await expect(service.pin(admin, 'case-1', pin)).rejects.toMatchObject({ status: 404 });
    expect(tx.adminReviewPin.upsert).not.toHaveBeenCalled();
    await service.pin(admin, 'case-1', pin);
    expect(tx.message.findFirst.mock.calls[0][0]).toEqual({
      where: {
        id: 'msg',
        conversationId: 'room',
        deletedAt: null,
        conversation: { bookingId: 'booking', deletedAt: null },
      },
      select: { id: true },
    });
    expect(tx.adminReviewPin.upsert.mock.calls[0][0].create).toEqual({
      messageId: 'msg',
      disputeId: 'case-1',
      authorId: admin.id,
    });
    await service.pin(admin, 'case-1', { ...pin, pinned: false });
    expect(tx.adminReviewPin.deleteMany).toHaveBeenCalledWith({
      where: { messageId: 'msg', disputeId: 'case-1' },
    });
  });

  it('projects only the dedicated access trail and excludes arbitrary metadata', async () => {
    const { service, tx } = fixture();
    tx.auditEvent.findMany.mockResolvedValue([
      {
        id: 'event',
        createdAt: new Date(),
        user: author,
        metadata: {
          action: 'OPEN',
          targetType: 'CHAT',
          targetId: 'room',
          ...dispute,
          secret: 'unrelated',
        },
      },
    ]);
    tx.$queryRaw.mockResolvedValue([{ id: 'event', target: 'C278K4M2P', linked: 'N278K4M2P' }]);
    const result = await service.history(admin, {});
    expect(result.items[0]).toMatchObject({ targetCode: 'C278K4M2P', reference: 'N278K4M2P' });
    expect(tx.auditEvent.findMany.mock.calls[0][0].where).toEqual({
      type: 'STAFF_REQUEST',
      metadata: { path: ['scope'], equals: 'admin.activity.v1' },
    });
    expect(result.items[0].actorName).toBe('Case Reviewer');
    expect(result.items[0]).not.toHaveProperty('secret');
  });

  it('purges only the due workspace notes and pins inside the existing retention transaction', async () => {
    const { tx } = fixture();
    const cleanup = { updateMany: jest.fn() };
    const db = {
      ...tx,
      disputeWorkspace: { findFirst: async () => ({ disputeId: 'due' }), update: jest.fn() },
      disputeAppealRecord: { count: async () => 0, ...cleanup },
      disputeStatement: cleanup,
      disputeInformationRequest: cleanup,
      disputeResolutionProposal: cleanup,
      disputeDecisionRecord: cleanup,
    };
    const repo = {
      prisma: { client: db },
      lock: async () => ({
        disputeId: 'due',
        state: 'CLOSED',
        closedAt: new Date(0),
        privateTextDueAt: new Date(1000),
        policySnapshot: workspacePolicy({
          version: 'test',
          enabled: true,
          pilotUserIds: ['customer'],
          appealWindowHours: 24,
          requestWindowHours: 24,
          proposalWindowHours: 24,
          resolutionWindowHours: 24,
          evidenceRetentionDays: 30,
          draftRetentionHours: 24,
        }),
      }),
    };
    const lifecycle = new WorkspacePrivateLifecycle(
      repo as never,
      { run: (fn: (arg: typeof db) => unknown) => fn(db) } as never,
      { append: jest.fn() } as never,
    );
    expect(await lifecycle.eraseClosedCase()).toBe(true);
    for (const store of [db.adminReviewNote, db.adminReviewPin]) {
      expect(store.deleteMany).toHaveBeenCalledWith({ where: { disputeId: 'due' } });
    }
  });
});
