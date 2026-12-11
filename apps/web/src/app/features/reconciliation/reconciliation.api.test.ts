import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import {
  actOnReconciliation,
  approveReconciliationProposal,
  getReconciliationCase,
  getReconciliationProposals,
  reconciliationKeys,
  startReconciliationRun,
  submitReconciliationProposal,
} from './reconciliation.api';
import { SYNTHETIC_HASH, syntheticProposal, syntheticRun } from './reconciliation.test-fixtures';

describe('R34 authenticated transport contract doubles', () => {
  let mock: MockAdapter;
  beforeEach(() => {
    mock = new MockAdapter(api);
  });
  afterEach(() => mock.restore());
  it('binds a run to the configured source without an account or provider override', async () => {
    mock.onPost('/v1/money/reconciliation/runs').reply(200, syntheticRun());
    const input = {
      contractVersion: 'hsm.reconciliation.v2' as const,
      expectedSourceId: 'approved-source',
      currency: 'SEK',
      startsAt: '2026-12-01T00:00:00.000Z',
      endsAt: '2026-12-01T01:00:00.000Z',
      idempotencyKey: 'same-run-identifier',
    };
    await startReconciliationRun(input);
    expect(JSON.parse(mock.history.post[0].data)).toEqual(input);
  });
  it('encodes case IDs, uses bounded proposal cursors and cancels stale reads', async () => {
    const controller = new AbortController();
    mock.onGet().reply(200, {});
    await getReconciliationCase('case/01', controller.signal);
    await getReconciliationProposals('case/01', 12, controller.signal);
    expect(mock.history.get[0].url).toBe('/v1/money/reconciliation/exceptions/case%2F01');
    expect(mock.history.get[1].params).toEqual({ beforeRevision: 12 });
    expect(mock.history.get[0].signal).toBe(controller.signal);
  });
  it('approves a stored server proposal without accepting a client-supplied maker or changed payload', async () => {
    mock
      .onPost('/v1/money/reconciliation/proposals/p%2F1/approval')
      .reply(200, { approvalDecisionId: 'receipt' });
    const input = {
      contractVersion: 'hsm.reconciliation.v2' as const,
      idempotencyKey: 'checker-approval-key',
    };
    await approveReconciliationProposal('p/1', input);
    expect(JSON.parse(mock.history.post[0].data)).toEqual(input);
  });
  it('rejects apparent decision success for a different payload or exception', async () => {
    const input = syntheticProposal().proposal;
    mock.onPost('/v1/money/reconciliation/decisions').reply(200, {
      contractVersion: 'hsm.reconciliation.v2',
      status: 'ACCEPTED',
      exceptionId: 'other-case',
      revision: 4,
      payloadHash: SYNTHETIC_HASH,
      decisionId: 'decision-01',
    });
    await expect(actOnReconciliation(input)).rejects.toThrow('did not match');
  });
  it('requires a stored submission response to retain the exact proposal identity', async () => {
    const record = syntheticProposal();
    mock
      .onPost('/v1/money/reconciliation/proposals')
      .reply(200, { ...record, proposal: { ...record.proposal, payloadHash: 'b'.repeat(64) } });
    await expect(
      submitReconciliationProposal({
        contractVersion: 'hsm.reconciliation.v2',
        proposal: record.proposal,
        idempotencyKey: 'fixture-00000001',
      }),
    ).rejects.toThrow('did not match');
  });
  it('rejects a changed proposal reason even when its advertised hash is unchanged', async () => {
    const record = syntheticProposal();
    mock
      .onPost('/v1/money/reconciliation/proposals')
      .reply(200, { ...record, proposal: { ...record.proposal, reasonCode: 'UNREVIEWED_REASON' } });
    await expect(
      submitReconciliationProposal({
        contractVersion: 'hsm.reconciliation.v2',
        proposal: record.proposal,
        idempotencyKey: 'fixture-00000002',
      }),
    ).rejects.toThrow('did not match');
  });
  it('rejects apparent run success for a different currency or window', async () => {
    mock.onPost('/v1/money/reconciliation/runs').reply(200, { ...syntheticRun(), currency: 'USD' });
    await expect(
      startReconciliationRun({
        contractVersion: 'hsm.reconciliation.v2',
        currency: 'SEK',
        startsAt: syntheticRun().startsAt,
        endsAt: syntheticRun().endsAt,
        idempotencyKey: 'same-window-key-01',
        expectedSourceId: 'approved-source',
      }),
    ).rejects.toThrow('requested scope');
  });
  it('separates cached private data by current authenticated actor', () => {
    expect(reconciliationKeys.actor('maker')).not.toEqual(reconciliationKeys.actor('checker'));
  });
});
