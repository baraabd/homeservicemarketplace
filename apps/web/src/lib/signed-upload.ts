import { API_BASE_URL } from './api';
import { observeDirectTransport } from './direct-transport';
import { TECHNICAL_APPLICATION_HEADER, TECHNICAL_PAGE_HEADER } from './technical/technical-events';

type ImageOperation = 'avatar_upload' | 'portfolio_upload';

function isApiUpload(uploadUrl: string) {
  try {
    const target = new URL(uploadUrl);
    return (
      target.origin === new URL(API_BASE_URL).origin &&
      target.pathname.startsWith('/v1/media/uploads/')
    );
  } catch {
    return false;
  }
}

/** Preserve the write-once signature. Never attach application metadata to
 * third-party storage. The API already reports failures for local PUTs. */
export function signedUpload(
  operation: ImageOperation | 'request_media_upload',
  uploadUrl: string,
  contentType: string,
  signal?: AbortSignal,
) {
  const { application, page, current, report } = observeDirectTransport(operation, signal);
  const local = isApiUpload(uploadUrl);
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'If-None-Match': '*',
  };
  if (local) {
    headers[TECHNICAL_APPLICATION_HEADER] = application;
    if (page) headers[TECHNICAL_PAGE_HEADER] = page;
  }
  return {
    headers,
    current,
    failed(status?: number, timeout = false) {
      // Portfolio recovery issues its own correlated report to obtain a receipt.
      if (operation === 'portfolio_upload') return;
      if (!status) report(timeout ? 'REQUEST_TIMEOUT' : 'UPLOAD_NETWORK_ERROR');
      else if (!local) report('UPLOAD_FAILED', status);
    },
  };
}

type ImageUploadFailure =
  | { kind: 'network' | 'timeout' | 'cancel' }
  | { kind: 'http'; status: number; responseText: string };

/** Both provider image flows need XHR upload progress. Resolve a single
 * outcome even if abort races a load or the browser rejects a signed URL. */
export function putSignedImage(
  operation: ImageOperation,
  uploadUrl: string,
  blob: Blob,
  failure: (outcome: ImageUploadFailure) => Error,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const upload = signedUpload(operation, uploadUrl, blob.type, signal);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;
    const finish = (outcome?: ImageUploadFailure) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', cancel);
      xhr.onload = xhr.onerror = xhr.onabort = xhr.ontimeout = null;
      xhr.upload.onprogress = null;
      if (!upload.current()) outcome = { kind: 'cancel' };
      if (!outcome) return resolve();
      if (outcome.kind !== 'cancel')
        upload.failed(
          outcome.kind === 'http' ? outcome.status : undefined,
          outcome.kind === 'timeout',
        );
      reject(failure(outcome));
    };
    const cancel = () => {
      xhr.abort();
      finish({ kind: 'cancel' });
    };
    if (!upload.current()) return finish({ kind: 'cancel' });

    try {
      xhr.open('PUT', uploadUrl, true);
      xhr.timeout = 120_000;
      for (const [key, value] of Object.entries(upload.headers)) xhr.setRequestHeader(key, value);
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) finish();
        else if (!xhr.status) finish({ kind: 'network' });
        else finish({ kind: 'http', status: xhr.status, responseText: xhr.responseText ?? '' });
      };
      xhr.onerror = () => finish({ kind: 'network' });
      xhr.onabort = () => finish({ kind: 'cancel' });
      xhr.ontimeout = () => finish({ kind: 'timeout' });
      signal?.addEventListener('abort', cancel, { once: true });
      xhr.send(blob);
    } catch {
      // Native exceptions can include the signed URL.
      finish({ kind: 'network' });
    }
  });
}
