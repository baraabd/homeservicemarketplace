import { Prisma } from '@homeservicemarketplace/database';
import { AdminVerificationSubmissionRequestService } from './admin-verification-submission-request.service';

const createdAt = new Date('2026-12-06T09:00:00Z');
const draftInput = { expectedState: 'DRAFT' as const, expectedSubmittedAt: null };

function harness() {
  const kase = {
    id: 'synthetic-case',
    state: 'DRAFT',
    submittedAt: null as Date | null,
    providerProfileId: 'synthetic-provider',
    providerProfile: { userId: 'owner', user: { deletedAt: null as Date | null } },
  };
  let prior: { createdAt: Date } | null = null;
  const db = {
    verificationCase: { findFirst: jest.fn(async () => kase), update: jest.fn() },
    verificationDocument: { update: jest.fn() },
    providerWorkAccessGrant: { update: jest.fn(), create: jest.fn() },
    notification: { findUnique: jest.fn(async () => prior) },
  };
  const run = jest.fn(async (write: (trx: typeof db) => Promise<unknown>) => write(db));
  const resolveFreshForUser = jest.fn(async () => new Set(['verification:decide']));
  const createForUser = jest.fn(async (_input: unknown, _transaction: unknown) => {
    prior = { createdAt };
    return { id: 'notification-1', createdAt };
  });
  const record = jest.fn();
  const service = new AdminVerificationSubmissionRequestService(
    { run } as never,
    { resolveFreshForUser } as never,
    { createForUser } as never,
    { record } as never,
  );
  return { service, kase, db, run, resolveFreshForUser, createForUser, record };
}

describe('admin verification submission reminder', () => {
  it('notifies the provider with a private destination and audits without changing the case, documents or grant', async () => {
    const h = harness();
    const result = await h.service.request('reviewer', h.kase.id, draftInput);
    expect(result).toEqual({
      caseId: h.kase.id,
      state: 'DRAFT',
      sent: true,
      requestedAt: createdAt.toISOString(),
    });
    expect(h.resolveFreshForUser).toHaveBeenCalledWith('reviewer', h.db);
    expect(h.createForUser).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'owner',
        actorUserId: 'reviewer',
        resourceType: 'VERIFICATION_CASE',
        resourceId: h.kase.id,
        type: 'VERIFICATION_ACTION_REQUIRED',
        deepLink: '/provider/verification',
        dedupeKey: 'verification.submission-request:synthetic-case:DRAFT:initial',
      }),
      h.db,
    );
    expect(h.record).toHaveBeenCalledWith(
      {
        type: 'VERIFICATION_CASE_SUBMISSION_REQUESTED',
        userId: 'reviewer',
        metadata: {
          caseId: h.kase.id,
          providerProfileId: 'synthetic-provider',
          caseState: 'DRAFT',
          grantsWorkAccess: false,
          grantsVerifiedBadge: false,
        },
      },
      h.db,
    );
    expect(h.db.verificationCase.update).not.toHaveBeenCalled();
    expect(h.db.verificationDocument.update).not.toHaveBeenCalled();
    expect(h.db.providerWorkAccessGrant.update).not.toHaveBeenCalled();
    expect(h.db.providerWorkAccessGrant.create).not.toHaveBeenCalled();
  });

  it('replays the same reminder without a second notification or audit', async () => {
    const h = harness();
    await h.service.request('reviewer', h.kase.id, draftInput);
    expect(await h.service.request('another-reviewer', h.kase.id, draftInput)).toMatchObject({
      sent: false,
      requestedAt: createdAt.toISOString(),
    });
    expect(h.createForUser).toHaveBeenCalledTimes(1);
    expect(h.record).toHaveBeenCalledTimes(1);
  });

  it('rechecks authority even when the reminder already exists', async () => {
    const h = harness();
    await h.service.request('reviewer', h.kase.id, draftInput);
    h.resolveFreshForUser.mockResolvedValue(new Set());
    await expect(h.service.request('reviewer', h.kase.id, draftInput)).rejects.toMatchObject({
      status: 403,
    });
    expect(h.createForUser).toHaveBeenCalledTimes(1);
  });

  it('refuses self-review', async () => {
    const h = harness();
    await expect(h.service.request('owner', h.kase.id, draftInput)).rejects.toMatchObject({
      status: 403,
      details: { reason: 'SELF_REVIEW' },
    });
    expect(h.createForUser).not.toHaveBeenCalled();
  });

  it('refuses a stale draft after the provider submitted', async () => {
    const h = harness();
    h.kase.state = 'SUBMITTED';
    h.kase.submittedAt = createdAt;
    await expect(h.service.request('reviewer', h.kase.id, draftInput)).rejects.toMatchObject({
      status: 409,
    });
    expect(h.createForUser).not.toHaveBeenCalled();
  });

  it('refuses a reminder for a previous action-required cycle', async () => {
    const h = harness();
    h.kase.state = 'ACTION_REQUIRED';
    h.kase.submittedAt = createdAt;
    await expect(
      h.service.request('reviewer', h.kase.id, {
        expectedState: 'ACTION_REQUIRED',
        expectedSubmittedAt: '2026-12-01T09:00:00.000Z',
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(h.createForUser).not.toHaveBeenCalled();
  });

  it('can remind the current returned case without expiring it', async () => {
    const h = harness();
    h.kase.state = 'ACTION_REQUIRED';
    h.kase.submittedAt = createdAt;
    const result = await h.service.request('reviewer', h.kase.id, {
      expectedState: 'ACTION_REQUIRED',
      expectedSubmittedAt: createdAt.toISOString(),
    });
    expect(result).toMatchObject({ sent: true, state: 'ACTION_REQUIRED' });
    expect(h.createForUser.mock.calls[0]?.[0]).toMatchObject({
      dedupeKey: `verification.submission-request:synthetic-case:ACTION_REQUIRED:${createdAt.toISOString()}`,
    });
    expect(h.db.verificationCase.update).not.toHaveBeenCalled();
  });

  it('does not send to a deleted account', async () => {
    const h = harness();
    h.kase.providerProfile.user.deletedAt = createdAt;
    await expect(h.service.request('reviewer', h.kase.id, draftInput)).rejects.toMatchObject({
      status: 404,
    });
    expect(h.createForUser).not.toHaveBeenCalled();
  });

  it('retries a unique-key race under fresh authorization', async () => {
    const h = harness();
    h.run.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Concurrent notification', {
        code: 'P2002',
        clientVersion: 'synthetic',
      }),
    );
    expect(await h.service.request('reviewer', h.kase.id, draftInput)).toMatchObject({
      sent: true,
    });
    expect(h.run).toHaveBeenCalledTimes(2);
  });
});
