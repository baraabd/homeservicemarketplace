import type { OutboxEvent, PrismaTx } from '@homeservicemarketplace/database';

import { OutboxEventType } from '../../../../infrastructure/outbox/outbox.tokens';
import { AppError } from '../../../../shared/errors/app-error';
import { JoiningIdentityService } from './joining-identity.service';

const userId = 'provider';
const profileId = 'profile';
const caseId = 'case';
const joining = { submissionId: 'application', documentId: 'identity' };
const createdAt = new Date('2026-01-01');
const uploadedAt = new Date('2026-01-02');
const submittedAt = new Date('2026-01-03');
const requirements = {
  policyVersion: 'policy-v1',
  subjectScope: { countryCode: 'SY', providerType: 'INDIVIDUAL' },
  verificationRequired: true,
  requirements: [
    { kind: 'INDIVIDUAL_IDENTITY', serviceCategoryId: null, fromVersion: 'policy-v1' },
  ],
};
const document = { id: joining.documentId, uploadedAt };
const draft = {
  id: caseId,
  createdAt,
  providerProfileId: profileId,
  providerProfile: { userId },
  documents: [document],
  requirementsSnapshot: { ...requirements, joining },
};
const application = {
  id: joining.submissionId,
  submittedByUserId: userId,
  submittedAt,
  decidedAt: null,
};
const clean = { caseId, assetId: 'asset', scanState: 'CLEAN' };

function fixture() {
  const findDraft = jest.fn().mockResolvedValue(draft);
  const latest = jest.fn().mockResolvedValue(application);
  const update = jest.fn().mockResolvedValue({});
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: profileId }]),
    verificationCase: { findFirst: findDraft, update },
    providerOnboardingSubmission: { findFirst: latest },
  } as unknown as PrismaTx;
  const joiningRequirements = jest.fn().mockResolvedValue(requirements);
  const submit = jest.fn().mockResolvedValue({ state: 'SUBMITTED', changed: true });
  const service = new JoiningIdentityService({ joiningRequirements } as never, { submit } as never);
  const attach = () =>
    service.attach(tx, userId, profileId, joining.submissionId, joining.documentId);
  const scan = (payload: unknown = clean) =>
    service.handle({ eventType: OutboxEventType.EVIDENCE_SCANNED, payload } as OutboxEvent, tx);
  return { service, attach, scan, tx, findDraft, latest, update, joiningRequirements, submit };
}

describe('JoiningIdentityService', () => {
  it('rejects stale or foreign evidence without authorizing any case changes', async () => {
    const { attach, findDraft, update, joiningRequirements, submit } = fixture();
    findDraft.mockResolvedValue(null);
    await expect(attach()).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(findDraft.mock.calls[0][0].where).toMatchObject({
      state: 'DRAFT',
      providerProfileId: profileId,
      providerProfile: { userId, deletedAt: null },
      documents: {
        some: {
          id: joining.documentId,
          uploadedByUserId: userId,
          supersededAt: null,
          serviceCategoryId: null,
          kind: { in: ['INDIVIDUAL_IDENTITY', 'AUTHORIZED_REPRESENTATIVE_IDENTITY'] },
          mediaAsset: {
            ownerUserId: userId,
            visibility: 'RESTRICTED',
            uploadCompletedAt: { not: null },
            deletedAt: null,
            erasureStartedAt: null,
          },
        },
      },
    });
    expect(joiningRequirements).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('pins the application scope, accepts a pending scan and resumes just once after a clean scan', async () => {
    const { service, attach, scan, tx, findDraft, update, joiningRequirements, submit } = fixture();
    expect(service.eventTypes).toContain(OutboxEventType.EVIDENCE_SCANNED);
    submit.mockRejectedValueOnce(
      new AppError('VALIDATION_ERROR', 'scan pending', 422, {
        blockers: [{ code: 'EVIDENCE_NOT_CLEAN', scanState: 'PENDING' }],
      }),
    );
    await attach();
    expect(joiningRequirements).toHaveBeenCalledWith(userId, createdAt, tx);
    expect(update.mock.calls[0][0]).toMatchObject({
      where: { id: caseId, state: 'DRAFT' },
      data: {
        policyVersion: 'policy-v1',
        country: 'SY',
        providerType: 'INDIVIDUAL',
        requirementsSnapshot: { ...requirements, joining },
      },
    });
    expect(submit).toHaveBeenCalledWith(userId, { caseId, expectedState: 'DRAFT' }, tx);
    const requirementsSnapshot = update.mock.calls[0][0].data.requirementsSnapshot;
    findDraft.mockResolvedValueOnce({ ...draft, requirementsSnapshot }).mockResolvedValue(null);
    await scan();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenLastCalledWith(userId, { caseId, expectedState: 'DRAFT' }, tx);
    await scan();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('honors withdrawal and a completed case before looking up an application', async () => {
    const { scan, findDraft, latest, submit } = fixture();
    findDraft.mockResolvedValue(null);
    await scan();
    expect(findDraft.mock.calls[0][0]).toMatchObject({
      where: {
        id: caseId,
        state: 'DRAFT',
        providerProfile: { deletedAt: null, onboardingState: 'DOCUMENTS_REQUIRED' },
      },
      select: { documents: { where: { supersededAt: null } } },
    });
    expect(latest).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it.each([
    ['no current application', null],
    ['newer application', { ...application, id: 'later' }],
    ['foreign submitter', { ...application, submittedByUserId: 'another-provider' }],
    ['decided application', { ...application, decidedAt: submittedAt }],
  ])('does not resume a scan with %s', async (_label, row) => {
    const { scan, latest, submit } = fixture();
    latest.mockResolvedValue(row);
    await scan();
    expect(latest.mock.calls[0][0]).toMatchObject({
      where: { providerProfileId: profileId },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it.each([
    ['missing intent', { requirementsSnapshot: requirements }],
    ['invalid intent', { requirementsSnapshot: { joining: { ...joining, submissionId: 3 } } }],
    ['replaced identity', { documents: [{ ...document, id: 'replacement' }] }],
    [
      'additional evidence uploaded after applying',
      { documents: [document, { id: 'new-document', uploadedAt: new Date('2026-01-04') }] },
    ],
  ])('does not submit a case with %s', async (_label, changes) => {
    const { scan, findDraft, submit } = fixture();
    findDraft.mockResolvedValue({ ...draft, ...changes });
    await scan();
    expect(submit).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { scanState: 'CLEAN' },
    { ...clean, scanState: 'QUARANTINED' },
    { ...clean, scanState: 'SCAN_FAILED' },
  ])('ignores unusable scan outcomes before accessing case data (%j)', async (payload) => {
    const { scan, tx, submit } = fixture();
    await scan(payload);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('keeps the case open for other outstanding requirements without retrying the scan', async () => {
    const { scan, submit } = fixture();
    submit.mockRejectedValue(
      new AppError('VALIDATION_ERROR', 'missing licence', 422, {
        blockers: [{ code: 'MISSING_EVIDENCE', kind: 'CATEGORY_LICENSE' }],
      }),
    );
    await expect(scan()).resolves.toBeUndefined();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it.each([
    new Error('transaction unavailable'),
    new AppError('CONFLICT', 'changed case', 409, { blockers: [] }),
    new AppError('VALIDATION_ERROR', 'unrelated', 422),
  ])('propagates %s to the transaction owner', async (failure) => {
    const { attach, scan, submit } = fixture();
    submit.mockRejectedValue(failure);
    await expect(attach()).rejects.toBe(failure);
    await expect(scan()).rejects.toBe(failure);
  });
});
