import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
vi.mock('./api', () => ({ api: { post: vi.fn() }, API_BASE_URL: 'https://api.example.test' }));
import { api } from './api';
import { RequestMediaBatch, uploadAll, uploadFileToPresignedUrl } from './media-api';
import { MediaUploadError, mediaUploadErrorMessage } from './request-media/upload-error';
import { TECHNICAL_FAILURE_EVENT } from './technical/technical-events';
import { recordLocalLogout, recordVerifiedLogin } from './auth-session-boundary';

const file = () => new File(['synthetic-bytes'], 'photo.png', { type: 'image/png' });
const reservations = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    assetId: `asset${String(i).padStart(20, '0')}`,
    uploadUrl: `https://storage.example.test/${i}?signature=synthetic`,
    fileUrl: `https://cdn.example.test/${i}.png`,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  }));
beforeEach(() => {
  vi.clearAllMocks();
  recordVerifiedLogin();
  window.history.replaceState(null, '', '/home');
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('S05 request upload orchestration', () => {
  it.each(['network', '503', 'success'])(
    'does not report or finalize an old account upload after identity changes (%s)',
    async (outcome) => {
      const observed = vi.fn();
      window.addEventListener(TECHNICAL_FAILURE_EVENT, observed);
      try {
        vi.mocked(api.post).mockResolvedValueOnce({ data: { items: reservations(1) } });
        let complete!: (response: Response) => void;
        let fail!: (reason: unknown) => void;
        const put = vi.fn(
          () =>
            new Promise<Response>((resolve, reject) => {
              complete = resolve;
              fail = reject;
            }),
        );
        vi.stubGlobal('fetch', put);
        const pending = uploadAll([file()]).catch((error: unknown) => error);
        await waitFor(() => expect(put).toHaveBeenCalledOnce());
        recordLocalLogout();
        recordVerifiedLogin();
        if (outcome === 'network') fail(new Error('old account transport failed'));
        else complete(new Response(null, { status: outcome === '503' ? 503 : 204 }));
        expect(await pending).toMatchObject({ name: 'AbortError' });
        expect(observed).not.toHaveBeenCalled();
        expect(api.post).toHaveBeenCalledOnce();
      } finally {
        window.removeEventListener(TECHNICAL_FAILURE_EVENT, observed);
      }
    },
  );
  it('reports a signed upload network fault without the URL, file name or response body', async () => {
    const observed = vi.fn();
    window.addEventListener(TECHNICAL_FAILURE_EVENT, observed);
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new Error('private storage secret');
        }),
      );
      await expect(
        uploadFileToPresignedUrl(file(), 'https://storage.example.test/private?signature=secret'),
      ).rejects.toMatchObject({ stage: 'upload', reason: 'MEDIA_NETWORK_ERROR' });
      expect(observed).toHaveBeenCalledOnce();
      const event = observed.mock.calls[0][0] as CustomEvent;
      expect(event.detail).toEqual({
        source: 'FRONTEND',
        application: 'SEEKER',
        code: 'UPLOAD_NETWORK_ERROR',
        route: '/v1/media/request-attachments/upload',
        operation: 'request_media_upload',
      });
      expect(JSON.stringify(event.detail)).not.toMatch(/secret|photo\.png|private/u);
    } finally {
      window.removeEventListener(TECHNICAL_FAILURE_EVENT, observed);
    }
  });

  it('adds origin only to API uploads and leaves their 5xx to the server incident filter', async () => {
    const observed = vi.fn();
    window.addEventListener(TECHNICAL_FAILURE_EVENT, observed);
    try {
      const send = vi.fn(async () => new Response(null, { status: 503 }));
      vi.stubGlobal('fetch', send);
      await expect(
        uploadFileToPresignedUrl(
          file(),
          'https://api.example.test/v1/media/uploads/requests/private?sig=secret',
        ),
      ).rejects.toBeInstanceOf(MediaUploadError);
      expect(send.mock.calls[0]).toEqual([
        expect.any(String),
        expect.objectContaining({
          headers: expect.objectContaining({ 'X-HSM-Application': 'SEEKER' }),
        }),
      ]);
      expect(observed).not.toHaveBeenCalled();
      await expect(
        uploadFileToPresignedUrl(file(), 'https://storage.example.test/private?signature=secret'),
      ).rejects.toBeInstanceOf(MediaUploadError);
      expect(observed).toHaveBeenCalledOnce();
      expect((observed.mock.calls[0][0] as CustomEvent).detail).toMatchObject({
        code: 'UPLOAD_FAILED',
        statusCode: 503,
        application: 'SEEKER',
      });
      expect(send.mock.calls[1]).toEqual([
        expect.any(String),
        expect.objectContaining({ headers: { 'Content-Type': 'image/png', 'If-None-Match': '*' } }),
      ]);
    } finally {
      window.removeEventListener(TECHNICAL_FAILURE_EVENT, observed);
    }
  });
  it('retains a bounded presign diagnosis and recovers on an explicit retry', async () => {
    const items = reservations(1);
    vi.mocked(api.post)
      .mockRejectedValueOnce(
        Object.assign(new Error('private URL with secret'), {
          isAxiosError: true,
          response: {
            status: 503,
            data: {
              error: {
                details: { reason: 'MEDIA_STORAGE_MISCONFIGURED' },
                requestId: 'incident-123',
              },
            },
          },
          config: { url: 'https://storage.example.test/?signature=secret' },
        }),
      )
      .mockResolvedValueOnce({ data: { items } })
      .mockResolvedValueOnce({
        data: { items: items.map(({ assetId, fileUrl }) => ({ assetId, fileUrl })) },
      });
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    const failure = await uploadAll([file()]).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(MediaUploadError);
    expect(failure).toMatchObject({
      stage: 'reserve',
      status: 503,
      reason: 'MEDIA_STORAGE_MISCONFIGURED',
      requestId: 'incident-123',
      retryable: false,
    });
    expect(JSON.stringify(failure)).not.toContain('secret');
    expect(mediaUploadErrorMessage(failure, 'ar')).toContain('مشكلة تقنية');
    expect(fetch).not.toHaveBeenCalled();
    await expect(uploadAll([file()])).resolves.toEqual(items.map((item) => item.assetId));
  });

  it('keeps API session expiry distinct from a signed PUT rejection', async () => {
    vi.mocked(api.post).mockRejectedValueOnce({ isAxiosError: true, response: { status: 401 } });
    await expect(uploadAll([file()])).rejects.toMatchObject({
      stage: 'reserve',
      reason: 'MEDIA_SESSION_EXPIRED',
      retryable: false,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 401 })),
    );
    await expect(
      uploadFileToPresignedUrl(file(), 'https://storage.test/put'),
    ).rejects.toMatchObject({
      stage: 'upload',
      reason: 'MEDIA_UPLOAD_REJECTED',
      retryable: true,
    });
  });

  it('does not trust arbitrary server reason text or unsafe request ids', async () => {
    vi.mocked(api.post).mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        status: 503,
        data: {
          error: {
            details: { reason: '/private/secret' },
            requestId: 'https://private/?secret=value',
          },
        },
      },
    });
    const failure = await uploadAll([file()]).catch((error: unknown) => error);
    expect(failure).toMatchObject({ reason: 'MEDIA_STORAGE_UNAVAILABLE', requestId: undefined });
    expect(JSON.stringify(failure)).not.toContain('private');
  });

  it('reports finalization outages without handing publication any attachment ids', async () => {
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { items: reservations(1) } })
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 503 } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    await expect(uploadAll([file()])).rejects.toMatchObject({
      stage: 'finalize',
      reason: 'MEDIA_STORAGE_UNAVAILABLE',
    });
  });

  it('returns no partial success when the API returns too few reservations', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { items: reservations(1) } });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(uploadAll([file(), file()])).rejects.toThrow(/count/);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('omits browser credentials/referrer and refuses redirects on signed PUT', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    const selected = file();
    await uploadFileToPresignedUrl(selected, 'https://storage.example.test/put');
    expect(fetch).toHaveBeenCalledWith(
      'https://storage.example.test/put',
      expect.objectContaining({
        method: 'PUT',
        headers: {
          'Content-Type': selected.type,
          'If-None-Match': '*',
        },
        body: selected,
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      }),
    );
  });
  it('aborts pending peers after one PUT fails rather than leaving uncontrolled work', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { items: reservations(2) } });
    let peerAborted = false;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, options: RequestInit) => {
        if (url.includes('/0?')) return Promise.resolve(new Response(null, { status: 500 }));
        return new Promise<Response>((_resolve, reject) => {
          options.signal!.addEventListener(
            'abort',
            () => {
              peerAborted = true;
              reject(new DOMException('aborted', 'AbortError'));
            },
            { once: true },
          );
        });
      }),
    );
    await expect(uploadAll([file(), file()])).rejects.toThrow('HTTP 500');
    expect(peerAborted).toBe(true);
  });
  const routed = (items: ReturnType<typeof reservations>, finalize: unknown) =>
    vi.mocked(api.post).mockImplementation(async (url: string) => ({
      data: url === '/v1/media/presigned-url' ? { items } : finalize,
    }));
  it('returns server-confirmed asset ids in file order, never URLs', async () => {
    const items = reservations(2);
    routed(items, { items: items.map(({ assetId, fileUrl }) => ({ assetId, fileUrl })) });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    await expect(uploadAll([file(), file()])).resolves.toEqual(items.map((item) => item.assetId));
    expect(api.post).toHaveBeenLastCalledWith(
      '/v1/media/request-attachments/finalize',
      { assetIds: items.map((item) => item.assetId) },
      expect.anything(),
    );
  });
  it('does not finalize a batch whose upload failed', async () => {
    routed(reservations(2), { items: [] });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 500 })),
    );
    await expect(uploadAll([file(), file()])).rejects.toThrow('HTTP 500');
    expect(vi.mocked(api.post).mock.calls.map(([url]) => url)).toEqual(['/v1/media/presigned-url']);
  });
  it('rejects when the server does not confirm exactly the uploaded batch', async () => {
    const items = reservations(2);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    for (const finalize of [
      { items: [] },
      { items: [{ assetId: items[1].assetId }, { assetId: items[0].assetId }] },
      null,
    ]) {
      routed(items, finalize);
      await expect(uploadAll([file(), file()])).rejects.toThrow(
        'Media upload could not be confirmed.',
      );
    }
  });
  it('refuses unsupported/empty media or a cancelled batch before calling the API', async () => {
    await expect(uploadAll([new File(['x'], 'page.html', { type: 'text/html' })])).rejects.toThrow(
      /limits/,
    );
    await expect(uploadAll([new File([], 'empty.png', { type: 'image/png' })])).rejects.toThrow(
      /limits/,
    );
    const controller = new AbortController();
    controller.abort();
    await expect(uploadAll([file()], controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(api.post).not.toHaveBeenCalled();
  });
  it('does not expose a signed URL from a transport exception', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('https://storage.test/?secret=private');
      }),
    );
    await expect(uploadFileToPresignedUrl(file(), 'https://storage.test/put')).rejects.toThrow(
      'Media upload could not reach storage.',
    );
  });
});

