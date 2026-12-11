import type {
  FinancialReconciliationProposalApprovalRequestV2,
  FinancialReconciliationProposalV2,
} from '@homeservicemarketplace/contracts';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { useLang } from '../../i18n/LanguageContext';
import { formatFinancialDate } from '../financial-operations/money-format';
import { approveReconciliationProposal, actOnReconciliation } from './reconciliation.api';
import {
  RECONCILIATION_ACTION_LABELS,
  RECONCILIATION_COPY,
  RECONCILIATION_PROPOSAL_LABELS,
} from './reconciliation.copy';
import { reconciliationIdempotencyKey } from './reconciliation.forms';
import { useReconciliationCommand } from './use-reconciliation-command';
import {
  ReconciliationCommandNotice,
  ReconciliationDetail,
  ReconciliationNotice,
  reconciliationActionClass,
} from './reconciliation.ui';

type Approval = {
  id: string;
  input: FinancialReconciliationProposalApprovalRequestV2;
  expectedHash: string;
};
async function approveStored(request: Approval, signal?: AbortSignal) {
  const response = await approveReconciliationProposal(request.id, request.input, signal);
  if (
    response.contractVersion !== 'hsm.reconciliation.v2' ||
    response.payloadHash !== request.expectedHash ||
    !response.approvalDecisionId ||
    !Number.isFinite(Date.parse(response.expiresAt))
  )
    throw new Error('The approval response did not match the stored proposal.');
  return response;
}

export function ReconciliationProposal({
  item,
  userId,
  fresh,
  onRefresh,
  onForbidden,
}: {
  item: FinancialReconciliationProposalV2;
  userId: string;
  fresh: boolean;
  onRefresh: () => void;
  onForbidden: () => void;
}) {
  const { lang } = useLang();
  const t = RECONCILIATION_COPY[lang];
  const approval = useReconciliationCommand(
    `${userId}:${item.id}:approval`,
    approveStored,
    onRefresh,
    onForbidden,
  );
  const execution = useReconciliationCommand(
    `${userId}:${item.id}:execute`,
    actOnReconciliation,
    onRefresh,
    onForbidden,
  );
  const maker = item.makerUserId === userId;
  const locked = !fresh || approval.locked || execution.locked;
  const expired = ['EXPIRED', 'STALE', 'APPROVAL_REVOKED'].includes(item.status);
  return (
    <Card className="min-w-0 space-y-4 p-4" data-testid={`proposal-${item.id}`}>
      <h4 className="font-semibold">{RECONCILIATION_PROPOSAL_LABELS[lang][item.status]}</h4>
      <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
        <ReconciliationDetail label={t.proposalId}>{item.id}</ReconciliationDetail>
        <ReconciliationDetail label={t.action}>
          {RECONCILIATION_ACTION_LABELS[lang][item.proposal.action]}
        </ReconciliationDetail>
        <ReconciliationDetail label={t.reason}>{item.proposal.reasonCode}</ReconciliationDetail>
        <ReconciliationDetail label={t.revision}>
          {item.proposal.expectedRevision.toLocaleString(lang)}
        </ReconciliationDetail>
        <ReconciliationDetail label={t.maker}>{item.makerUserId}</ReconciliationDetail>
        <ReconciliationDetail label={t.expires}>
          {formatFinancialDate(item.expiresAt, lang)}
        </ReconciliationDetail>
        {item.proposal.correctionTransactionId && (
          <ReconciliationDetail label={t.correction}>
            {item.proposal.correctionTransactionId}
          </ReconciliationDetail>
        )}
        {item.approval && (
          <>
            <ReconciliationDetail label={t.checker}>
              {item.approval.checkerUserId}
            </ReconciliationDetail>
            <ReconciliationDetail label={t.expires}>
              {formatFinancialDate(item.approval.expiresAt, lang)}
            </ReconciliationDetail>
          </>
        )}
      </dl>
      {expired && <ReconciliationNotice>{t.proposalExpired}</ReconciliationNotice>}
      {maker && item.status === 'PENDING_APPROVAL' && (
        <ReconciliationNotice>{t.selfApproval}</ReconciliationNotice>
      )}
      {!maker && item.canApprove && item.status === 'PENDING_APPROVAL' && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{t.approveHint}</p>
          <Button
            className={reconciliationActionClass}
            disabled={locked}
            onClick={() => {
              void approval.submit({
                id: item.id,
                expectedHash: item.proposal.payloadHash ?? '',
                input: {
                  contractVersion: 'hsm.reconciliation.v2',
                  idempotencyKey: reconciliationIdempotencyKey(),
                },
              });
            }}
          >
            {t.approve}
          </Button>
        </div>
      )}
      {maker &&
        item.canExecute &&
        item.status === 'APPROVED' &&
        item.approval &&
        item.approval.checkerUserId !== userId && (
          <Button
            className={reconciliationActionClass}
            disabled={locked}
            onClick={() => {
              if (item.approval)
                void execution.submit({
                  ...item.proposal,
                  dryRun: false,
                  approvalDecisionId: item.approval.approvalDecisionId,
                });
            }}
          >
            {t.execute}
          </Button>
        )}
      <ReconciliationCommandNotice command={approval} success={t.approved} />
      <ReconciliationCommandNotice command={execution} success={t.accepted} />
    </Card>
  );
}
