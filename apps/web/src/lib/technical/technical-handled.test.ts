import { waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { CancelledError } from '@tanstack/react-query';
import { AxiosError, CanceledError } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import { captureTechnicalRenderFailure } from './technical-events';
import { attachTechnicalMonitoring } from './technical-monitoring';
import { createAuthQueryClient } from '../auth-provider';
import { recordLocalLogout, recordVerifiedLogin } from '../auth-session-boundary';
import { flattenProviderPages } from '../provider/flatten-provider-pages';
import { observeHandledFailures, onActionFailure, watchClientAction } from './technical-handled';

const observe = vi.fn();
let detach: () => void;
let client: ReturnType<typeof createAuthQueryClient>;

beforeEach(() => {
  recordVerifiedLogin();
  window.history.replaceState(null, '', '/home');
  client = createAuthQueryClient();
  detach = observeHandledFailures(observe);
});
afterEach(() => {
  detach();
  client.clear();
  window.history.replaceState(null, '', '/');
  observe.mockClear();
  vi.restoreAllMocks();
});

describe('caught application errors', () => {
  it('delivers one sanitized report for a burst of caught exceptions', async () => {
    const mock = new MockAdapter(api);
    const stop = attachTechnicalMonitoring();
    try {
      mock.onPost('/v1/technical/incidents/report').reply(202);
      const load = () =>
        client.fetchQuery({
          queryKey: ['private-query'],
          queryFn: () => {
            throw new RangeError('private');
          },
        });
      await expect(load()).rejects.toThrow();
      await expect(load()).rejects.toThrow();
      await waitFor(() => expect(mock.history.post).toHaveLength(1));
      const body = JSON.parse(mock.history.post[0].data);
      expect(body).toMatchObject({
        source: 'FRONTEND',
        application: 'SEEKER',
        code: 'CLIENT_RUNTIME_ERROR',
        route: '/home',
        operation: 'query_load',
        diagnostics: { page: '/home', errorType: 'RangeError' },
      });
      expect(JSON.stringify(body)).not.toContain('private');
    } finally {
      stop();
      mock.restore();
    }
  });

  it('does not re-report a caught exception on render, and forgets its identity on detach', async () => {
    const mock = new MockAdapter(api);
    let stop = attachTechnicalMonitoring();
    try {
      mock.onPost('/v1/technical/incidents/report').reply(202);
      const failure = new RangeError();
      watchClientAction('query_load')(failure);
      captureTechnicalRenderFailure(failure);
      watchClientAction('mutation_execute')(new Error());
      const operations = () =>
        mock.history.post.map((request) => JSON.parse(request.data).operation);
      await waitFor(() => expect(operations()).toEqual(['query_load', 'mutation_execute']));

      stop();
      stop = attachTechnicalMonitoring();
      captureTechnicalRenderFailure(failure);
      await waitFor(() =>
        expect(operations()).toEqual(['query_load', 'mutation_execute', 'page_render']),
      );
    } finally {
      stop();
      mock.restore();
    }
  });

  it('reports the final failed query once, retaining its original page across navigation', async () => {
    window.history.replaceState(null, '', '/admin/users/private-user?token=private#private');
    const error = new TypeError('private message');
    error.stack = `private\n    at fn (${location.origin}/assets/AdminPage-private.js?key=private:47:2)`;
    const queryKey = ['users', { filter: 'private' }];
    const load = vi.fn(async () => {
      window.history.replaceState(null, '', '/home');
      client.setQueryData(queryKey, 'private');
      throw error;
    });
    await expect(
      client.fetchQuery({ queryKey, queryFn: load, retry: 1, retryDelay: 0 }),
    ).rejects.toBe(error);
    expect(load).toHaveBeenCalledTimes(2);
    expect(observe).toHaveBeenCalledTimes(1);
    expect(observe).toHaveBeenCalledWith(
      expect.objectContaining({
        application: 'ADMIN',
        code: 'CLIENT_RUNTIME_ERROR',
        operation: 'query_load',
        route: '/admin/users/:id',
      }),
      expect.objectContaining({
        page: '/admin/users/:id',
        errorType: 'TypeError',
        script: 'AdminPage.js',
        line: 47,
        column: 2,
        durationMs: expect.any(Number),
      }),
    );
    expect(JSON.stringify(observe.mock.calls)).not.toContain('private');
  });

  it('keeps mutation rejection and recovery unchanged, without inspecting mutation input', async () => {
    const error = new Error('private');
    const onError = vi.fn();
    const save = client.getMutationCache().build(client, {
      mutationKey: ['private'],
      mutationFn: async (_input: string) => {
        throw error;
      },
      onError,
    });
    await expect(save.execute('private')).rejects.toBe(error);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(observe).toHaveBeenCalledWith(
      expect.objectContaining({ application: 'SEEKER', operation: 'mutation_execute' }),
      expect.objectContaining({ page: '/home' }),
    );
    expect(JSON.stringify(observe.mock.calls)).not.toContain('private');
  });

  it('keeps manual action errors scoped to the initiator and drops them after logout or detach', () => {
    window.history.replaceState(null, '', '/provider/onboarding/PORTFOLIO');
    const report = watchClientAction();
    report(new SyntaxError('private'));
    expect(observe).toHaveBeenCalledWith(
      expect.objectContaining({
        application: 'PROVIDER',
        operation: 'client_action',
        onboardingStep: 'PORTFOLIO',
      }),
      expect.objectContaining({ errorType: 'SyntaxError' }),
    );
    recordLocalLogout();
    recordVerifiedLogin();
    report(new Error());
    detach();
    watchClientAction()(new Error());
    expect(observe).toHaveBeenCalledTimes(1);
  });

  it('ignores removed work, monitor reads, cancellation and already reported transport errors', async () => {
    const pending = client.getMutationCache().build(client, {
      mutationFn: async () => {
        client.clear();
        throw new Error();
      },
    });
    await expect(pending.execute(undefined)).rejects.toThrow();
    await expect(
      client.fetchQuery({
        queryKey: ['technical', 'stats'],
        queryFn: () => Promise.reject(new Error()),
      }),
    ).rejects.toThrow();
    const report = watchClientAction();
    for (const error of [
      new CancelledError(),
      new CanceledError(),
      new AxiosError('private', 'ERR_NETWORK'),
      new DOMException('private', 'AbortError'),
      Object.assign(new Error(), { name: 'PortfolioUploadError' }),
      Object.assign(new Error(), { name: 'AvatarUploadError' }),
      Object.assign(new Error(), { name: 'MediaUploadError' }),
      Object.defineProperty(new Error(), 'name', {
        get() {
          throw new Error();
        },
      }),
    ])
      report(error);
    expect(observe).not.toHaveBeenCalled();
  });

  it('preserves local recovery, skipping disposed work and tolerating observer failures', () => {
    const recover = vi.fn();
    const failure = new Error('private');
    let active = true;
    const fail = onActionFailure(() => active, recover);
    observe.mockImplementationOnce(() => {
      throw new Error('subscriber failed');
    });
    fail(failure);
    active = false;
    fail(failure);
    expect(observe).toHaveBeenCalledTimes(1);
    expect(recover).toHaveBeenCalledTimes(1);
    expect(recover).toHaveBeenCalledWith(failure);
  });

  it('reports overlapping provider pages without item IDs or changing server order', () => {
    window.history.replaceState(null, '', '/provider');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const first = { id: 'private-item' };
    const other = { id: 'private-other' };
    expect(flattenProviderPages([{ items: [first] }, { items: [first, other] }], 'bids')).toEqual([
      first,
      other,
    ]);
    expect(observe).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'pagination_overlap', route: '/v1/provider/bids' }),
      expect.objectContaining({ page: '/provider' }),
    );
    expect(JSON.stringify(observe.mock.calls)).not.toContain('private');
  });
});
