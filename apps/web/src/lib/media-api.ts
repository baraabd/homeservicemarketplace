// Request-media transport.
//
// R06 — the server owns attachment authority. This helper reserves, uploads
// and asks the server to verify; what it hands back are server-issued asset
// ids, never URLs. Whether an asset may be attached is decided by the API from
// its own records when the request is created.
import { api } from './api';
import { signedUpload } from './signed-upload';
import { watchClientAction } from './technical/technical-handled';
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

const REQUEST_MEDIA_STAGES = {
  reserve: { route: '/v1/media/presigned-url', operation: 'request_media_upload' },
  finalize: { route: '/v1/media/request-attachments/finalize', operation: 'request_media_confirm' },
} as const;

/** The API observer handles transport failures. A 2xx reply may still break
 * the upload contract, in which case the parser is the only observer. */
async function requestMedia<T>(
  stage: keyof typeof REQUEST_MEDIA_STAGES,
  body: { items: PresignItemRequest[] } | { assetIds: string[] },
  signal: AbortSignal | undefined,
  parse: (value: unknown) => T,
): Promise<T> {
  const { route, operation } = REQUEST_MEDIA_STAGES[stage];
  const report = watchClientAction(operation, route);
  const { data } = await api.post<unknown>(route, body, { signal }).catch((error: unknown) => {
    throw mediaUploadTransportError(error, stage);
  });
  try {
    return parse(data);
  } catch (error) {
    if (!signal?.aborted) report(error);
    throw error;
  }
}

export function requestPresignedUploads(
  items: PresignItemRequest[],
  signal?: AbortSignal,
): Promise<PresignedItem[]> {
  return requestMedia('reserve', { items }, signal, (value) =>
    validateUploadReservations(value, items.length),
  );
}

export function finalizeRequestAttachments(
  assetIds: string[],
  signal?: AbortSignal,
): Promise<string[]> {
  return requestMedia('finalize', { assetIds }, signal, (value) =>
    validateFinalizedAttachments(value, assetIds),
  );
}

export async function uploadFileToPresignedUrl(
  file: File,
  uploadUrl: string,
  signal?: AbortSignal,
): Promise<void> {
  const upload = signedUpload('request_media_upload', uploadUrl, file.type, signal);
  if (!upload.current()) throw new DOMException('Media upload cancelled.', 'AbortError');
  let response: Response;
  try {
    response = await fetch(uploadUrl, {
      method: 'PUT',
      headers: upload.headers,
      body: file,
      signal,
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    if (!upload.current()) throw new DOMException('Media upload cancelled.', 'AbortError');
    upload.failed();
    throw new MediaUploadError('upload', 'MEDIA_NETWORK_ERROR');
  }
  if (!upload.current()) throw new DOMException('Media upload cancelled.', 'AbortError');
  if (!response.ok) {
    upload.failed(response.status);
    throw mediaUploadHttpError('upload', response.status, response.headers.get('x-request-id'));
  }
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
