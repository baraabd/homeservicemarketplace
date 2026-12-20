import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import { api, API_BASE_URL } from './api';
import { recordVerifiedLogin } from './auth-session-boundary';
import { presignAvatar, putAvatarBytes } from './provider/provider-avatar-api';
import { preparePortfolioUpload } from './provider/provider-portfolio-api';
import { finalizeRequestAttachments, requestPresignedUploads } from './media-api';
import { observeHandledFailures } from './technical/technical-handled';
import { reverseGeocode } from './reverse-geocode';
import { TECHNICAL_FAILURE_EVENT, type TechnicalFailureEvent } from './technical/technical-events';

let mock: MockAdapter;
const reports: TechnicalFailureEvent[] = [];
function observe(event: Event) {
  reports.push((event as CustomEvent<TechnicalFailureEvent>).detail);
}

beforeEach(() => {
  mock = new MockAdapter(api);
  reports.length = 0;
  recordVerifiedLogin();
  window.history.replaceState(null, '', '/provider/onboarding/PROFILE?secret=private');
  window.addEventListener(TECHNICAL_FAILURE_EVENT, observe);
});
afterEach(() => {
  mock.restore();
  window.removeEventListener(TECHNICAL_FAILURE_EVENT, observe);
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  expect(JSON.stringify(reports)).not.toMatch(
    /secret|private|36\.201|37\.161|storage\.example|token/u,
  );
});

describe('failures before an API response', () => {
  it('distinguishes upstream proxy failures from API responses and expected refusals', async () => {
    window.history.replaceState(null, '', '/admin/users');
    const route = '/v1/admin/users/private-user-42?token=secret';
    mock
      .onGet(route)
      .replyOnce(502, '<p>proxy private</p>')
      .onGet(route)
      .replyOnce(503, { error: { code: 'private' } })
      .onGet(route)
      .replyOnce(504, '', { 'x-request-id': 'private' })
      .onGet(route)
      .replyOnce(422, 'private');
    for (let i = 0; i < 4; i++) await expect(api.get(route)).rejects.toBeDefined();
    expect(reports).toEqual([
      expect.objectContaining({
        code: 'DEPENDENCY_UNAVAILABLE',
        route: '/v1/admin/users/:id',
        application: 'ADMIN',
        statusCode: 502,
      }),
    ]);
  });

  it('labels avatar reservation failures without including the reservation body', async () => {
    mock.onPost('/v1/media/presigned-url').networkError();
    await expect(
      presignAvatar({ contentType: 'image/png', filename: 'private.png', sizeBytes: 123 }),
    ).rejects.toBeDefined();
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ operation: 'avatar_upload', code: 'NETWORK_ERROR' });
  });
});

const storage = 'https://storage.example/private?token=secret';
const file = new Blob(['private'], { type: 'image/png' });

function avatarTransport(status = 503) {
  const xhr = {
    status,
    upload: {},
    responseText: 'private',
    open: vi.fn(),
    setRequestHeader: vi.fn(),
    send: vi.fn(),
    abort: vi.fn(),
    onload: null as (() => void) | null,
    ontimeout: null as (() => void) | null,
    onerror: null as (() => void) | null,
  };
  vi.stubGlobal('XMLHttpRequest', function Upload() {
    return xhr;
  });
  return xhr;
}

describe('malformed successful upload responses', () => {
  it('records only the failed stage and never the returned payload', async () => {
    mock.onPost().reply(200, { items: [], secret: storage });
    const detach = observeHandledFailures((detail) => reports.push(detail));
    try {
      await expect(
        requestPresignedUploads([{ contentType: 'image/png', sizeBytes: 123 }]),
      ).rejects.toThrow();
      await expect(finalizeRequestAttachments(['private'])).rejects.toThrow();
      await expect(preparePortfolioUpload(new File(['private'], 'secret.png'))).rejects.toThrow();
      expect(reports.map((report) => report.operation)).toEqual([
        'request_media_upload',
        'request_media_confirm',
        'portfolio_upload',
      ]);
    } finally {
      detach();
    }
  });
});

describe('provider image PUT diagnostics', () => {
  it.each([
    ['onerror', 'UPLOAD_NETWORK_ERROR'],
    ['ontimeout', 'REQUEST_TIMEOUT'],
    ['onload', 'UPLOAD_FAILED'],
  ] as const)('reports %s once against the initiating page', async (event, code) => {
    const xhr = avatarTransport();
    const pending = putAvatarBytes(file, storage);
    window.history.replaceState(null, '', '/admin');
    xhr[event]?.();
    xhr.onerror?.();
    await expect(pending).rejects.toMatchObject({ name: 'AvatarUploadError' });
    expect(xhr.setRequestHeader).toHaveBeenCalledTimes(2);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      application: 'PROVIDER',
      operation: 'avatar_upload',
      route: '/v1/media/uploads/avatar',
      code,
      diagnostics: { method: 'PUT', page: '/provider/onboarding/PROFILE' },
    });
  });
  it('leaves API-hosted PUT responses to the server observer', async () => {
    const xhr = avatarTransport();
    const pending = putAvatarBytes(file, API_BASE_URL + '/v1/media/uploads/avatars/private');
    xhr.onload?.();
    await expect(pending).rejects.toThrow('upload-failed-503');
    expect(xhr.setRequestHeader).toHaveBeenCalledWith('X-HSM-Application', 'PROVIDER');
    expect(reports).toEqual([]);
  });
  it.each(['cancel', 'stale'])('ignores a %s upload', async (mode) => {
    const xhr = avatarTransport();
    const controller = new AbortController();
    const pending = putAvatarBytes(file, storage, { signal: controller.signal });
    if (mode === 'cancel') controller.abort();
    else recordVerifiedLogin();
    xhr.onload?.();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(reports).toEqual([]);
  });
});

describe('address lookup diagnostics', () => {
  it('preserves partial address fallback and excludes coordinates and external URLs', async () => {
    window.history.replaceState(null, '', '/home/addresses');
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockRejectedValueOnce(new TypeError(storage))
        .mockResolvedValueOnce(new Response('private', { status: 503 }))
        .mockResolvedValueOnce(new Response('private'))
        .mockResolvedValueOnce(new Response('{"error":"private"}'))
        .mockRejectedValueOnce(new DOMException('private', 'AbortError')),
    );
    for (let i = 0; i < 4; i++)
      await expect(reverseGeocode(36.201, 37.161)).resolves.toMatchObject({ status: 'partial' });
    await reverseGeocode(36.201, 37.161, AbortSignal.abort());
    expect(reports.map((report) => report.code)).toEqual([
      'NETWORK_ERROR',
      'DEPENDENCY_UNAVAILABLE',
      'CLIENT_RUNTIME_ERROR',
    ]);
    for (const report of reports)
      expect(report).toMatchObject({
        application: 'SEEKER',
        route: '/location',
        operation: 'reverse_geocode',
      });
  });
});
