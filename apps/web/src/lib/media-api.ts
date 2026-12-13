// Request-media transport.
//
// R06 — the server owns attachment authority. This helper reserves, uploads
// and asks the server to verify; what it hands back are server-issued asset
// ids, never URLs. Whether an asset may be attached is decided by the API from
// its own records when the request is created.
import { TECHNICAL_APPLICATION_HEADER } from '@homeservicemarketplace/contracts';
import { api, API_BASE_URL } from './api';
import { currentTechnicalApplication, emitTechnicalFailure } from './technical/technical-events';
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
      route: '/v1/media/request-attachments/upload',
      operation: 'request_media_upload',
      statusCode: response.status,
    });
  if (!response.ok)
    throw mediaUploadHttpError('upload', response.status, response.headers.get('x-request-id'));
}

export type RequestMediaProgress = {
  stage: 'reserve' | 'upload' | 'finalize';
  completed: number;
  total: number;
};

export function isValidRequestFile(file: File): boolean {
  return isAllowedUploadType(file.type) && file.size > 0 && file.size <= MAX_REQUEST_UPLOAD_BYTES;
}

/**
 * One selection in one wizard, scoped to the current account. Retain only
 * acknowledged IDs (never signed URLs) between attempts. Retrying a failed
 * transfer skips its successful peers. A lost finalize response repeats the
 * idempotent verification. A lost publication response reuses the same IDs.
 */
export class RequestMediaBatch {
  private readonly scope = authRequestScope();
  private readonly files: File[];
  private readonly ids: string[];
  private confirmed = false;

  constructor(files: File[]) {
    this.files = [...files];
    this.ids = files.map(() => '');
  }

  async upload(
    signal?: AbortSignal,
    onProgress?: (progress: RequestMediaProgress) => void,
  ): Promise<string[]> {
    const batch = new AbortController();
    const abort = () => batch.abort();
    const assertActive = () => {
      if (
        signal?.aborted ||
        batch.signal.aborted ||
        this.scope !== authRequestScope() ||
        isLocallySignedOut()
      )
        throw new DOMException('Media upload cancelled.', 'AbortError');
    };
    assertActive();
    const total = this.files.length;
    if (total === 0) return [];
    if (this.confirmed) return [...this.ids];
    if (total > MAX_REQUEST_MEDIA_ITEMS || this.files.some((file) => !isValidRequestFile(file))) {
      throw new Error('Selected media exceeds the supported type, size or file-count limits.');
    }
    const missing = this.files
      .map((file, index) => ({ file, index }))
      .filter(({ index }) => !this.ids[index]);
    let completed = total - missing.length;
    signal?.addEventListener('abort', abort, { once: true });
    try {
      if (missing.length) {
        onProgress?.({ stage: 'reserve', completed, total });
        const presigned = await requestPresignedUploads(
          missing.map(({ file }) => ({
            contentType: file.type as AllowedUploadType,
            sizeBytes: file.size,
            ...(file.name.length <= 200 ? { filename: file.name } : {}),
          })),
          batch.signal,
        );
        assertActive();
        if (presigned.some(({ assetId }) => this.ids.includes(assetId))) {
          throw new Error('Media reservation repeats a previously uploaded asset.');
        }
        onProgress?.({ stage: 'upload', completed, total });
        await Promise.all(
          presigned.map(async (item, position) => {
            const { file, index } = missing[position];
            await uploadFileToPresignedUrl(file, item.uploadUrl, batch.signal);
            assertActive();
            this.ids[index] = item.assetId;
            completed += 1;
            onProgress?.({ stage: 'upload', completed, total });
          }),
        );
      }
      assertActive();
      onProgress?.({ stage: 'finalize', completed, total });
      const verified = await finalizeRequestAttachments([...this.ids], batch.signal);
      assertActive();
      this.confirmed = true;
      return verified;
    } catch (error) {
      batch.abort();
      // The API intentionally doesn't disclose which asset failed. Retry
      // unavailable/invalid batches with fresh reservations, but keep the
      // IDs for a temporary outage or rate limit.
      if (
        error instanceof MediaUploadError &&
        error.stage === 'finalize' &&
        (error.status === 400 || error.status === 409 || error.status === 404)
      )
        this.ids.fill('');
      throw error;
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }
}

/** Standalone one-shot upload without a retained selection. */
export function uploadAll(files: File[], signal?: AbortSignal): Promise<string[]> {
  return new RequestMediaBatch(files).upload(signal);
}
