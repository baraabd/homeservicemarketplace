import type {
  CreateProviderPortfolioItemRequest,
  ProviderPortfolioItem,
  ProviderPortfolioListResponse,
  ProviderPublicProfilePreviewResponse,
  UpdateProviderPortfolioItemRequest,
} from '@homeservicemarketplace/contracts';

import { api } from '../api';
import { putSignedImage } from '../signed-upload';
import { watchClientAction } from '../technical/technical-handled';

// Sprint 9B.10 — typed wrappers around /v1/me/provider/portfolio.
//
// Same shape as the sibling provider-*-api modules: `api` carries credentials,
// the request interceptor attaches the CSRF header on mutations, and the
// 401-refresh interceptor handles token rotation. Nothing here re-implements
// any of that.
//
// UPLOAD REUSES THE EXISTING PUBLIC MEDIA PIPELINE. There is no second upload
// system: `POST /v1/media/presigned-url` mints the key and the PUT target,
// exactly as the seeker job wizard already does, and the only addition is
// `purpose: 'portfolio'` so the server files it under the portfolio namespace
// rather than the request one.

export async function listPortfolio(): Promise<ProviderPortfolioListResponse> {
  const { data } = await api.get<ProviderPortfolioListResponse>('/v1/me/provider/portfolio');
  return data;
}

export async function createPortfolioItem(
  input: CreateProviderPortfolioItemRequest,
): Promise<ProviderPortfolioItem> {
  const { data } = await api.post<ProviderPortfolioItem>('/v1/me/provider/portfolio', input, {
    headers: { 'X-Onboarding-Step': 'PORTFOLIO' },
  });
  return data;
}

export async function updatePortfolioItem(
  itemId: string,
  input: UpdateProviderPortfolioItemRequest,
): Promise<ProviderPortfolioItem> {
  const { data } = await api.patch<ProviderPortfolioItem>(
    `/v1/me/provider/portfolio/${itemId}`,
    input,
  );
  return data;
}

export async function reorderPortfolio(itemIds: string[]): Promise<ProviderPortfolioListResponse> {
  const { data } = await api.post<ProviderPortfolioListResponse>(
    '/v1/me/provider/portfolio/reorder',
    { itemIds },
  );
  return data;
}

export async function deletePortfolioItem(itemId: string): Promise<void> {
  await api.delete(`/v1/me/provider/portfolio/${itemId}`);
}

export interface PreparedPortfolioUpload {
  uploadUrl: string;
  /** The server-minted key. This — not the URL — is what the create call
   *  carries, because a URL is an arbitrary string the server would have to
   *  trust, and a key is one it minted itself. */
  storageKey: string;
  expiresAt: string;
}

export type PortfolioUploadErrorCode =
  | 'DEPENDENCY_UNAVAILABLE'
  | 'FILE_TOO_LARGE'
  | 'DISALLOWED_FORMAT'
  | 'INVALID_IMAGE'
  | 'UPLOAD_EXPIRED'
  | 'UPLOAD_REJECTED'
  | 'UPLOAD_CONFLICT'
  | 'UPLOAD_TIMEOUT'
  | 'UPLOAD_CANCELLED'
  | 'UPLOAD_FAILED';

/** Only a status and a known code cross into UI state; no signed URL or server prose. */
export class PortfolioUploadError extends Error {
  constructor(
    readonly code: PortfolioUploadErrorCode,
    readonly status?: number,
  ) {
    super('Portfolio upload failed.');
    this.name = 'PortfolioUploadError';
  }
}

function uploadFailureCode(status: number, responseText: string): PortfolioUploadErrorCode {
  // Storage failures are actionable differently from an interrupted connection,
  // including when a proxy returned HTML instead of the API error envelope.
  if (status >= 500) return 'DEPENDENCY_UNAVAILABLE';
  if (status === 413) return 'FILE_TOO_LARGE';
  if (status === 401) return 'UPLOAD_EXPIRED';
  if (status === 409 || status === 412) return 'UPLOAD_CONFLICT';
  if (responseText.length <= 8192) {
    try {
      const body = JSON.parse(responseText) as { error?: { code?: unknown } } | null;
      const code = body?.error?.code;
      if (
        code === 'DEPENDENCY_UNAVAILABLE' ||
        code === 'FILE_TOO_LARGE' ||
        code === 'DISALLOWED_FORMAT' ||
        code === 'INVALID_IMAGE'
      ) {
        return code;
      }
    } catch {
      // S3 and proxies may answer XML/HTML. Their response is never UI copy.
    }
  }
  return status >= 400 ? 'UPLOAD_REJECTED' : 'UPLOAD_FAILED';
}

