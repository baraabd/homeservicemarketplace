import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortfolioUploadError, uploadPortfolioFile } from './provider-portfolio-api';
import { portfolioErrorCode } from '../../app/hooks/provider/useProviderPortfolio';
import {
  portfolioErrorText,
  PORTFOLIO_COPY,
} from '../../app/components/provider/portfolio/portfolio-copy';

const uploadUrl = 'https://storage.example.test/upload?sig=private-upload-grant';
const file = new File(['photo'], 'work.png', { type: 'image/png' });

function transport(status = 204, responseText = '') {
  const xhr = {
    status,
    responseText,
    timeout: 0,
    upload: { onprogress: null as ((event: ProgressEvent) => void) | null },
    open: vi.fn(),
    setRequestHeader: vi.fn(),
    send: vi.fn(),
    onload: null as (() => void) | null,
    onerror: null as (() => void) | null,
    onabort: null as (() => void) | null,
    ontimeout: null as (() => void) | null,
    abort: vi.fn(() => xhr.onabort?.()),
  };
  vi.stubGlobal('XMLHttpRequest', function Upload() {
    return xhr;
  });
  return xhr;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('portfolio PUT outcomes', () => {
  it('sends image bytes with the signed write-once precondition and reports progress', async () => {
    const xhr = transport();
    const progress = vi.fn();
    const promise = uploadPortfolioFile(uploadUrl, file, progress);
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 2, total: 4 } as ProgressEvent);
    xhr.onload?.();
    await expect(promise).resolves.toBeUndefined();
    expect(xhr.open).toHaveBeenCalledWith('PUT', uploadUrl, true);
    expect(xhr.send).toHaveBeenCalledWith(file);
    expect(xhr.setRequestHeader).toHaveBeenCalledWith('Content-Type', 'image/png');
    expect(xhr.setRequestHeader).toHaveBeenCalledWith('If-None-Match', '*');
    expect(progress).toHaveBeenCalledWith(50);
    expect(xhr.timeout).toBeGreaterThan(0);
  });

  it.each([500, 503])(
    'explains an HTTP %i as storage failure, without blaming the connection',
    async (status) => {
      const privateMessage = 'EACCES: C:/private/photos with token private-upload-grant';
      const xhr = transport(
        status,
        JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: privateMessage } }),
      );
      const promise = uploadPortfolioFile(uploadUrl, file);
      xhr.onload?.();
      const error = await promise.catch((failure: unknown) => failure);
      expect(error).toBeInstanceOf(PortfolioUploadError);
      expect(error).toMatchObject({ status, code: 'DEPENDENCY_UNAVAILABLE' });
      expect(portfolioErrorText('ar', portfolioErrorCode(error))).toBe(
        PORTFOLIO_COPY.ar.errDEPENDENCY_UNAVAILABLE,
      );
      expect(`${String(error)} ${JSON.stringify(error)}`).not.toContain(privateMessage);
      expect(`${String(error)} ${JSON.stringify(error)}`).not.toContain('private-upload-grant');
    },
  );

  it('keeps network failure distinct from an answered HTTP request', async () => {
    const xhr = transport();
    const promise = uploadPortfolioFile(uploadUrl, file);
    xhr.onerror?.();
    const error = await promise.catch((failure: unknown) => failure);
    expect(error).toMatchObject({ code: 'UPLOAD_FAILED' });
    expect((error as PortfolioUploadError).status).toBeUndefined();
    expect(portfolioErrorText('en', portfolioErrorCode(error))).toBe(
      PORTFOLIO_COPY.en.errUPLOAD_FAILED,
    );
  });

  it.each([409, 412])(
    'never treats an existing object (%i) as successful upload',
    async (status) => {
      const xhr = transport(status);
      const promise = uploadPortfolioFile(uploadUrl, file);
      xhr.onload?.();
      await expect(promise).rejects.toMatchObject({ code: 'UPLOAD_CONFLICT', status });
    },
  );

  it('retains a known validation code and ignores arbitrary server prose', async () => {
    const xhr = transport(
      400,
      JSON.stringify({ error: { code: 'DISALLOWED_FORMAT', message: 'untrusted message' } }),
    );
    const promise = uploadPortfolioFile(uploadUrl, file);
    xhr.onload?.();
    await expect(promise).rejects.toMatchObject({ code: 'DISALLOWED_FORMAT', status: 400 });
  });

  it.each([
    [401, 'UPLOAD_EXPIRED'],
    [403, 'UPLOAD_REJECTED'],
    [413, 'FILE_TOO_LARGE'],
    [502, 'DEPENDENCY_UNAVAILABLE'],
  ])('handles a non-JSON storage response with HTTP %i', async (status, code) => {
    const xhr = transport(Number(status), '<Error>private bucket details</Error>');
    const promise = uploadPortfolioFile(uploadUrl, file);
    xhr.onload?.();
    await expect(promise).rejects.toMatchObject({ code, status });
  });

  it('ends a stalled upload with retryable timeout copy', async () => {
    const xhr = transport();
    const promise = uploadPortfolioFile(uploadUrl, file);
    xhr.ontimeout?.();
    const error = await promise.catch((failure: unknown) => failure);
    expect(portfolioErrorCode(error)).toBe('UPLOAD_TIMEOUT');
    expect(portfolioErrorText('ar', portfolioErrorCode(error))).toBe(
      PORTFOLIO_COPY.ar.errUPLOAD_TIMEOUT,
    );
  });

  it('aborts in-flight bytes when the caller cancels', async () => {
    const xhr = transport();
    const controller = new AbortController();
    const promise = uploadPortfolioFile(uploadUrl, file, undefined, controller.signal);
    controller.abort();
    await expect(promise).rejects.toMatchObject({ code: 'UPLOAD_CANCELLED' });
    expect(xhr.abort).toHaveBeenCalledOnce();
  });

  it('does not send bytes for an already cancelled operation', async () => {
    const xhr = transport();
    const controller = new AbortController();
    controller.abort();
    await expect(
      uploadPortfolioFile(uploadUrl, file, undefined, controller.signal),
    ).rejects.toMatchObject({ code: 'UPLOAD_CANCELLED' });
    expect(xhr.send).not.toHaveBeenCalled();
  });
});
