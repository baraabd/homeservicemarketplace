import { isAxiosError } from 'axios';

export type MediaUploadStage = 'reserve' | 'upload' | 'finalize';
const STORAGE_REASONS = [
  'MEDIA_STORAGE_MISCONFIGURED',
  'MEDIA_STORAGE_ACCESS_DENIED',
  'MEDIA_STORAGE_UNAVAILABLE',
  'ATTACHMENT_UNAVAILABLE',
  'ATTACHMENT_EXPIRED',
  'FILE_MISSING',
  'SIZE_MISMATCH',
  'CONTENT_MISMATCH',
] as const;
export type MediaUploadReason =
  | (typeof STORAGE_REASONS)[number]
  | 'MEDIA_NETWORK_ERROR'
  | 'MEDIA_SESSION_EXPIRED'
  | 'MEDIA_UPLOAD_REJECTED'
  | 'MEDIA_RATE_LIMITED'
  | 'MEDIA_UPLOAD_FAILED';

/** Safe metadata only. Never retain an Axios config, signed URL or raw error
 * as the cause: these errors may later be passed to technical monitoring. */
export class MediaUploadError extends Error {
  readonly retryable: boolean;
  constructor(
    readonly stage: MediaUploadStage,
    readonly reason: MediaUploadReason,
    readonly status?: number,
    readonly requestId?: string,
  ) {
    super(
      reason === 'MEDIA_NETWORK_ERROR'
        ? 'Media upload could not reach storage.'
        : status
          ? `Media upload failed: HTTP ${status}`
          : 'Media upload could not be completed.',
    );
    this.name = 'MediaUploadError';
    this.retryable = ![
      'MEDIA_STORAGE_MISCONFIGURED',
      'MEDIA_STORAGE_ACCESS_DENIED',
      'MEDIA_SESSION_EXPIRED',
      'SIZE_MISMATCH',
      'CONTENT_MISMATCH',
    ].includes(reason);
  }
}

function safeRequestId(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value) ? value : undefined;
}

function reasonForStatus(status: number | undefined, stage: MediaUploadStage): MediaUploadReason {
  if (status === undefined) return 'MEDIA_NETWORK_ERROR';
  if (status === 401 && stage !== 'upload') return 'MEDIA_SESSION_EXPIRED';
  if (status === 429) return 'MEDIA_RATE_LIMITED';
  if (status >= 500) return 'MEDIA_STORAGE_UNAVAILABLE';
  if (status >= 400 && status < 500) return 'MEDIA_UPLOAD_REJECTED';
  return 'MEDIA_UPLOAD_FAILED';
}

export function mediaUploadHttpError(
  stage: MediaUploadStage,
  status: number,
  requestId?: string | null,
): MediaUploadError {
  return new MediaUploadError(
    stage,
    reasonForStatus(status, stage),
    status,
    safeRequestId(requestId),
  );
}

export function mediaUploadTransportError(error: unknown, stage: MediaUploadStage): unknown {
  if (error instanceof MediaUploadError) return error;
  if (error instanceof DOMException && error.name === 'AbortError') return error;
  if (!isAxiosError(error)) return new MediaUploadError(stage, 'MEDIA_UPLOAD_FAILED');
  if (error.code === 'ERR_CANCELED') return error;
  const status = error.response?.status;
  const body: unknown = error.response?.data;
  const envelope = body && typeof body === 'object' && 'error' in body ? body.error : undefined;
  const details =
    envelope && typeof envelope === 'object' && 'details' in envelope
      ? envelope.details
      : undefined;
  const candidate =
    details && typeof details === 'object' && 'reason' in details ? details.reason : undefined;
  const reason =
    STORAGE_REASONS.find((value) => value === candidate) ?? reasonForStatus(status, stage);
  const requestId = safeRequestId(
    envelope && typeof envelope === 'object' && 'requestId' in envelope
      ? envelope.requestId
      : undefined,
  );
  return new MediaUploadError(stage, reason, status, requestId);
}

export function mediaUploadErrorMessage(error: unknown, locale: 'ar' | 'en'): string {
  const ar = locale === 'ar';
  const reason = error instanceof MediaUploadError ? error.reason : 'MEDIA_UPLOAD_FAILED';
  switch (reason) {
    case 'MEDIA_STORAGE_MISCONFIGURED':
    case 'MEDIA_STORAGE_ACCESS_DENIED':
      return ar
        ? 'تعذّر تجهيز خدمة الصور بسبب مشكلة تقنية. بقيت الصور محددة في هذه الصفحة؛ حاول لاحقًا.'
        : 'A technical issue is preventing photo uploads. Your photos remain selected on this page; please try later.';
    case 'MEDIA_STORAGE_UNAVAILABLE':
      return ar
        ? 'خدمة رفع الصور غير متاحة مؤقتًا. بقيت الصور محددة في هذه الصفحة؛ أعد المحاولة بعد قليل.'
        : 'Photo storage is temporarily unavailable. Your photos remain selected on this page; please try again shortly.';
    case 'MEDIA_NETWORK_ERROR':
      return ar
        ? 'تعذّر الاتصال بخدمة الصور. تحقق من اتصالك ثم أعد المحاولة.'
        : 'Could not reach photo storage. Check your connection and try again.';
    case 'MEDIA_SESSION_EXPIRED':
      return ar
        ? 'انتهت جلسة الدخول. سجّل الدخول مجددًا ثم أعد محاولة رفع الصور.'
        : 'Your session expired. Sign in again, then retry uploading your photos.';
    case 'MEDIA_RATE_LIMITED':
      return ar
        ? 'طلبات رفع كثيرة في وقت قصير. انتظر قليلًا ثم أعد المحاولة.'
        : 'Too many upload attempts. Wait briefly, then try again.';
    case 'SIZE_MISMATCH':
    case 'CONTENT_MISMATCH':
      return ar
        ? 'تعذّر التحقق من ملف الصورة. أزل الملف وأضف صورة صالحة ثم أعد المحاولة.'
        : 'The photo file could not be verified. Remove it and select a valid photo, then try again.';
    case 'ATTACHMENT_EXPIRED':
    case 'ATTACHMENT_UNAVAILABLE':
    case 'FILE_MISSING':
    case 'MEDIA_UPLOAD_REJECTED':
      return ar
        ? 'تعذّر إكمال رفع الصور. أعد المحاولة للحصول على رابط رفع جديد؛ لم يتم نشر الطلب بعد.'
        : 'The upload could not be completed. Retry to get a new upload link; your request has not been published.';
    default:
      return ar
        ? 'تعذّر رفع الصور. يرجى المحاولة مرة أخرى.'
        : "Couldn't upload your photos. Please try again.";
  }
}
