import type {
  AnnualCatalog,
  AnnualPaymentMethod,
  AnnualSandboxProvider,
  AnnualSandboxView,
  AnnualSandboxChange,
  AnnualPlan,
  AnnualPlanCode,
  ShamCashConfig,
} from '@homeservicemarketplace/contracts';
import { hasAnnualPrice } from './pricing';
import { api } from '../../../lib/api';
import { paymentCountKey, paymentQueueKey } from '../../../lib/annual-payment-keys';

const admin = '/v1/admin/annual-plans';
const provider = '/v1/me/annual-plans';

interface Period {
  subscriptionId: string;
  planCode: AnnualPlanCode;
  startsAt: string;
  expiresAt: string;
}

export interface Proof {
  publicCode?: string;
  paymentCode?: string;
  id: string;
  providerName: string;
  methodId?: string;
  methodNameAr?: string;
  methodNameEn?: string;
  gatewayVersion?: number;
  countryCode?: string;
  expiresAt?: string | null;
  startsAt?: string | null;
  paidAt?: string | null;
  manualReview?: boolean;
  manualApproval?: boolean;
  providerProfileId?: string;
  providerPhone?: string | null;
  providerCity?: string | null;
  providerHeadline?: string | null;
  providerEmail?: string | null;
  providerVerified?: boolean;
  providerCompletedJobs?: number;
  providerRating?: number;
  planCode: AnnualPlanCode;
  planVersion: number;
  transactionRef: string;
  amountSyp: number | null;
  status: 'pending_review' | 'approved' | 'rejected';
  adminNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
  recipient: string;
  settlementRecorded: boolean;
  canApprove: boolean;
}

export interface Payments extends Pick<
  AnnualCatalog,
  'manualReviewEnabled' | 'manualReviewBlocked' | 'manualFallbackAvailable' | 'paymentMode'
> {
  current: Period | null;
  next: Period | null;
  proofs: Proof[];
  scannerReady: boolean;
  legacyMembershipActive?: boolean;
  blockedByOtherEnvironment?: boolean;
}

export type ProviderCatalog = Pick<AnnualCatalog, 'plans' | 'shamCash'> & {
  current: AnnualPlan;
  storeLocked?: boolean;
  methods?: AnnualPaymentMethod[];
  countryCode?: string;
  simulation?: AnnualSandboxView['simulation'];
};

export const annualKeys = {
  admin: (id: string) => ['admin', 'annual-plans', id] as const,
  sandbox: (adminId: string) => ['admin', 'annual-sandbox', adminId] as const,
  pending: (id: string) => [...paymentCountKey, id] as const,
  queue: (id: string) => [...paymentQueueKey, id] as const,
  mine: (id: string) => ['provider', 'annual-plans', id] as const,
};

export async function getCatalog(signal: AbortSignal) {
  const { data } = await api.get<AnnualCatalog>(admin, { signal });
  if (
    !Array.isArray(data?.plans) ||
    !data.plans.every(hasAnnualPrice) ||
    !Array.isArray(data.history) ||
    !data.shamCash
  )
    throw new Error('Invalid catalog');
  return data;
}

export async function savePlan(plan: AnnualPlan, reason: string) {
  return (await api.put<AnnualPlan>(`${admin}/${plan.code}`, { plan, reason })).data;
}

export async function saveGateway(config: ShamCashConfig, reason: string) {
  return (await api.put<ShamCashConfig>(`${admin}/shamcash`, { config, reason })).data;
}

export async function savePaymentMethod(method: AnnualPaymentMethod, reason: string) {
  return (await api.put<AnnualPaymentMethod>(`${admin}/methods`, { method, reason })).data;
}

export async function getPendingPaymentCount(signal: AbortSignal) {
  const { data } = await api.get<{ count: number }>(`${admin}/payments/count`, { signal });
  if (!Number.isSafeInteger(data?.count) || data.count < 0) throw new Error('Invalid count');
  return data.count;
}

export async function analyzeReceipt(id: string, signal: AbortSignal) {
  const { data } = await api.post<{ transactionRef: string | null; amountSyp: number | null }>(
    `${admin}/payments/${encodeURIComponent(id)}/analyze`,
    {},
    { signal },
  );
  return data;
}

