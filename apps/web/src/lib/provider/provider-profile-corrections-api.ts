import type {
  MutateProviderProfileCorrectionResponse,
  ProviderProfileCorrectionsView,
  SubmitProviderProfileCorrection,
} from '@homeservicemarketplace/contracts';
import { api } from '../api';

const path = '/v1/me/provider/profile-corrections';
export const providerProfileCorrectionsKey = ['provider', 'profile-corrections'] as const;

export async function getProviderProfileCorrections(signal?: AbortSignal) {
  return (await api.get<ProviderProfileCorrectionsView>(path, { signal })).data;
}

export async function submitProviderProfileCorrection(
  id: string,
  body: SubmitProviderProfileCorrection,
) {
  return (
    await api.post<MutateProviderProfileCorrectionResponse>(
      `${path}/${encodeURIComponent(id)}/submit`,
      body,
    )
  ).data;
}
