import type {
  CreateProviderWorkAreaChangeRequest,
  DecideProviderWorkAreaChangeRequest,
  DecideProviderWorkAreaChangeResponse,
  ListProviderWorkAreaChangesResponse,
  ProviderWorkAreaChangeStatus,
  ProviderWorkAreaChangeView,
} from '@homeservicemarketplace/contracts';
import { api } from '../api';

const ownPath = '/v1/me/provider/work-area-change';
const adminPath = '/v1/admin/provider-work-area-changes';

export async function getProviderWorkAreaChange(signal?: AbortSignal) {
  const { data } = await api.get<ProviderWorkAreaChangeView>(ownPath, { signal });
  return data;
}

export async function createProviderWorkAreaChange(body: CreateProviderWorkAreaChangeRequest) {
  const { data } = await api.post<ProviderWorkAreaChangeView>(ownPath, body);
  return data;
}

export async function cancelProviderWorkAreaChange(id: string) {
  const { data } = await api.post<ProviderWorkAreaChangeView>(
    `${ownPath}/${encodeURIComponent(id)}/cancel`,
  );
  return data;
}

export async function listProviderWorkAreaChanges(
  status: ProviderWorkAreaChangeStatus,
  cursor?: string,
  signal?: AbortSignal,
  providerProfileId?: string,
) {
  const { data } = await api.get<ListProviderWorkAreaChangesResponse>(adminPath, {
    params: {
      status,
      take: 20,
      ...(cursor ? { cursor } : {}),
      ...(providerProfileId ? { providerProfileId } : {}),
    },
    signal,
  });
  return data;
}

export async function decideProviderWorkAreaChange(
  id: string,
  action: 'approve' | 'reject',
  body: DecideProviderWorkAreaChangeRequest,
) {
  const { data } = await api.post<DecideProviderWorkAreaChangeResponse>(
    `${adminPath}/${encodeURIComponent(id)}/${action}`,
    body,
  );
  return data;
}
