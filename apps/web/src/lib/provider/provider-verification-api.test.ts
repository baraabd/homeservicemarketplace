import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', () => ({ api: { post: vi.fn(), put: vi.fn() } }));

import { api } from '../api';
import { uploadEvidence } from './provider-verification-api';

const path = '/v1/me/provider/verification/evidence';
const file = new File(['synthetic png'], 'identity-front.png', { type: 'image/png' });
const input = { file, kind: 'INDIVIDUAL_IDENTITY' } as const;
const request = {
  kind: input.kind,
  serviceCategoryId: null,
  declaredMimeType: file.type,
  sizeBytes: file.size,
  filename: file.name,
};
const conflict = (reason: string) => ({
  isAxiosError: true,
  response: { status: 409, data: { error: { details: { reason } } } },
});

describe('restricted identity upload client', () => {
  beforeEach(() => vi.resetAllMocks());

  it('uses the authenticated shared client and passes the real file, its display name, MIME type and progress', async () => {
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { assetId: 'asset-1' } })
      .mockResolvedValueOnce({
        data: { documentId: 'document-1', assetId: 'asset-1', scanState: 'PENDING' },
      });
    vi.mocked(api.put).mockResolvedValueOnce({ data: {} });
    const onProgress = vi.fn();
    const { signal } = new AbortController();
    const result = await uploadEvidence({ ...input, onProgress, signal });
    expect(api.post).toHaveBeenNthCalledWith(1, `${path}/prepare`, request, { signal });
    expect(api.put).toHaveBeenCalledWith(`${path}/asset-1/content`, file, {
      headers: { 'Content-Type': 'image/png' },
      signal,
      timeout: 120_000,
      onUploadProgress: expect.any(Function),
    });
    const options = vi.mocked(api.put).mock.calls[0][2];
    options?.onUploadProgress?.({ loaded: 3, total: 4, bytes: 3, lengthComputable: true });
    expect(onProgress).toHaveBeenCalledWith(75);
    expect(api.post).toHaveBeenNthCalledWith(2, `${path}/asset-1/finalize`, {}, { signal });
    expect(result).toMatchObject({ documentId: 'document-1', scanState: 'PENDING' });
  });

  it.each(['CONTENT_ALREADY_STORED', 'UPLOAD_EXPIRED'])(
    'recovers from %s using a new preparation and only finalizes the new key',
    async (reason) => {
      vi.mocked(api.post)
        .mockResolvedValueOnce({ data: { assetId: 'old', created: false } })
        .mockResolvedValueOnce({ data: { assetId: 'new', created: true } })
        .mockResolvedValueOnce({ data: { assetId: 'new', scanState: 'PENDING' } });
      vi.mocked(api.put)
        .mockRejectedValueOnce(conflict(reason))
        .mockResolvedValueOnce({ data: {} });
      const { signal } = new AbortController();
      await expect(uploadEvidence({ ...input, signal })).resolves.toMatchObject({ assetId: 'new' });
      expect(api.post).toHaveBeenNthCalledWith(
        2,
        `${path}/prepare`,
        reason === 'UPLOAD_EXPIRED' ? request : { ...request, replacePreparedAssetId: 'old' },
        { signal },
      );
      expect(api.put).toHaveBeenNthCalledWith(
        2,
        `${path}/new/content`,
        file,
        expect.objectContaining({ signal }),
      );
      expect(api.post).toHaveBeenNthCalledWith(3, `${path}/new/finalize`, {}, { signal });
    },
  );

  it('never retries a conflict in a loop', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { assetId: 'old', created: false } });
    vi.mocked(api.put).mockRejectedValue(conflict('CONTENT_ALREADY_STORED'));
    await expect(uploadEvidence(input)).rejects.toBeDefined();
    expect(api.put).toHaveBeenCalledTimes(2);
    expect(api.post).toHaveBeenCalledTimes(2);
  });

  it.each([
    conflict('ALREADY_FINALIZED'),
    conflict('OBJECT_MISMATCH'),
    new Error('upload failed: 403'),
  ])('does not replace or finalize a refused or inconsistent upload', async (error) => {
    vi.mocked(api.post).mockResolvedValueOnce({ data: { assetId: 'asset-1', created: false } });
    vi.mocked(api.put).mockRejectedValueOnce(error);
    await expect(uploadEvidence(input)).rejects.toBe(error);
    expect(api.post).toHaveBeenCalledTimes(1);
  });
});
