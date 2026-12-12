import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import { invalidateAuthRequests, recordVerifiedLogin } from '../auth-session-boundary';
import { updateIntakeDraft } from './request-intake-api';

const ROOT = '/v1/me/request-intakes';
const patch = { expectedRevision: 4, answers: { quantity: 'unknown' } };
let mock: MockAdapter;

beforeEach(() => {
  localStorage.clear();
  invalidateAuthRequests();
  document.cookie = 'hsm_csrf=intake-before-refresh';
  mock = new MockAdapter(api);
});
afterEach(() => mock.restore());

describe('Request intake mutation session recovery', () => {
  it('refreshes an expired same-scope session once and retries the exact unknown-answer patch with the new CSRF token', async () => {
    mock.onPatch(`${ROOT}/draft-one`).replyOnce(401);
    mock.onPatch(`${ROOT}/draft-one`).reply(200, { id: 'draft-one', revision: 5 });
    mock.onPost('/v1/auth/refresh').reply(() => {
      document.cookie = 'hsm_csrf=intake-after-refresh';
      return [200, {}];
    });
    await expect(updateIntakeDraft('draft-one', patch)).resolves.toMatchObject({ revision: 5 });
    expect(mock.history.patch).toHaveLength(2);
    expect(mock.history.patch.map((request) => JSON.parse(request.data as string))).toEqual([
      patch,
      patch,
    ]);
    expect(mock.history.patch[1]!.headers!['X-CSRF-Token']).toBe('intake-after-refresh');
    expect(mock.history.post.filter((request) => request.url === '/v1/auth/refresh')).toHaveLength(
      1,
    );
  });

  it('coalesces expired saves from separate drafts behind the same refresh and preserves both payloads', async () => {
    let release!: (response: [number, unknown]) => void;
    mock.onPost('/v1/auth/refresh').reply(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    for (const id of ['first', 'second']) {
      mock.onPatch(`${ROOT}/${id}`).replyOnce(401);
      mock.onPatch(`${ROOT}/${id}`).reply(200, { id, revision: 5 });
    }
    const first = updateIntakeDraft('first', patch);
    const secondPatch = {
      expectedRevision: 4,
      workItems: [
        { id: 'cabinet', workType: 'install' as const, answers: { quantity: 'unknown' } },
      ],
    };
    const second = updateIntakeDraft('second', secondPatch);
    await vi.waitFor(() => {
      expect(mock.history.patch).toHaveLength(2);
      expect(mock.history.post).toHaveLength(1);
    });
    release([200, {}]);
    await Promise.all([first, second]);
    expect(mock.history.post).toHaveLength(1);
    expect(
      mock.history.patch
        .filter((request) => request.url === `${ROOT}/first`)
        .map((request) => JSON.parse(request.data as string)),
    ).toEqual([patch, patch]);
    expect(
      mock.history.patch
        .filter((request) => request.url === `${ROOT}/second`)
        .map((request) => JSON.parse(request.data as string)),
    ).toEqual([secondPatch, secondPatch]);
  });

  it('never retries the previous owner’s patch when authentication changes during refresh', async () => {
    let release!: (response: [number, unknown]) => void;
    mock.onPatch(`${ROOT}/draft-one`).replyOnce(401);
    mock.onPatch(`${ROOT}/draft-one`).reply(200, { revision: 5 });
    mock.onPost('/v1/auth/refresh').reply(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const pending = updateIntakeDraft('draft-one', patch).catch((error: unknown) => error);
    await vi.waitFor(() => expect(mock.history.post).toHaveLength(1));
    recordVerifiedLogin();
    document.cookie = 'hsm_csrf=another-owner';
    release([200, {}]);
    expect(await pending).toMatchObject({ code: 'ERR_CANCELED' });
    expect(mock.history.patch).toHaveLength(1);
  });

  it('returns a final authorization failure after one refused replay rather than looping refreshes', async () => {
    mock.onPatch(`${ROOT}/draft-one`).reply(401);
    mock.onPost('/v1/auth/refresh').reply(200, {});
    await expect(updateIntakeDraft('draft-one', patch)).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(mock.history.patch).toHaveLength(2);
    expect(mock.history.post).toHaveLength(1);
    expect(mock.history.patch.map((request) => JSON.parse(request.data as string))).toEqual([
      patch,
      patch,
    ]);
  });
});
