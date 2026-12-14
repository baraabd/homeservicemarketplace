import type {
  CreateVerificationCaseResponse,
  CurrentVerificationCaseResponse,
  FinalizeEvidenceUploadResponse,
  PrepareEvidenceUploadRequest,
  PrepareEvidenceUploadResponse,
  ProviderCapabilitiesResponse,
  VerificationDocumentKindCode,
} from '@homeservicemarketplace/contracts';

import { isAxiosError } from 'axios';
import { api } from '../api';

// Sprint 9B.11 — typed wrappers around the provider's own verification surface.
//
// Same shape as the sibling provider-*-api modules: `api` carries credentials,
// the request interceptor attaches CSRF on mutations, and the 401-refresh
// interceptor handles token rotation. Nothing here re-implements any of that.
//
// EVIDENCE UPLOAD IS NOT THE PUBLIC MEDIA PIPELINE. Portfolio photos go through
// /v1/media/presigned-url and land in public storage; identity documents go
// through these three calls and land in RESTRICTED storage, are malware
// scanned, and are readable only by their owner and an authorised reviewer.
// The two must never be collapsed into one helper — see Sprint 9B.10's doc for
// what depends on the separation.

export async function getProviderCapabilities(): Promise<ProviderCapabilitiesResponse> {
  const { data } = await api.get<ProviderCapabilitiesResponse>('/v1/me/provider/capabilities');
  return data;
}

export async function getVerificationCase(): Promise<CurrentVerificationCaseResponse> {
  const { data } = await api.get<CurrentVerificationCaseResponse>(
    '/v1/me/provider/verification/case',
  );
  return data;
}

export async function startVerificationCase(): Promise<CreateVerificationCaseResponse> {
  // No body. Creating resumes the open case when there is one, so a retry
  // after a timeout returns what already exists rather than a second attempt.
  const { data } = await api.post<CreateVerificationCaseResponse>(
    '/v1/me/provider/verification/case',
  );
  return data;
}

export async function submitVerificationCase(): Promise<unknown> {
  const { data } = await api.post('/v1/me/provider/verification/case/submit');
  return data;
}

export interface EvidenceUploadInput {
  file: File;
  kind: VerificationDocumentKindCode;
  serviceCategoryId?: string | null;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

/**
 * The whole three-step evidence upload, as one call.
 *
 * prepare → PUT the bytes → finalize. Kept together because a caller that ran
 * only the first two would leave a prepared asset with no document attached —
 * an orphan the cleanup sweep eventually reaps, and in the meantime a provider
 * who believes they uploaded something that is not there.
 */
export async function uploadEvidence(
  input: EvidenceUploadInput,
): Promise<FinalizeEvidenceUploadResponse> {
  const path = '/v1/me/provider/verification/evidence';
  const request: PrepareEvidenceUploadRequest = {
    kind: input.kind,
    serviceCategoryId: input.serviceCategoryId ?? null,
    declaredMimeType: input.file.type,
    sizeBytes: input.file.size,
    filename: input.file.name,
  };
  const config = { signal: input.signal };
  const prepare = async (replacePreparedAssetId?: string) => {
    const { data } = await api.post<PrepareEvidenceUploadResponse>(
      `${path}/prepare`,
      replacePreparedAssetId ? { ...request, replacePreparedAssetId } : request,
      config,
    );
    return data;
  };
  // The shared client sets CSRF, rotates expired sessions and reports
  // transport errors. A File keeps the payload replayable across a refresh.
  const send = (assetId: string) =>
    api.put(`${path}/${assetId}/content`, input.file, {
      headers: { 'Content-Type': input.file.type },
      ...config,
      timeout: 120_000,
      onUploadProgress: ({ loaded, total }) => {
        if (total) input.onProgress?.(Math.round((loaded / total) * 100));
      },
    });

  let prepared = await prepare();
  try {
    await send(prepared.assetId);
  } catch (error) {
    // A previous attempt can have claimed different immutable bytes before
    // storage failed. Retry once with a fresh key, only for that exact slot.
    if (!isAxiosError(error) || error.response?.status !== 409) throw error;
    const reason = error.response.data?.error?.details?.reason;
    if (reason === 'CONTENT_ALREADY_STORED' && prepared.created === false) {
      prepared = await prepare(prepared.assetId);
    } else if (reason === 'UPLOAD_EXPIRED') {
      prepared = await prepare();
    } else {
      throw error;
    }
    await send(prepared.assetId);
  }
  const { data } = await api.post<FinalizeEvidenceUploadResponse>(
    `${path}/${prepared.assetId}/finalize`,
    {},
    config,
  );
  return data;
}
