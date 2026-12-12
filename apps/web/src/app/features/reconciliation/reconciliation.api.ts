import { useQuery } from '@tanstack/react-query';
import type {
  FinancialReconciliationActionRequestV2,
  FinancialReconciliationActionResultV2,
  FinancialReconciliationApprovalResultV2,
  FinancialReconciliationCaseV2,
  FinancialReconciliationProposalApprovalRequestV2,
  FinancialReconciliationProposalRequestV2,
  FinancialReconciliationProposalsV2,
  FinancialReconciliationProposalV2,
  FinancialReconciliationRunRequestV2,
  FinancialReconciliationRunsV2,
  FinancialReconciliationRunV2,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { isTerminalMoneyRead } from '../../hooks/provider/useMoneyAccess';
import { financialOperationsKeys } from '../financial-operations/financial-operations.api';

const base = '/v1/money/reconciliation';
export const reconciliationKeys = {
  actor: (userId: string) =>
    [...financialOperationsKeys.actor('admin', userId), 'workbench'] as const,
};
const privateRead = {
  retry: false,
  retryOnMount: false,
  staleTime: 0,
  gcTime: 0,
  refetchInterval: (query: { state: { error: unknown } }) =>
    isTerminalMoneyRead(query.state.error) ? false : 15_000,
  refetchOnWindowFocus: (query: { state: { error: unknown } }) =>
    !isTerminalMoneyRead(query.state.error),
  refetchOnReconnect: (query: { state: { error: unknown } }) =>
    !isTerminalMoneyRead(query.state.error),
} as const;

export async function getReconciliationRuns(signal?: AbortSignal) {
  return (await api.get<FinancialReconciliationRunsV2>(`${base}/runs`, { signal })).data;
}
export async function getReconciliationCase(id: string, signal?: AbortSignal) {
  return (
    await api.get<FinancialReconciliationCaseV2>(`${base}/exceptions/${encodeURIComponent(id)}`, {
      signal,
    })
  ).data;
}
export async function startReconciliationRun(
  input: FinancialReconciliationRunRequestV2,
  signal?: AbortSignal,
) {
  const result = (await api.post<FinancialReconciliationRunV2>(`${base}/runs`, input, { signal }))
    .data;
  if (
    result.contractVersion !== 'hsm.reconciliation.v2' ||
    !result.id ||
    !result.windowId ||
    result.mode !== 'SANDBOX' ||
    result.sourceKind !== 'PROVIDER_STATEMENT' ||
    !['RUNNING', 'COMPLETED', 'BLOCKED', 'FAILED'].includes(result.state) ||
    result.currency !== input.currency ||
    Date.parse(result.startsAt) !== Date.parse(input.startsAt) ||
    Date.parse(result.endsAt) !== Date.parse(input.endsAt)
  )
    throw new Error('The comparison response did not match its requested scope.');
  return result;
}
export async function actOnReconciliation(
  input: FinancialReconciliationActionRequestV2,
  signal?: AbortSignal,
) {
  const result = (
    await api.post<FinancialReconciliationActionResultV2>(`${base}/decisions`, input, { signal })
  ).data;
  if (
    result.contractVersion !== 'hsm.reconciliation.v2' ||
    result.exceptionId !== input.exceptionId ||
    !/^[a-f0-9]{64}$/u.test(result.payloadHash) ||
    (input.dryRun
      ? result.status !== 'DRY_RUN' ||
        result.revision !== input.expectedRevision ||
        result.decisionId !== null
      : result.status !== 'ACCEPTED' ||
        result.revision !== input.expectedRevision + 1 ||
        result.payloadHash !== input.payloadHash ||
        !result.decisionId)
  )
    throw new Error('The reconciliation decision response did not match its request.');
  return result;
}
export async function submitReconciliationProposal(
  input: FinancialReconciliationProposalRequestV2,
  signal?: AbortSignal,
) {
  const result = (
    await api.post<FinancialReconciliationProposalV2>(`${base}/proposals`, input, { signal })
  ).data;
  if (
    result.contractVersion !== 'hsm.reconciliation.v2' ||
    !result.id ||
    (Object.keys(input.proposal) as Array<keyof FinancialReconciliationActionRequestV2>).some(
      (key) => result.proposal[key] !== input.proposal[key],
    )
  )
    throw new Error('The stored proposal did not match its request.');
  return result;
}
export async function getReconciliationProposals(
  id: string,
  beforeRevision?: number,
  signal?: AbortSignal,
) {
  return (
    await api.get<FinancialReconciliationProposalsV2>(
      `${base}/exceptions/${encodeURIComponent(id)}/proposals`,
      { params: { ...(beforeRevision === undefined ? {} : { beforeRevision }) }, signal },
    )
  ).data;
}
export async function approveReconciliationProposal(
  id: string,
  input: FinancialReconciliationProposalApprovalRequestV2,
  signal?: AbortSignal,
) {
  return (
    await api.post<FinancialReconciliationApprovalResultV2>(
      `${base}/proposals/${encodeURIComponent(id)}/approval`,
      input,
      { signal },
    )
  ).data;
}
export function useReconciliationRuns(userId: string) {
  return useQuery({
    ...privateRead,
    enabled: Boolean(userId),
    queryKey: [...reconciliationKeys.actor(userId), 'runs'],
    queryFn: ({ signal }) => getReconciliationRuns(signal),
  });
}
export function useReconciliationCase(userId: string, id: string | null) {
  return useQuery({
    ...privateRead,
    enabled: Boolean(userId && id),
    queryKey: [...reconciliationKeys.actor(userId), 'case', id],
    queryFn: ({ signal }) => {
      if (!id) throw new Error('A reconciliation case is required');
      return getReconciliationCase(id, signal);
    },
  });
}
export function useReconciliationProposals(userId: string, id: string, beforeRevision?: number) {
  return useQuery({
    ...privateRead,
    enabled: Boolean(userId && id),
    queryKey: [...reconciliationKeys.actor(userId), 'proposals', id, beforeRevision],
    queryFn: ({ signal }) => getReconciliationProposals(id, beforeRevision, signal),
  });
}
