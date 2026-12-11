import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { ReconciliationCase } from './ReconciliationCase';
import { ReconciliationProposal } from './ReconciliationProposals';
import { SYNTHETIC_HASH, syntheticCase, syntheticProposal } from './reconciliation.test-fixtures';

describe('R34 reviewed decisions (HTTP contract doubles, not provider acceptance)', () => {
  let mock: MockAdapter;
  beforeEach(() => {
    localStorage.clear();
    mock = new MockAdapter(api);
  });
  afterEach(() => {
    cleanup();
    mock.restore();
  });
  const refreshed = vi.fn();
  const forbidden = vi.fn();
  function form(fresh = true, userId = 'maker-01') {
    const detail = syntheticCase();
    return (
      <LanguageProvider>
        <ReconciliationCase
          detail={detail}
          userId={userId}
          fresh={fresh}
          proposals={{
            contractVersion: 'hsm.reconciliation.v2',
            items: [],
            limit: 25,
            nextBeforeRevision: null,
          }}
          onRefresh={refreshed}
          onForbidden={forbidden}
          beforeRevisions={[undefined]}
          onProposalPage={() => undefined}
        />
      </LanguageProvider>
    );
  }
  function fill(action = 'RESOLVE') {
    fireEvent.change(screen.getByLabelText('Proposed action'), { target: { value: action } });
    fireEvent.change(screen.getByLabelText('Reason code'), { target: { value: 'SOURCE_CHECKED' } });
  }
  function previewReply() {
    mock.onPost('/v1/money/reconciliation/decisions').reply((config) => {
      const request = JSON.parse(config.data);
      return [
        200,
        {
          contractVersion: 'hsm.reconciliation.v2',
          status: request.dryRun ? 'DRY_RUN' : 'ACCEPTED',
          exceptionId: request.exceptionId,
          revision: request.expectedRevision + (request.dryRun ? 0 : 1),
          payloadHash: SYNTHETIC_HASH,
          decisionId: request.dryRun ? null : 'decision-01',
          reason: null,
        },
      ];
    });
  }
  it('previews without executing and submits the exact immutable proposal for checker review', async () => {
    previewReply();
    mock
      .onPost('/v1/money/reconciliation/proposals')
      .reply((config) => [
        200,
        { ...syntheticProposal(), proposal: JSON.parse(config.data).proposal },
      ]);
    render(form());
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Check the proposed action' }));
    expect(
      await screen.findByText(
        'The server checked this exact proposal. No decision has been executed.',
      ),
    ).toBeVisible();
    expect(mock.history.post).toHaveLength(1);
    const preview = JSON.parse(mock.history.post[0].data);
    expect(preview.dryRun).toBe(true);
    expect(preview.approvalDecisionId).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Submit for independent review' }));
    expect(
      await screen.findByText('The proposal was stored for independent review.'),
    ).toBeVisible();
    const submitted = JSON.parse(mock.history.post[1].data);
    expect(submitted.proposal).toEqual({ ...preview, dryRun: false, payloadHash: SYNTHETIC_HASH });
    expect(submitted.idempotencyKey).not.toBe(preview.idempotencyKey);
    expect(mock.history.post.some((request) => request.url?.endsWith('/approval'))).toBe(false);
  });
  it('invalidates preview immediately when a proposal field changes', async () => {
    previewReply();
    render(form());
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Check the proposed action' }));
    await screen.findByRole('button', { name: 'Submit for independent review' });
    fireEvent.change(screen.getByLabelText('Reason code'), { target: { value: 'NEW_REASON' } });
    expect(screen.queryByRole('button', { name: 'Submit for independent review' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Check the proposed action' })).toBeVisible();
  });
  it('executes a non-resolution disposition using the exact preview key and server hash', async () => {
    previewReply();
    render(form());
    fill('ACKNOWLEDGE');
    fireEvent.click(screen.getByRole('button', { name: 'Check the proposed action' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Execute the checked proposal' }));
    expect(
      await screen.findByText(
        'The server recorded the decision. Refreshing the current case and history.',
      ),
    ).toBeVisible();
    const [preview, execute] = mock.history.post.map((request) => JSON.parse(request.data));
    expect(execute).toEqual({ ...preview, dryRun: false, payloadHash: SYNTHETIC_HASH });
  });
  it('does not expose action controls based on stale or denied reads', () => {
    render(form(false));
    fill();
    expect(screen.getByRole('button', { name: 'Check the proposed action' })).toBeDisabled();
    expect(mock.history.post).toHaveLength(0);
  });
  it('clears local proposal drafts when the authenticated actor changes', () => {
    const mounted = render(form());
    fill();
    mounted.rerender(form(true, 'checker-01'));
    expect(screen.getByLabelText('Reason code')).toHaveValue('');
  });
  it('does not permit a maker to approve their own proposal even if a stale capability says true', () => {
    render(
      <LanguageProvider>
        <ReconciliationProposal
          item={syntheticProposal()}
          userId="maker-01"
          fresh
          onRefresh={refreshed}
          onForbidden={forbidden}
        />
      </LanguageProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Approve this exact proposal' })).toBeNull();
    expect(
      screen.getByText(
        'You created this proposal. A different authorized reviewer must approve it.',
      ),
    ).toBeVisible();
  });
  it('a checker approves only the stored proposal ID and cannot execute for the maker', async () => {
    mock.onPost('/v1/money/reconciliation/proposals/proposal-01/approval').reply(200, {
      contractVersion: 'hsm.reconciliation.v2',
      approvalDecisionId: 'approval-01',
      payloadHash: SYNTHETIC_HASH,
      expiresAt: '2099-12-01T10:00:00.000Z',
    });
    render(
      <LanguageProvider>
        <ReconciliationProposal
          item={syntheticProposal()}
          userId="checker-01"
          fresh
          onRefresh={refreshed}
          onForbidden={forbidden}
        />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Approve this exact proposal' }));
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(Object.keys(JSON.parse(mock.history.post[0].data)).sort()).toEqual([
      'contractVersion',
      'idempotencyKey',
    ]);
    expect(screen.queryByRole('button', { name: 'Execute the checked proposal' })).toBeNull();
  });
  it.each([
    ['en', 'Proposed action'],
    ['ar', 'الإجراء المقترح'],
  ] as const)('keeps the %s action label independent of its option text', (lang, label) => {
    localStorage.setItem('hsm.lang', lang);
    render(form());
    const action = screen.getByRole('combobox', { name: label }) as HTMLSelectElement;
    expect(action.labels).toHaveLength(1);
    const associatedLabel = action.labels![0];
    expect(associatedLabel.textContent).toBe(label);
    expect(action.id).not.toBe('');
    expect(associatedLabel.htmlFor).toBe(action.id);
    expect(associatedLabel.control).toBe(action);
    fireEvent.change(action, { target: { value: 'RESOLVE' } });
    expect(associatedLabel.textContent).toBe(label);
    expect(action).toHaveAccessibleName(label);
  });
  it('renders Arabic review labels and preserves semantic input associations', () => {
    localStorage.setItem('hsm.lang', 'ar');
    render(form());
    expect(screen.getByLabelText('الإجراء المقترح')).toBeVisible();
    expect(screen.getByLabelText('رمز السبب')).toBeVisible();
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
  });
});
