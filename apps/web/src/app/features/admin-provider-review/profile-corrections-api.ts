import type {
  CancelProviderProfileCorrection,
  DecideProviderProfileCorrection,
  MutateProviderProfileCorrectionResponse,
  ProviderProfileCorrectionsView,
  RequestProviderProfileCorrection,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';

const path = (id: string) => `/v1/admin/providers/${encodeURIComponent(id)}/profile-corrections`;
export const profileCorrectionsQueryKey = (id: string) =>
  ['admin', 'profile-corrections', id] as const;

export async function getProfileCorrections(id: string, signal?: AbortSignal) {
  return (await api.get<ProviderProfileCorrectionsView>(path(id), { signal })).data;
}
export async function requestProfileCorrection(id: string, body: RequestProviderProfileCorrection) {
  return (await api.post<MutateProviderProfileCorrectionResponse>(path(id), body)).data;
}
export async function decideProfileCorrection(
  id: string,
  requestId: string,
  body: DecideProviderProfileCorrection,
) {
  return (
    await api.post<MutateProviderProfileCorrectionResponse>(
      `${path(id)}/${encodeURIComponent(requestId)}/decide`,
      body,
    )
  ).data;
}
export async function cancelProfileCorrection(
  id: string,
  requestId: string,
  body: CancelProviderProfileCorrection,
) {
  return (
    await api.post<MutateProviderProfileCorrectionResponse>(
      `${path(id)}/${encodeURIComponent(requestId)}/cancel`,
      body,
    )
  ).data;
}