describe('request media retries in one active wizard', () => {
  it('reserves and uploads only the missing file, then verifies both in the original order', async () => {
    const [first, second, replacement] = reservations(3);
    const files = [file(), new File(['image'], 'second.png', { type: 'image/png' })];
    const batch = new RequestMediaBatch(files);
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { items: [first, second] } })
      .mockResolvedValueOnce({ data: { items: [replacement] } })
      .mockResolvedValueOnce({ data: { items: [first, replacement] } });
    const send = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', send);
    const progress = vi.fn();
    await expect(batch.upload(undefined, progress)).rejects.toMatchObject({ stage: 'upload' });
    expect(progress).toHaveBeenCalledWith({ stage: 'upload', completed: 1, total: 2 });
    await expect(batch.upload(undefined, progress)).resolves.toEqual([
      first.assetId,
      replacement.assetId,
    ]);
    expect(progress).toHaveBeenLastCalledWith({ stage: 'finalize', completed: 2, total: 2 });
    expect(send.mock.calls.map(([, init]) => init.body)).toEqual([files[0], files[1], files[1]]);
    expect(vi.mocked(api.post).mock.calls[1][1]).toEqual({
      items: [expect.objectContaining({ filename: 'second.png' })],
    });
    expect(vi.mocked(api.post).mock.calls[2][1]).toEqual({
      assetIds: [first.assetId, replacement.assetId],
    });
    // A lost response during request creation cannot trigger another upload.
    await expect(batch.upload()).resolves.toEqual([first.assetId, replacement.assetId]);
    expect(api.post).toHaveBeenCalledTimes(3);
    recordLocalLogout();
    recordVerifiedLogin();
    await expect(batch.upload()).rejects.toMatchObject({ name: 'AbortError' });
    expect(api.post).toHaveBeenCalledTimes(3);
  });

  it.each([503, 409])(
    'retries verification after a %s response with the appropriate reservations',
    async (status) => {
      const [first, replacement] = reservations(2);
      const batch = new RequestMediaBatch([file()]);
      vi.mocked(api.post)
        .mockResolvedValueOnce({ data: { items: [first] } })
        .mockRejectedValueOnce({ isAxiosError: true, response: { status } });
      if (status === 409)
        vi.mocked(api.post).mockResolvedValueOnce({ data: { items: [replacement] } });
      const expected = status === 409 ? replacement : first;
      vi.mocked(api.post).mockResolvedValueOnce({ data: { items: [expected] } });
      const send = vi.fn(async () => new Response(null, { status: 204 }));
      vi.stubGlobal('fetch', send);
      await expect(batch.upload()).rejects.toMatchObject({ stage: 'finalize', status });
      await expect(batch.upload()).resolves.toEqual([expected.assetId]);
      expect(send).toHaveBeenCalledTimes(status === 409 ? 2 : 1);
    },
  );
});
