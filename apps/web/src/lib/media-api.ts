// Request-media transport.
//
// R06 — the server owns attachment authority. This helper reserves, uploads
// and asks the server to verify; what it hands back are server-issued asset
// ids, never URLs. Whether an asset may be attached is decided by the API from
// its own records when the request is created.
import { api, API_BASE_URL } from './api';
import {
  currentTechnicalApplication,
  emitTechnicalFailure,
  technicalDuration,
  technicalRoute,
  TECHNICAL_APPLICATION_HEADER,
  TECHNICAL_PAGE_HEADER,
} from './technical/technical-events';
import { authRequestScope, isLocallySignedOut } from './auth-session-boundary';
import { MAX_REQUEST_MEDIA_ITEMS } from './request-media/constants';
import {
  MAX_REQUEST_UPLOAD_BYTES,
  validateFinalizedAttachments,
  validateUploadReservations,
} from './request-media/upload-policy';
import {
  MediaUploadError,
  mediaUploadHttpError,
  mediaUploadTransportError,
} from './request-media/upload-error';

export const ALLOWED_UPLOAD_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'video/mp4',
  'video/quicktime',
  'video/webm',
] as const;
export type AllowedUploadType = (typeof ALLOWED_UPLOAD_TYPES)[number];
export function isAllowedUploadType(value: string): value is AllowedUploadType {
  return (ALLOWED_UPLOAD_TYPES as readonly string[]).includes(value);
}
export function isSupportedRequestMedia(file: File): boolean {
  return isAllowedUploadType(file.type) && file.size > 0 && file.size <= MAX_REQUEST_UPLOAD_BYTES;
}
interface PresignItemRequest {
  contentType: AllowedUploadType;
  sizeBytes: number;
  filename?: string;
}
export interface PresignedItem {
  assetId: string;
  uploadUrl: string;
  fileUrl: string;
  expiresAt: string;
}

/** Auth and CSRF apply to reservation; binary PUTs carry only the signature. */
export async function requestPresignedUploads(
  items: PresignItemRequest[],
  signal?: AbortSignal,
): Promise<PresignedItem[]> {
  const { data } = await api
    .post<unknown>('/v1/media/presigned-url', { items }, { signal })
    .catch((error: unknown) => {
      throw mediaUploadTransportError(error, 'reserve');
    });
  return validateUploadReservations(data, items.length);
}

/** Ask the server to verify the stored objects. Auth and CSRF apply. */
export async function finalizeRequestAttachments(
  assetIds: string[],
  signal?: AbortSignal,
): Promise<string[]> {
  const { data } = await api
    .post<unknown>('/v1/media/request-attachments/finalize', { assetIds }, { signal })
    .catch((error: unknown) => {
      throw mediaUploadTransportError(error, 'finalize');
    });
  return validateFinalizedAttachments(data, assetIds);
}

export async function uploadFileToPresignedUrl(
  file: File,
  uploadUrl: string,
  signal?: AbortSignal,
): Promise<void> {
  const application = currentTechnicalApplication();
  const page = technicalRoute(window.location.pathname);
  const scope = authRequestScope();
  const current = () => scope === authRequestScope() && !isLocallySignedOut();
  if (!current()) throw new DOMException('Media upload cancelled.', 'AbortError');
  let localApiUpload = false;
  try {
    const target = new URL(uploadUrl);
    localApiUpload =
      target.origin === new URL(API_BASE_URL).origin &&
      target.pathname.startsWith('/v1/media/uploads/');
  } catch {
    // URL authority is validated by the reservation policy. Diagnostics never copy it.
  }
  let response: Response;
  const startedAt = performance.now();
  const diagnostics = () => ({
    method: 'PUT' as const,
    page: page ?? undefined,
    durationMs: technicalDuration(startedAt),
  });
  try {
    response = await fetch(uploadUrl, {
      method: 'PUT',
      // R06 write-once request uploads are presigned with If-None-Match: *.
      // The browser must send every signed header or S3 rejects the PUT with
      // SignatureDoesNotMatch. Local storage accepts the same defensive header.
      headers: {
        'Content-Type': file.type,
        'If-None-Match': '*',
        ...(localApiUpload ? { [TECHNICAL_APPLICATION_HEADER]: application } : {}),
        ...(localApiUpload && page ? { [TECHNICAL_PAGE_HEADER]: page } : {}),
      },
      body: file,
      signal,
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    if (signal?.aborted || !current())
      throw new DOMException('Media upload cancelled.', 'AbortError');
    emitTechnicalFailure({
      source: 'FRONTEND',
      application,
      code: 'UPLOAD_NETWORK_ERROR',
      diagnostics: diagnostics(),
      route: '/v1/media/request-attachments/upload',
      operation: 'request_media_upload',
    });
    throw new MediaUploadError('upload', 'MEDIA_NETWORK_ERROR');
  }
  if (!current()) throw new DOMException('Media upload cancelled.', 'AbortError');
  // The API records its own 5xx. Object-storage responses do not pass through
  // that filter, so report their safe fixed context without the signed URL.
  if (!localApiUpload && response.status >= 500)
    emitTechnicalFailure({
      source: 'FRONTEND',
      application,
      code: 'UPLOAD_FAILED',
      diagnostics: diagnostics(),
      route: '/v1/media/request-attachments/upload',
      operation: 'request_media_upload',
      statusCode: response.status,
    });
  if (!response.ok)
    throw mediaUploadHttpError('upload', response.status, response.headers.get('x-request-id'));
}

/**
 * Reserve, upload and verify a batch; resolve to the confirmed asset ids in
 * file order. No partial id list can reach request publication: a failed PUT
 * aborts its peers, and an unconfirmed batch rejects.
 */
export async function uploadAll(files: File[], signal?: AbortSignal): Promise<string[]> {
  if (signal?.aborted) throw new DOMException('Media upload cancelled.', 'AbortError');
  if (files.length === 0) return [];
  const scope = authRequestScope();
  const current = () => scope === authRequestScope() && !isLocallySignedOut();
  if (!current()) throw new DOMException('Media upload cancelled.', 'AbortError');
  if (
    files.length > MAX_REQUEST_MEDIA_ITEMS ||
    files.some((file) => !isSupportedRequestMedia(file))
  ) {
    throw new Error('Selected media exceeds the supported type, size or file-count limits.');
  }
  const batch = new AbortController();
  const abort = () => batch.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const presigned = await requestPresignedUploads(
      files.map((file) => ({
        contentType: file.type as AllowedUploadType,
        sizeBytes: file.size,
        filename: file.name,
      })),
      batch.signal,
    );
    if (batch.signal.aborted || !current())
      throw new DOMException('Media upload cancelled.', 'AbortError');
    await Promise.all(
      presigned.map((item, index) =>
        uploadFileToPresignedUrl(files[index], item.uploadUrl, batch.signal),
      ),
    );
    if (batch.signal.aborted || !current())
      throw new DOMException('Media upload cancelled.', 'AbortError');
    return await finalizeRequestAttachments(
      presigned.map((item) => item.assetId),
      batch.signal,
    );
  } catch (error) {
    batch.abort();
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}
