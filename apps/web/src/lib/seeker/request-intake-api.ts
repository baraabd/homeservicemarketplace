import type {
  IntakeAiResult,
  IntakeCatalogResponse,
  IntakeDraftInput,
  IntakeDraftUpdate,
  IntakeSessionListResponse,
  IntakeSessionView,
} from '@homeservicemarketplace/contracts';
import { api } from '../api';

const ROOT = '/v1/me/request-intakes';
export async function getIntakeCatalog(signal?: AbortSignal): Promise<IntakeCatalogResponse> {
  return (await api.get<IntakeCatalogResponse>(`${ROOT}/templates`, { signal })).data;
}
export async function listIntakeDrafts(signal?: AbortSignal): Promise<IntakeSessionListResponse> {
  return (await api.get<IntakeSessionListResponse>(ROOT, { signal })).data;
}
export async function getIntakeDraft(id: string): Promise<IntakeSessionView> {
  return (await api.get<IntakeSessionView>(`${ROOT}/${encodeURIComponent(id)}`)).data;
}
export async function createIntakeDraft(input: IntakeDraftInput): Promise<IntakeSessionView> {
  return (await api.post<IntakeSessionView>(ROOT, input)).data;
}
export async function updateIntakeDraft(
  id: string,
  input: IntakeDraftUpdate,
): Promise<IntakeSessionView> {
  return (await api.patch<IntakeSessionView>(`${ROOT}/${encodeURIComponent(id)}`, input)).data;
}
export async function reviewIntakeDraft(
  id: string,
  expectedRevision: number,
): Promise<IntakeSessionView> {
  return (
    await api.post<IntakeSessionView>(`${ROOT}/${encodeURIComponent(id)}/review`, {
      expectedRevision,
    })
  ).data;
}
export async function discardIntakeDraft(
  id: string,
  expectedRevision: number,
): Promise<IntakeSessionView> {
  return (
    await api.post<IntakeSessionView>(`${ROOT}/${encodeURIComponent(id)}/discard`, {
      expectedRevision,
    })
  ).data;
}
export async function assistIntakeDraft(
  id: string,
  expectedRevision: number,
  locale: 'ar' | 'en',
  workItemId?: string,
): Promise<{ revision: number; result: IntakeAiResult }> {
  return (
    await api.post<{ revision: number; result: IntakeAiResult }>(
      `${ROOT}/${encodeURIComponent(id)}/assist`,
      { expectedRevision, locale, ...(workItemId ? { workItemId } : {}) },
      { timeout: 20_000 },
    )
  ).data;
}
