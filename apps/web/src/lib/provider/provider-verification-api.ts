import type {
  CreateVerificationCaseResponse,
  CurrentVerificationCaseResponse,
  FinalizeEvidenceUploadResponse,
  PrepareEvidenceUploadResponse,
  ProviderCapabilitiesResponse,
  VerificationDocumentKindCode,
} from '@homeservicemarketplace/contracts';

import { isAxiosError } from 'axios';

import { api, getCsrfToken } from '../api';
import { authRequestScope } from '../auth-session-boundary';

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

export type EvidenceUploadIssue =
  | 'uploadUnavailable'
  | 'uploadStorageSetup'
  | 'uploadNetwork'
  | 'uploadExpired'
  | 'uploadConflict'
  | 'uploadDifferentFile'
  | 'uploadAlreadyComplete'
  | 'uploadInvalidFile'
  | 'uploadTooLarge'
  | 'uploadAccess'
  | 'uploadRateLimited'
  | 'uploadFailed';

export class EvidenceUploadError extends Error {
  constructor(
    readonly issue: EvidenceUploadIssue,
    readonly status?: number,
  ) {
    super(status ? `upload failed: ${status}` : 'upload failed');
    this.name = 'EvidenceUploadError';
  }

  get retryable() {
    return (
      this.issue === 'uploadUnavailable' ||
      this.issue === 'uploadStorageSetup' ||
      this.issue === 'uploadNetwork' ||
      this.issue === 'uploadRateLimited'
    );
  }
}

// Never retain the server's prose, response body, filename or transport config
// on an error. A proxy may return HTML instead of the API's error envelope.
function uploadFailure(status: number, body: unknown): EvidenceUploadError {
  const reason = (body as { error?: { details?: { reason?: unknown } } } | null)?.error?.details
    ?.reason;
  if (status === 0 || status === 408) return new EvidenceUploadError('uploadNetwork', status);
  if (
    status === 503 &&
    (reason === 'MEDIA_STORAGE_ACCESS_DENIED' || reason === 'MEDIA_STORAGE_MISCONFIGURED')
  ) {
    return new EvidenceUploadError('uploadStorageSetup', status);
  }
  if (status >= 500) return new EvidenceUploadError('uploadUnavailable', status);
  if (status === 401 || status === 403) return new EvidenceUploadError('uploadAccess', status);
  if (status === 429) return new EvidenceUploadError('uploadRateLimited', status);
  if (status === 413) return new EvidenceUploadError('uploadTooLarge', status);
  if (status === 409) {
    if (reason === 'CONTENT_ALREADY_STORED')
      return new EvidenceUploadError('uploadDifferentFile', status);
    if (reason === 'UPLOAD_EXPIRED') return new EvidenceUploadError('uploadExpired', status);
    if (reason === 'ALREADY_FINALIZED')
      return new EvidenceUploadError('uploadAlreadyComplete', status);
    return new EvidenceUploadError('uploadConflict', status);
  }
  if (status === 400 || status === 422) {
    switch (reason) {
      case 'STREAM_FAILED':
        return new EvidenceUploadError('uploadNetwork', status);
      case 'TOO_LARGE':
        return new EvidenceUploadError('uploadTooLarge', status);
      case 'INVALID_SIZE':
      case 'EMPTY_FILE':
      case 'DISALLOWED_FORMAT':
      case 'UNRECOGNISED_FORMAT':
      case 'DECLARED_TYPE_MISMATCH':
        return new EvidenceUploadError('uploadInvalidFile', status);
    }
  }
  return new EvidenceUploadError('uploadFailed', status);
}

export interface EvidenceCheckpoint {
  assetId: string;
  step: 'content' | 'finalize';
}

export interface EvidenceUploadInput {
  file: File;
  kind: VerificationDocumentKindCode;
  serviceCategoryId?: string | null;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
  resume?: EvidenceCheckpoint;
  onCheckpoint?: (checkpoint: EvidenceCheckpoint) => void;
}

/**
 * Resume only a user-initiated retry of the same file. A lost finalize
 * response must replay that idempotent POST, not replace the document.
 */
export async function uploadEvidence(
  input: EvidenceUploadInput,
): Promise<FinalizeEvidenceUploadResponse> {
  const scope = authRequestScope();
  const options = { timeout: 45_000, signal: input.signal };
  const path = '/v1/me/provider/verification/evidence';
  const checkSession = () => {
    if (input.signal?.aborted || scope !== authRequestScope()) {
      throw new EvidenceUploadError('uploadAccess');
    }
  };
  try {
    checkSession();
    let checkpoint = input.resume;
    if (!checkpoint) {
      const { data: prepared } = await api.post<PrepareEvidenceUploadResponse>(
        `${path}/prepare`,
        {
          kind: input.kind,
          serviceCategoryId: input.serviceCategoryId ?? null,
          declaredMimeType: input.file.type,
          sizeBytes: input.file.size,
          filename: input.file.name,
        },
        options,
      );
      checkpoint = { step: 'content', assetId: prepared.assetId };
    }

    checkSession();
    const target = `${path}/${encodeURIComponent(checkpoint.assetId)}`;
    if (checkpoint.step === 'content') {
      input.onCheckpoint?.(checkpoint);
      await putBytes(`${target}/content`, input);
      checkSession();
    }
    input.onCheckpoint?.({ step: 'finalize', assetId: checkpoint.assetId });
    const { data } = await api.post<FinalizeEvidenceUploadResponse>(
      `${target}/finalize`,
      {},
      options,
    );
    return data;
  } catch (error) {
    if (error instanceof EvidenceUploadError) throw error;
    if (isAxiosError(error)) {
      if (error.code === 'ERR_CANCELED') throw new EvidenceUploadError('uploadAccess');
      throw uploadFailure(error.response?.status ?? 0, error.response?.data);
    }
    throw new EvidenceUploadError('uploadFailed');
  }
}

function putBytes(path: string, { file, onProgress, signal }: EvidenceUploadInput): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const base = (api.defaults.baseURL ?? '').replace(/\/$/, '');
    xhr.open('PUT', `${base}${path}`, true);
    xhr.withCredentials = true;
    xhr.timeout = 120_000;
    xhr.responseType = 'json';
    xhr.setRequestHeader('Content-Type', file.type);
    const csrf = getCsrfToken();
    if (csrf) xhr.setRequestHeader('X-CSRF-Token', csrf);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(Math.round((e.loaded / e.total) * 100));
    };
    const cancel = () => xhr.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    xhr.onloadend = () => signal?.removeEventListener('abort', cancel);
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(uploadFailure(xhr.status, xhr.response));
    xhr.onerror = xhr.ontimeout = () => reject(new EvidenceUploadError('uploadNetwork'));
    xhr.onabort = () => reject(new EvidenceUploadError('uploadAccess'));
    xhr.send(file);
  });
}