/**
 * Step 1 of the upload: ask the existing media endpoint for a signed PUT.
 *
 * The storage key is recovered from the returned `fileUrl` rather than being
 * chosen here. The client must never invent a key: server-synthesised keys are
 * the whole reason the upload path is not a path-traversal vector.
 */
export async function preparePortfolioUpload(file: File): Promise<PreparedPortfolioUpload> {
  const route = '/v1/media/presigned-url';
  const report = watchClientAction('portfolio_upload', route);
  const { data } = await api.post<{
    items: Array<{ uploadUrl: string; fileUrl: string; expiresAt: string }>;
  }>(
    route,
    {
      purpose: 'portfolio',
      items: [{ contentType: file.type, sizeBytes: file.size }],
    },
    { headers: { 'X-Onboarding-Step': 'PORTFOLIO' } },
  );

  const item = data?.items?.[0];
  if (!item || typeof item.fileUrl !== 'string' || typeof item.uploadUrl !== 'string') {
    const error = new Error('Invalid portfolio upload reservation.');
    report(error);
    throw error;
  }
  return {
    uploadUrl: item.uploadUrl,
    storageKey: storageKeyFromFileUrl(item.fileUrl),
    expiresAt: item.expiresAt,
  };
}

/**
 * Step 2: PUT the bytes.
 *
 * Uses XMLHttpRequest rather than fetch for one reason — `upload.onprogress`.
 * fetch has no upload progress event, and a provider on a phone uploading a
 * multi-megabyte photo over a slow connection needs to see that something is
 * happening or they will tap again and again.
 */
export function uploadPortfolioFile(
  uploadUrl: string,
  file: File,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return putSignedImage(
    'portfolio_upload',
    uploadUrl,
    file,
    (outcome) => {
      if (outcome.kind === 'http')
        return new PortfolioUploadError(
          uploadFailureCode(outcome.status, outcome.responseText),
          outcome.status,
        );
      if (outcome.kind === 'cancel') return new PortfolioUploadError('UPLOAD_CANCELLED');
      return new PortfolioUploadError(
        outcome.kind === 'timeout' ? 'UPLOAD_TIMEOUT' : 'UPLOAD_FAILED',
      );
    },
    (fraction) => onProgress?.(Math.round(fraction * 100)),
    signal,
  );
}

/** `fileUrl` is `<origin>/v1/media/files/<key>` for the local backend and an
 *  S3 URL in production. Both end with the key, so it is recovered by
 *  splitting on the marker rather than by parsing an origin that differs
 *  between environments. */
function storageKeyFromFileUrl(fileUrl: string): string {
  const marker = '/v1/media/files/';
  const idx = fileUrl.indexOf(marker);
  if (idx >= 0) return fileUrl.slice(idx + marker.length);
  // S3: everything after the bucket host and before the query string.
  try {
    return new URL(fileUrl).pathname.replace(/^\/+/, '');
  } catch {
    return fileUrl;
  }
}

// ─── Sprint 9B.22 ────────────────────────────────────────────────────────────

/**
 * What a customer would see, built by the server from the PUBLIC projection.
 *
 * A separate call rather than a field on the onboarding draft, and that is the
 * point: the draft is the private working copy, and a preview rendered from it
 * would be a preview of the wrong object. This asks the server the question a
 * customer's request would ask.
 */
export async function fetchPublicProfilePreview(
  lang: 'en' | 'ar',
): Promise<ProviderPublicProfilePreviewResponse> {
  const { data } = await api.get<ProviderPublicProfilePreviewResponse>(
    '/v1/me/provider/public-profile/preview',
    { params: { lang } },
  );
  return data;
}
