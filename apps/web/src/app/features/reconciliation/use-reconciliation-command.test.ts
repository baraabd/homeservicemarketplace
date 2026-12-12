import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useReconciliationCommand } from './use-reconciliation-command';

afterEach(cleanup);
describe('reconciliation command identity and uncertain outcomes', () => {
  it('retries the exact immutable request only after an explicit user action', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('transport interrupted'))
      .mockResolvedValueOnce({ accepted: true });
    const { result } = renderHook(() => useReconciliationCommand('maker-one', send));
    const request = { idempotencyKey: 'same-request-identifier', reason: 'CHECKED' };
    await act(async () => {
      await result.current.submit(request);
    });
    request.reason = 'MUTATED_OUTSIDE';
    expect(result.current.ambiguous).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => {
      await result.current.submit({ idempotencyKey: 'replacement-not-allowed', reason: 'NEW' });
    });
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => {
      await result.current.retry();
    });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][0]).toEqual(send.mock.calls[1][0]);
    expect(send.mock.calls[1][0]).toEqual({
      idempotencyKey: 'same-request-identifier',
      reason: 'CHECKED',
    });
    expect(result.current.status).toBe('succeeded');
  });
  it('prevents double submission and ignores a late result after actor change', async () => {
    let finish!: (value: string) => void;
    const send = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    const confirmed = vi.fn();
    const { result, rerender } = renderHook(
      ({ actor }) => useReconciliationCommand(actor, send, confirmed),
      { initialProps: { actor: 'maker-one' } },
    );
    act(() => {
      void result.current.submit({ key: 'one' });
      void result.current.submit({ key: 'two' });
    });
    expect(send).toHaveBeenCalledTimes(1);
    rerender({ actor: 'maker-two' });
    expect(result.current.request).toBeNull();
    await act(async () => {
      finish('private response for first maker');
    });
    expect(result.current.response).toBeNull();
    expect(confirmed).not.toHaveBeenCalled();
  });
  it('treats a revision conflict as a rejected request rather than transport uncertainty', async () => {
    const send = vi.fn().mockRejectedValue({ response: { status: 409 } });
    const { result } = renderHook(() => useReconciliationCommand('maker', send));
    await act(async () => {
      await result.current.submit({ key: 'unchanged' });
    });
    expect(result.current.ambiguous).toBe(false);
    expect(result.current.errorStatus).toBe(409);
    await act(async () => {
      await result.current.retry();
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('propagates a fresh permission denial without preserving a successful result', async () => {
    const denied = vi.fn();
    const send = vi.fn().mockRejectedValue({ response: { status: 403 } });
    const { result } = renderHook(() => useReconciliationCommand('maker', send, undefined, denied));
    await act(async () => {
      await result.current.submit({ key: 'one' });
    });
    await waitFor(() => expect(denied).toHaveBeenCalledTimes(1));
    expect(result.current.response).toBeNull();
  });
});
