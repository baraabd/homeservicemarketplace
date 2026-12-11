import { type FinancialReconciliationActionRequestV2 } from '@homeservicemarketplace/contracts';
import {
  ReconciliationExceptionService,
  actionPayloadHash,
} from './reconciliation-exception.service';

const now = new Date('2026-12-11T12:00:00Z');
function proposal(
  patch: Partial<FinancialReconciliationActionRequestV2> = {},
): FinancialReconciliationActionRequestV2 {
  return {
    contractVersion: 'hsm.reconciliation.v2',
    exceptionId: 'exception-1',
    action: 'ACKNOWLEDGE',
    expectedRevision: 0,
    reasonCode: 'SOURCE_REVIEWED',
    correctionTransactionId: null,
    dryRun: true,
    idempotencyKey: 'decision-test-key-1',
    payloadHash: null,
    approvalDecisionId: null,
    ...patch,
  };
}
function fixture() {
  const operation = {
    exceptionId: 'exception-1',
    revision: 0,
    exception: {
      resolvedAt: null as Date | null,
      subjectType: 'PaymentConfirmation',
      subjectId: 'confirmation-1',
    },
    window: { mode: 'SANDBOX', currency: 'USD' },
  };
  const db = {
    $queryRaw: jest.fn().mockResolvedValue([{ now }]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    user: { findFirst: jest.fn().mockResolvedValue({ id: 'actor' }) },
    moneyCommand: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'command-1' }),
    },
    moneyReconciliationCase: {
      findUnique: jest.fn().mockResolvedValue(operation),
      update: jest.fn(),
    },
    moneyReconciliationDecision: { create: jest.fn().mockResolvedValue({ id: 'decision-1' }) },
    moneyReconciliationException: { update: jest.fn() },
    moneyPaymentConfirmation: {
      findUnique: jest.fn().mockResolvedValue({ ledgerTransactionId: 'posting-1' }),
    },
    ledgerTransaction: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const permissions = {
    resolveFreshForUser: jest
      .fn()
      .mockResolvedValue(new Set(['money:reconciliation:review', 'money:reconciliation:approve'])),
  };
  const transactions = { run: jest.fn(async <T>(fn: (tx: typeof db) => Promise<T>) => fn(db)) };
  const audit = { record: jest.fn() },
    outbox = { enqueue: jest.fn() },
    config = { get: jest.fn().mockReturnValue(true) };
  return {
    db,
    operation,
    permissions,
    audit,
    outbox,
    config,
    service: new ReconciliationExceptionService(
      transactions as never,
      permissions as never,
      audit as never,
      outbox as never,
      config as never,
    ),
  };
}
describe('R34 current operator authority and immutable decisions', () => {
  it('creates a deterministic preview without a financial or decision write', async () => {
    const f = fixture();
    const input = proposal();
    await expect(f.service.action('maker-1', input)).resolves.toMatchObject({
      status: 'DRY_RUN',
      payloadHash: actionPayloadHash('maker-1', input),
    });
    expect(f.db.moneyCommand.create).not.toHaveBeenCalled();
    expect(f.db.moneyReconciliationDecision.create).not.toHaveBeenCalled();
    expect(f.outbox.enqueue).not.toHaveBeenCalled();
  });
  it('rejects disabled rollout, stale grants and inactive administrators before creating a decision', async () => {
    const f = fixture();
    f.config.get.mockReturnValue(false);
    await expect(f.service.action('maker-1', proposal())).rejects.toMatchObject({ status: 503 });
    f.config.get.mockReturnValue(true);
    f.permissions.resolveFreshForUser.mockResolvedValue(new Set());
    await expect(f.service.action('maker-1', proposal())).rejects.toMatchObject({ status: 403 });
    f.permissions.resolveFreshForUser.mockResolvedValue(new Set(['money:reconciliation:review']));
    f.db.user.findFirst.mockResolvedValue(null);
    await expect(f.service.action('maker-1', proposal())).rejects.toMatchObject({ status: 403 });
    expect(f.db.moneyReconciliationDecision.create).not.toHaveBeenCalled();
  });
  it.each([
    { expectedRevision: 1 },
    { payloadHash: 'b'.repeat(64), dryRun: false },
    { action: 'REOPEN' as const },
  ])('rejects stale version, changed preview and invalid transition %#', async (patch) => {
    const f = fixture();
    await expect(f.service.action('maker-1', proposal(patch))).rejects.toMatchObject({
      status: 409,
    });
    expect(f.db.moneyReconciliationDecision.create).not.toHaveBeenCalled();
  });
  it('requires a submitted proposal and an independently authenticated checker for resolution', async () => {
    const f = fixture();
    const input = proposal({ action: 'RESOLVE', dryRun: false });
    input.payloadHash = actionPayloadHash('maker-1', input);
    await expect(f.service.action('maker-1', input)).rejects.toMatchObject({
      details: { reason: 'RECONCILIATION_CHECKER_REQUIRED' },
    });
    await expect(
      f.service.approve('maker-1', {
        contractVersion: input.contractVersion,
        makerUserId: 'maker-1',
        proposal: input,
        idempotencyKey: 'approve-test-key-1',
      }),
    ).rejects.toMatchObject({ details: { reason: 'RECONCILIATION_INPUT_INVALID' } });
    expect(f.db.moneyReconciliationDecision.create).not.toHaveBeenCalled();
  });
  it.each(['EXPIRED', 'OTHER_PAYLOAD', 'SELF_CHECK'])(
    'rejects %s checker evidence',
    async (scenario) => {
      const f = fixture();
      const input = proposal({
        action: 'RESOLVE',
        dryRun: false,
        approvalDecisionId: 'approval-1',
      });
      input.payloadHash = actionPayloadHash('maker-1', input);
      const checker = scenario === 'SELF_CHECK' ? 'maker-1' : 'checker-1';
      f.db.moneyCommand.findUnique.mockImplementation(
        async ({ where }: { where: { id?: string } }) =>
          where.id
            ? {
                action: 'reconciliation.approval',
                actorUserId: checker,
                response: {
                  proposalId: 'submitted-proposal-1',
                  exceptionId: input.exceptionId,
                  makerUserId: 'maker-1',
                  checkerUserId: checker,
                  expectedRevision: 0,
                  payloadHash: scenario === 'OTHER_PAYLOAD' ? 'c'.repeat(64) : input.payloadHash,
                  expiresAt: new Date(
                    now.getTime() + (scenario === 'EXPIRED' ? -1 : 60_000),
                  ).toISOString(),
                },
              }
            : null,
      );
      await expect(f.service.action('maker-1', input)).rejects.toThrow();
      expect(f.db.moneyReconciliationDecision.create).not.toHaveBeenCalled();
    },
  );
  it('records a checked disposition and audit atomically without writing money', async () => {
    const f = fixture();
    const input = proposal({ dryRun: false });
    input.payloadHash = actionPayloadHash('maker-1', input);
    await expect(f.service.action('maker-1', input)).resolves.toMatchObject({
      status: 'ACCEPTED',
      revision: 1,
    });
    expect(f.db.moneyReconciliationDecision.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        makerUserId: 'maker-1',
        revision: 1,
        payloadHash: input.payloadHash,
      }),
    });
    expect(f.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'MONEY_COMMAND_ACCEPTED' }),
      f.db,
    );
    expect(f.db.moneyReconciliationException.update).not.toHaveBeenCalled();
  });
  it.each(['RESOLVE ', 'resolve', 'constructor', '__proto__', '', null, ['RESOLVE']])(
    'rejects forged action %j before selecting any decision policy',
    async (action) => {
      const f = fixture();
      await expect(f.service.action('maker-1', { ...proposal(), action })).rejects.toMatchObject({
        status: 400,
      });
      expect(f.db.moneyCommand.findUnique).not.toHaveBeenCalled();
      expect(f.db.moneyReconciliationCase.update).not.toHaveBeenCalled();
      expect(f.db.moneyReconciliationException.update).not.toHaveBeenCalled();
      expect(f.db.moneyReconciliationDecision.create).not.toHaveBeenCalled();
    },
  );
  it.each(['ACKNOWLEDGE', 'REQUEST_RECHECK'] as const)(
    '%s can record only its fixed non-resolution effect without checker rights',
    async (action) => {
      const f = fixture();
      f.permissions.resolveFreshForUser.mockResolvedValue(new Set(['money:reconciliation:review']));
      const input = proposal({ action, dryRun: false, reasonCode: 'RESOLVE' });
      input.payloadHash = actionPayloadHash('maker-1', input);
      await expect(f.service.action('maker-1', input)).resolves.toMatchObject({
        status: 'ACCEPTED',
      });
      expect(f.db.moneyReconciliationDecision.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ action, checkerUserId: null }),
      });
      expect(f.db.moneyReconciliationException.update).not.toHaveBeenCalled();
      expect(f.outbox.enqueue).toHaveBeenCalledTimes(action === 'REQUEST_RECHECK' ? 1 : 0);
    },
  );
  it('rejects caller-supplied authorization policy fields even on a valid resolution', async () => {
    const f = fixture();
    await expect(
      f.service.action('maker-1', {
        ...proposal({ action: 'RESOLVE', dryRun: false }),
        requiresIndependentChecker: false,
        resolutionEffect: 'RESOLVE',
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(f.db.moneyReconciliationDecision.create).not.toHaveBeenCalled();
  });
  it('reopens a resolved case with review authority and only clears its resolution', async () => {
    const f = fixture();
    f.operation.exception.resolvedAt = now;
    f.permissions.resolveFreshForUser.mockResolvedValue(new Set(['money:reconciliation:review']));
    const input = proposal({ action: 'REOPEN', dryRun: false });
    input.payloadHash = actionPayloadHash('maker-1', input);
    await expect(f.service.action('maker-1', input)).resolves.toMatchObject({ status: 'ACCEPTED' });
    expect(f.db.moneyReconciliationDecision.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'REOPEN', checkerUserId: null }),
    });
    expect(f.db.moneyReconciliationException.update).toHaveBeenCalledWith({
      where: { id: 'exception-1' },
      data: { resolvedAt: null, resolutionCode: null },
    });
  });
  it.each(['ACKNOWLEDGE', 'REQUEST_RECHECK', 'REOPEN'] as const)(
    '%s cannot reuse a resolution preview or attach its approval receipt',
    async (action) => {
      const f = fixture();
      if (action === 'REOPEN') f.operation.exception.resolvedAt = now;
      const resolution = proposal({ action: 'RESOLVE', dryRun: false });
      const altered = {
        ...resolution,
        action,
        payloadHash: actionPayloadHash('maker-1', resolution),
      };
      await expect(f.service.action('maker-1', altered)).rejects.toMatchObject({
        details: { reason: 'RECONCILIATION_PREVIEW_CHANGED' },
      });
      altered.payloadHash = actionPayloadHash('maker-1', altered);
      await expect(
        f.service.action('maker-1', {
          ...altered,
          approvalDecisionId: 'approval-1',
        }),
      ).rejects.toMatchObject({ details: { reason: 'RECONCILIATION_CHECKER_NOT_APPLICABLE' } });
      expect(f.db.moneyReconciliationException.update).not.toHaveBeenCalled();
      expect(f.db.moneyReconciliationDecision.create).not.toHaveBeenCalled();
    },
  );
  it('enqueues a recheck from the persisted decision exactly once', async () => {
    const f = fixture();
    const input = proposal({ action: 'REQUEST_RECHECK', dryRun: false });
    input.payloadHash = actionPayloadHash('maker-1', input);
    const accepted = await f.service.action('maker-1', input);
    const write = f.db.moneyCommand.create.mock.calls[0][0];
    f.db.moneyCommand.findUnique.mockResolvedValue({ ...write.data, response: accepted });
    await expect(f.service.action('maker-1', input)).resolves.toEqual(accepted);
    expect(f.outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(f.db.moneyReconciliationDecision.create).toHaveBeenCalledTimes(1);
    f.permissions.resolveFreshForUser.mockResolvedValue(new Set());
    await expect(f.service.action('maker-1', input)).rejects.toMatchObject({ status: 403 });
  });
  it('refuses arbitrary posted transactions as correction evidence', async () => {
    const f = fixture();
    await expect(
      f.service.action('maker-1', proposal({ correctionTransactionId: 'posting-unrelated' })),
    ).rejects.toThrow();
    expect(f.db.ledgerTransaction.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          kind: 'REVERSAL',
          status: 'POSTED',
          reversesTransactionId: 'posting-1',
          currency: 'USD',
        }),
      }),
    );
  });
});

