import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', () => ({
  api: { post: vi.fn(), defaults: { baseURL: 'https://api.example.test/' } },
  getCsrfToken: () => 'csrf-fixture',
}));

import { api } from '../api';
import { invalidateAuthRequests } from '../auth-session-boundary';
import { uploadEvidence, type EvidenceCheckpoint } from './provider-verification-api';

function installUploadResponse(status: number, response?: unknown) {
  const xhr = {
    open: vi.fn(),
    setRequestHeader: vi.fn(),
    upload: {},
    status,
    response,
    timeout: 0,
    ontimeout: null as (() => void) | null,
    withCredentials: false,
    onload: null as (() => void) | null,
    send: vi.fn((_file: File) => xhr.onload?.()),
  };
  vi.stubGlobal('XMLHttpRequest', function UploadRequest() {
    return xhr;
  });
  return xhr;
}

describe('restricted identity upload client', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it('preserves the uploaded display filename while using the authenticated restricted pipeline', async () => {
    const file = new File(['synthetic png'], 'identity-front.png', { type: 'image/png' });
    const xhr = installUploadResponse(200);
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { assetId: 'asset-1' } })
      .mockResolvedValueOnce({
        data: { documentId: 'document-1', assetId: 'asset-1', scanState: 'PENDING' },
      });

    const result = await uploadEvidence({ file, kind: 'INDIVIDUAL_IDENTITY' });
    expect(api.post).toHaveBeenNthCalledWith(
      1,
      '/v1/me/provider/verification/evidence/prepare',
      {
        kind: 'INDIVIDUAL_IDENTITY',
        serviceCategoryId: null,
        declaredMimeType: 'image/png',
        sizeBytes: file.size,
        filename: file.name,
      },
      expect.objectContaining({ timeout: 45_000 }),
    );
    expect(xhr.open).toHaveBeenCalledWith(
      'PUT',
      'https://api.example.test/v1/me/provider/verification/evidence/asset-1/content',
      true,
    );
    expect(xhr.withCredentials).toBe(true);
    expect(xhr.setRequestHeader).toHaveBeenCalledWith('X-CSRF-Token', 'csrf-fixture');
    expect(xhr.send).toHaveBeenCalledWith(file);
    expect(api.post).toHaveBeenNthCalledWith(
      2,
      '/v1/me/provider/verification/evidence/asset-1/finalize',
      {},
      expect.objectContaining({ timeout: 45_000 }),
    );
    expect(result).toMatchObject({ documentId: 'document-1', scanState: 'PENDING' });
  });

  it('does not finalize or claim success when the authenticated byte upload is refused', async () => {
    installUploadResponse(403);
    vi.mocked(api.post).mockResolvedValueOnce({ data: { assetId: 'asset-1' } });
    await expect(
      uploadEvidence({
        file: new File(['synthetic png'], 'identity.png', { type: 'image/png' }),
        kind: 'INDIVIDUAL_IDENTITY',
      }),
    ).rejects.toThrow('upload failed: 403');
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it.each([
    [503, 'MEDIA_STORAGE_UNAVAILABLE', 'uploadUnavailable', true],
    [503, 'MEDIA_STORAGE_ACCESS_DENIED', 'uploadStorageSetup', true],
    [503, 'MEDIA_STORAGE_MISCONFIGURED', 'uploadStorageSetup', true],
    [409, 'CONTENT_ALREADY_STORED', 'uploadDifferentFile', false],
    [409, 'ALREADY_FINALIZED', 'uploadAlreadyComplete', false],
    [409, 'UPLOAD_EXPIRED', 'uploadExpired', false],
    [409, 'OBJECT_MISMATCH', 'uploadConflict', false],
    [409, 'private detail', 'uploadConflict', false],
    [400, 'DECLARED_TYPE_MISMATCH', 'uploadInvalidFile', false],
    [413, 'TOO_LARGE', 'uploadTooLarge', false],
    [429, null, 'uploadRateLimited', true],
  ] as const)(
    'maps %s %s without exposing server content',
    async (status, reason, issue, retryable) => {
      installUploadResponse(status, { error: { message: 'private detail', details: { reason } } });
      vi.mocked(api.post).mockResolvedValueOnce({ data: { assetId: 'asset-1' } });
      const result = await uploadEvidence({
        file: new File(['png'], 'private-name.png', { type: 'image/png' }),
        kind: 'INDIVIDUAL_IDENTITY',
      }).catch((error) => error);
      expect(result).toMatchObject({ status, issue, retryable });
      expect(JSON.stringify(result)).not.toMatch(/private|asset-1|png/);
      expect(api.post).toHaveBeenCalledTimes(1);
    },
  );

  it('replays only the idempotent finalization after a lost response', async () => {
    const xhr = installUploadResponse(200);
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { assetId: 'asset-1' } })
      .mockRejectedValueOnce({ isAxiosError: true, code: 'ECONNABORTED' })
      .mockResolvedValueOnce({ data: { documentId: 'd1' } });
    const input = {
      file: new File(['png'], 'a.png', { type: 'image/png' }),
      kind: 'INDIVIDUAL_IDENTITY' as const,
    };
    let resume: EvidenceCheckpoint | undefined;
    await expect(
      uploadEvidence({
        ...input,
        onCheckpoint: (checkpoint) => {
          resume = checkpoint;
        },
      }),
    ).rejects.toMatchObject({ issue: 'uploadNetwork' });
    expect(resume).toEqual({ step: 'finalize', assetId: 'asset-1' });
    await expect(uploadEvidence({ ...input, resume })).resolves.toMatchObject({ documentId: 'd1' });
    expect(xhr.send).toHaveBeenCalledOnce();
    expect(vi.mocked(api.post).mock.calls.map(([url]) => url)).toEqual([
      '/v1/me/provider/verification/evidence/prepare',
      '/v1/me/provider/verification/evidence/asset-1/finalize',
      '/v1/me/provider/verification/evidence/asset-1/finalize',
    ]);
  });

  it('releases a stalled PUT and never finalizes it', async () => {
    const xhr = installUploadResponse(200);
    xhr.send.mockImplementation(() => xhr.ontimeout?.());
    vi.mocked(api.post).mockResolvedValueOnce({ data: { assetId: 'asset-1' } });
    await expect(
      uploadEvidence({
        file: new File(['png'], 'a.png', { type: 'image/png' }),
        kind: 'INDIVIDUAL_IDENTITY',
      }),
    ).rejects.toMatchObject({ issue: 'uploadNetwork', retryable: true });
    expect(xhr.timeout).toBe(120_000);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('does not send bytes if the account changed while preparing', async () => {
    const xhr = installUploadResponse(200);
    vi.mocked(api.post).mockImplementationOnce(async () => {
      invalidateAuthRequests();
      return { data: { assetId: 'asset-1' } } as never;
    });
    await expect(
      uploadEvidence({
        file: new File(['png'], 'a.png', { type: 'image/png' }),
        kind: 'INDIVIDUAL_IDENTITY',
      }),
    ).rejects.toMatchObject({ issue: 'uploadAccess', retryable: false });
    expect(xhr.send).not.toHaveBeenCalled();
  });
});
