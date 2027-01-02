import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  startAuthentication,
  WebAuthnAbortService,
  type AuthenticationResponseJSON,
} from '@simplewebauthn/browser';
import { ApprovalCancelled, connectOwnerPrompt } from '../../../lib/owner-approval';
import OwnerApprovalDialog from './OwnerApprovalDialog';

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: vi.fn(),
  WebAuthnAbortService: { cancelCeremony: vi.fn() },
}));
vi.mock('../../../lib/owner-approval', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/owner-approval')>()),
  connectOwnerPrompt: vi.fn(() => () => {}),
}));

function delayed<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const credential = { id: 'device' } as AuthenticationResponseJSON;

function review(signal?: AbortSignal) {
  const present = vi.mocked(connectOwnerPrompt).mock.calls[0]![0];
  const verification = delayed<string>();
  const verify = vi.fn(() => verification.promise);
  let result!: Promise<unknown>;
  act(() => {
    result = present(
      {
        kind: 'confirm',
        action: 'POST /v1/admin/team/invite',
        options: { challenge: 'test', userVerification: 'required', timeout: 1_000 },
        verify,
      },
      signal,
    ).catch((error) => error);
  });
  return { result, verify, verification };
}

describe('owner approval on the device', () => {
  beforeEach(() => {
    vi.stubGlobal('isSecureContext', true);
    document.documentElement.lang = 'en';
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    document.documentElement.lang = 'en';
    vi.useRealTimers();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('explains who approves, distinguishes the prompt from the server, and discards a late approval', async () => {
    document.documentElement.lang = 'ar';
    const device = delayed<AuthenticationResponseJSON>();
    vi.mocked(startAuthentication).mockReturnValueOnce(device.promise);
    render(<OwnerApprovalDialog />);
    const { verify, verification, result } = review();
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('أنت من يؤكّد');
    fireEvent.click(screen.getByRole('button', { name: 'التحقق بمفتاح المرور' }));
    expect(status).toHaveTextContent('نافذة الأمان على جهازك');
    expect(status).toHaveTextContent('إذا لم تظهر النافذة');
    expect(verify).not.toHaveBeenCalled();
    await act(async () => device.resolve(credential));
    expect(status).toHaveTextContent('يتحقّق الخادم');
    expect(verify).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    await act(async () => verification.resolve('stale'));
    expect(await result).toBeInstanceOf(ApprovalCancelled);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(WebAuthnAbortService.cancelCeremony).not.toHaveBeenCalled();
  });

  it('counts time spent reviewing against the device timeout, and starts over with a fresh request', async () => {
    const device = delayed<AuthenticationResponseJSON>();
    vi.mocked(startAuthentication).mockReturnValueOnce(device.promise);
    render(<OwnerApprovalDialog />);
    const first = review();
    await act(async () => vi.advanceTimersByTimeAsync(800));
    fireEvent.click(screen.getByRole('button', { name: 'Verify with passkey' }));
    expect(screen.getByRole('status')).toHaveTextContent('security prompt on your device');
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(WebAuthnAbortService.cancelCeremony).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert')).toHaveTextContent('confirmation expired');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await first.result).toBeInstanceOf(ApprovalCancelled);

    const next = review();
    await act(async () => device.resolve(credential));
    expect(first.verify).not.toHaveBeenCalled();
    expect(next.verify).not.toHaveBeenCalled();
    vi.mocked(startAuthentication).mockResolvedValueOnce(credential);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Verify with passkey' }));
    });
    expect(screen.getByRole('status')).toHaveTextContent('server is checking');
    await act(async () => next.verification.resolve('current'));
    expect(await next.result).toBe('current');
    expect(next.verify).toHaveBeenCalledOnce();
  });

  it('expires an untouched challenge without asking the device to sign', async () => {
    render(<OwnerApprovalDialog />);
    const { result } = review();
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(screen.getByRole('alert')).toHaveTextContent('confirmation expired');
    expect(screen.queryByRole('button', { name: 'Verify with passkey' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await result).toBeInstanceOf(ApprovalCancelled);
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(WebAuthnAbortService.cancelCeremony).not.toHaveBeenCalled();
  });

  it.each(['cancel', 'abort', 'pagehide', 'popstate', 'hashchange', 'unmount'])(
    'stops the active prompt on %s and ignores its late device response',
    async (reason) => {
      const device = delayed<AuthenticationResponseJSON>();
      const caller = new AbortController();
      vi.mocked(startAuthentication).mockReturnValueOnce(device.promise);
      const view = render(<OwnerApprovalDialog />);
      const { result, verify } = review(caller.signal);
      fireEvent.click(screen.getByRole('button', { name: 'Verify with passkey' }));
      act(() => {
        if (reason === 'abort') caller.abort();
        else if (reason === 'unmount') view.unmount();
        else if (reason === 'cancel')
          fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        else window.dispatchEvent(new Event(reason));
      });
      expect(await result).toBeInstanceOf(ApprovalCancelled);
      await act(async () => device.resolve(credential));
      expect(WebAuthnAbortService.cancelCeremony).toHaveBeenCalledOnce();
      expect(verify).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );
});