export async function getReviewQueue(signal: AbortSignal, after?: string) {
  const { data } = await api.get<{ proofs: Proof[] }>(`${admin}/payments`, {
    signal,
    ...(after ? { params: { after } } : {}),
  });
  if (!Array.isArray(data?.proofs)) throw new Error('Invalid receipt queue');
  return data.proofs;
}

export function getReceipt(id: string, signal: AbortSignal) {
  return receiptImage(admin, id, signal);
}

export function getMyReceipt(id: string, signal: AbortSignal) {
  return receiptImage(provider, id, signal);
}

async function receiptImage(
  scope: typeof admin | typeof provider,
  id: string,
  signal: AbortSignal,
) {
  const { data } = await api.get<Blob>(`${scope}/payments/${encodeURIComponent(id)}/receipt`, {
    signal,
    responseType: 'blob',
  });
  if (!['image/jpeg', 'image/png'].includes(data.type))
    throw new Error('Unsupported receipt format');
  return data;
}

type ReviewAction =
  | { decision: 'approve' | 'reject'; adminNote: string; expiresAt?: string }
  | {
      transactionRef: string;
      amountSyp: number;
      paidAt: string;
      companyAccountVerified: true;
    }
  | { transactionRef: string; amountSyp: number };

export async function reviewProof(id: string, action: ReviewAction) {
  await api.post(
    `${admin}/payments/${encodeURIComponent(id)}/${'decision' in action ? 'decision' : 'settlement'}`,
    action,
  );
}

export async function getMyPaymentHistory(signal: AbortSignal, after: string) {
  const { data } = await api.get<{ proofs: Proof[] }>(`${provider}/payments`, {
    signal,
    params: { after },
  });
  if (!Array.isArray(data?.proofs)) throw new Error('Invalid payment history');
  return data.proofs;
}

export async function getMyPlans(signal: AbortSignal) {
  const [catalog, payments] = await Promise.all([
    api.get<ProviderCatalog>('/v1/me/provider/annual-plans', { signal }),
    api.get<Payments>(`${provider}/payments`, { signal }),
  ]);
  if (
    !catalog.data?.current ||
    !catalog.data.shamCash ||
    !Array.isArray(catalog.data.plans) ||
    !catalog.data.plans.every(hasAnnualPrice) ||
    !Array.isArray(payments.data?.proofs)
  )
    throw new Error('Invalid subscription state');
  return { ...catalog.data, payments: payments.data };
}

export async function submitProof(
  plan: AnnualPlan,
  gatewayVersion: number,
  transactionRef: string,
  receipt: File,
  methodId?: string,
  simulationEndsAt?: string,
) {
  const body = new FormData();
  body.append('planCode', plan.code);
  body.append('planVersion', String(plan.version));
  body.append('gatewayVersion', String(gatewayVersion));
  body.append('transactionRef', transactionRef.trim());
  if (methodId) body.append('methodId', methodId);
  if (simulationEndsAt) body.append('simulationEndsAt', simulationEndsAt);
  body.append('receipt', receipt);
  const { data } = await api.post<{ manualReview?: boolean }>(`${provider}/payments`, body);
  return data?.manualReview === true;
}

export async function switchToBasic(subscriptionId: string) {
  await api.post(`${provider}/basic`, { subscriptionId });
}

export async function searchSandboxProviders(q: string, signal: AbortSignal) {
  const { data } = await api.get<{ items: AnnualSandboxProvider[] }>(`${admin}/sandbox`, {
    params: { q },
    signal,
  });
  if (!Array.isArray(data?.items)) throw new Error('Invalid sandbox search');
  return data.items;
}

const sandboxPath = (id: string) => `${admin}/sandbox/${encodeURIComponent(id)}`;

function readSandbox(data: AnnualSandboxView, id: string) {
  if (
    data?.provider?.id !== id ||
    !data?.current?.code ||
    !Array.isArray(data.history) ||
    !Number.isInteger(data.version) ||
    typeof data.blocked !== 'boolean'
  )
    throw new Error('Invalid sandbox profile');
  return data;
}

export async function getSandbox(id: string, signal: AbortSignal) {
  return readSandbox((await api.get<AnnualSandboxView>(sandboxPath(id), { signal })).data, id);
}

export async function changeSandbox(id: string, change: AnnualSandboxChange) {
  return readSandbox((await api.post<AnnualSandboxView>(sandboxPath(id), change)).data, id);
}