function proposalFixture() {
  const f = fixture();
  const commands = new Map<string, Record<string, unknown>>();
  let sequence = 0;
  f.permissions.resolveFreshForUser.mockResolvedValue(
    new Set(['money:review:read', 'money:reconciliation:review', 'money:reconciliation:approve']),
  );
  f.db.moneyCommand.create.mockImplementation(async ({ data }) => {
    const command = { id: `stored-command-${++sequence}`, createdAt: now, ...data };
    commands.set(command.id, command);
    return command;
  });
  f.db.moneyCommand.findUnique.mockImplementation(async ({ where }) =>
    where.id
      ? (commands.get(where.id) ?? null)
      : ([...commands.values()].find(
          (command) => command.idempotencyKey === where.idempotencyKey,
        ) ?? null),
  );
  f.db.moneyReconciliationCase.update.mockImplementation(async ({ data }) => {
    f.operation.revision = data.revision;
    return f.operation;
  });
  f.db.moneyReconciliationException.update.mockImplementation(async ({ data }) => {
    f.operation.exception.resolvedAt = data.resolvedAt;
    return f.operation.exception;
  });
  const input = proposal({ action: 'RESOLVE', dryRun: false });
  input.payloadHash = actionPayloadHash('maker-1', input);
  const submission = {
    contractVersion: input.contractVersion,
    proposal: input,
    idempotencyKey: 'submit-proposal-key-1',
  };
  return { ...f, commands, input, submission };
}
describe('R34 server-held maker/checker proposals', () => {
  it('stores the exact preview once, makes it retrievable, and only lets a second current reviewer approve', async () => {
    const f = proposalFixture();
    const submitted = await f.service.submitProposal('maker-1', f.submission);
    expect(submitted).toMatchObject({
      status: 'PENDING_APPROVAL',
      makerUserId: 'maker-1',
      canApprove: false,
      canExecute: false,
      proposal: f.input,
    });
    await expect(f.service.submitProposal('maker-1', f.submission)).resolves.toEqual(submitted);
    expect(f.db.moneyCommand.create).toHaveBeenCalledTimes(1);
    expect(await f.service.proposal('checker-1', submitted.id)).toMatchObject({
      canApprove: true,
      canExecute: false,
    });
    await expect(
      f.service.approveSubmitted('maker-1', submitted.id, {
        contractVersion: f.input.contractVersion,
        idempotencyKey: 'fixture-00000001',
      }),
    ).rejects.toMatchObject({ details: { reason: 'RECONCILIATION_CHECKER_INVALID' } });
    const request = {
      contractVersion: f.input.contractVersion,
      idempotencyKey: 'fixture-00000001',
    };
    const approval = await f.service.approveSubmitted('checker-1', submitted.id, request);
    await expect(f.service.approveSubmitted('checker-1', submitted.id, request)).resolves.toEqual(
      approval,
    );
    expect(await f.service.proposal('maker-1', submitted.id)).toMatchObject({
      status: 'APPROVED',
      canExecute: true,
      approval: { approvalDecisionId: approval.approvalDecisionId },
    });
    const execution = { ...f.input, approvalDecisionId: approval.approvalDecisionId };
    const accepted = await f.service.action('maker-1', execution);
    await expect(f.service.action('maker-1', execution)).resolves.toEqual(accepted);
    expect(await f.service.proposal('maker-1', submitted.id)).toMatchObject({
      status: 'ACCEPTED',
      canExecute: false,
      acceptedDecisionId: accepted.decisionId,
    });
    expect(f.db.moneyReconciliationDecision.create).toHaveBeenCalledTimes(1);
  });
  it('rejects altered raw proposals, changed submit keys and unsubmitted checker assertions', async () => {
    const f = proposalFixture();
    const submitted = await f.service.submitProposal('maker-1', f.submission);
    await expect(
      f.service.submitProposal('maker-1', {
        ...f.submission,
        idempotencyKey: 'different-submit-key',
      }),
    ).rejects.toMatchObject({ details: { reason: 'RECONCILIATION_PROPOSAL_ALREADY_SUBMITTED' } });
    await expect(
      f.service.approve('checker-1', {
        contractVersion: f.input.contractVersion,
        proposalId: submitted.id,
        makerUserId: 'maker-1',
        proposal: { ...f.input, reasonCode: 'ALTERED_REASON' },
        idempotencyKey: 'fixture-00000001',
      }),
    ).rejects.toThrow();
    await expect(
      f.service.approveSubmitted('checker-1', 'missing-proposal', {
        contractVersion: f.input.contractVersion,
        idempotencyKey: 'fixture-00000001',
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(f.db.moneyReconciliationDecision.create).not.toHaveBeenCalled();
  });
  it('expires the server-held proposal and refuses a stale case revision before checker authorization is written', async () => {
    const f = proposalFixture();
    const submitted = await f.service.submitProposal('maker-1', f.submission);
    f.db.$queryRaw.mockResolvedValue([{ now: new Date(now.getTime() + 15 * 60_000) }]);
    await expect(
      f.service.approveSubmitted('checker-1', submitted.id, {
        contractVersion: f.input.contractVersion,
        idempotencyKey: 'fixture-00000001',
      }),
    ).rejects.toMatchObject({ details: { reason: 'RECONCILIATION_PROPOSAL_EXPIRED' } });
    expect(await f.service.proposal('maker-1', submitted.id)).toMatchObject({
      status: 'EXPIRED',
      canExecute: false,
    });
    f.db.$queryRaw.mockResolvedValue([{ now }]);
    f.operation.revision = 1;
    await expect(
      f.service.approveSubmitted('checker-1', submitted.id, {
        contractVersion: f.input.contractVersion,
        idempotencyKey: 'fixture-00000001',
      }),
    ).rejects.toMatchObject({ details: { reason: 'RECONCILIATION_REVISION_CHANGED' } });
    expect(await f.service.proposal('maker-1', submitted.id)).toMatchObject({
      status: 'STALE',
      canApprove: false,
    });
    expect(f.db.moneyCommand.create).toHaveBeenCalledTimes(1);
  });
  it('rechecks checker grants on both proposal reads and execution', async () => {
    const f = proposalFixture();
    const submitted = await f.service.submitProposal('maker-1', f.submission);
    const approval = await f.service.approveSubmitted('checker-1', submitted.id, {
      contractVersion: f.input.contractVersion,
      idempotencyKey: 'fixture-00000001',
    });
    f.permissions.resolveFreshForUser.mockImplementation(
      async (userId) =>
        new Set(userId === 'checker-1' ? [] : ['money:review:read', 'money:reconciliation:review']),
    );
    expect(await f.service.proposal('maker-1', submitted.id)).toMatchObject({
      status: 'APPROVAL_REVOKED',
      canExecute: false,
    });
    await expect(
      f.service.action('maker-1', { ...f.input, approvalDecisionId: approval.approvalDecisionId }),
    ).rejects.toMatchObject({ status: 403 });
    expect(f.db.moneyReconciliationDecision.create).not.toHaveBeenCalled();
  });
});
