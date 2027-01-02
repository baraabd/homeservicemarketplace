import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/browser';
import { api } from '../../../lib/api';
import { invalidateAuthRequests } from '../../../lib/auth-session-boundary';
import { ApprovalCancelled } from '../../../lib/owner-approval';
import { LanguageProvider } from '../../i18n/LanguageContext';
import OwnerApprovalDialog from './OwnerApprovalDialog';
import { OwnerPasskeys } from './OwnerPasskeys';

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: vi.fn(),
  startRegistration: vi.fn(),
  startAuthentication: vi.fn(),
  WebAuthnAbortService: { cancelCeremony: vi.fn() },
}));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => ({ logout: vi.fn() }) }));
const path = '/v1/admin/passkeys';
const action = '/v1/admin/team/invite';
const challenge = {
  error: {
    code: 'OWNER_PASSKEY_REQUIRED',
    details: {
      action: 'POST ' + action,
      challengeId: 'confirmation',
      options: { challenge: 'authentication', userVerification: 'required' },
    },
  },
};
const issued = {
  challengeId: 'registration',
  options: { challenge: 'creation', authenticatorSelection: { userVerification: 'required' } },
};
const credential = { id: 'my-credential' };
const empty = { required: true, canRegisterFirst: true, keys: [] };
let mock: MockAdapter;
beforeEach(() => {
  localStorage.setItem('hsm.lang', 'en');
  document.documentElement.lang = 'en';
  document.cookie = 'hsm_csrf=synthetic; Path=/';
  vi.stubGlobal('isSecureContext', true);
  vi.mocked(browserSupportsWebAuthn).mockReturnValue(true);
  vi.mocked(startRegistration).mockResolvedValue(credential as RegistrationResponseJSON);
  vi.mocked(startAuthentication).mockResolvedValue(credential as AuthenticationResponseJSON);
  mock = new MockAdapter(api);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mock.restore();
  document.cookie = 'hsm_csrf=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT';
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function show() {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <LanguageProvider>
          <OwnerPasskeys id="owner" />
        </LanguageProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('owner passkey management', () => {
  it('creates a key only on a fresh user gesture, refreshes the list and protects the last key', async () => {
    mock.onGet(path).replyOnce(200, empty);
    mock.onGet(path).reply(200, {
      ...empty,
      keys: [
        { id: 'key-1', name: 'جهاز العمل', createdAt: '2026-03-04T08:10:00Z', lastUsedAt: null },
      ],
    });
    mock.onPost(path + '/register/options').reply(200, issued);
    mock.onPost(path + '/register/verify').reply(200, { ok: true });
    show();
    const input = await screen.findByLabelText('Passkey name');
    fireEvent.change(input, { target: { value: '<invalid>' } });
    expect(screen.getByText('Add passkey')).toBeDisabled();
    fireEvent.change(input, { target: { value: ' جهاز العمل ' } });
    fireEvent.click(screen.getByText('Add passkey'));
    const create = await screen.findByText('Create passkey');
    expect(startRegistration).not.toHaveBeenCalled();
    expect(JSON.parse(mock.history.post[0]!.data)).toEqual({ name: 'جهاز العمل' });
    fireEvent.click(create);
    expect(await screen.findByRole('button', { name: 'Remove جهاز العمل' })).toBeDisabled();
    expect(startRegistration).toHaveBeenCalledWith({ optionsJSON: issued.options });
    expect(JSON.parse(mock.history.post[1]!.data)).toEqual({
      challengeId: 'registration',
      response: credential,
    });
  });

  async function prepareKey() {
    mock.onGet(path).reply(200, empty);
    mock.onPost(path + '/register/options').reply(200, issued);
    show();
    fireEvent.change(await screen.findByLabelText('Passkey name'), { target: { value: 'Laptop' } });
    fireEvent.click(screen.getByText('Add passkey'));
    return screen.findByText('Create passkey');
  }

  it('keeps cancel available while the device is waiting and ignores a late credential', async () => {
    const device = Promise.withResolvers<RegistrationResponseJSON>();
    vi.mocked(startRegistration).mockReturnValueOnce(device.promise);
    fireEvent.click(await prepareKey());
    expect(screen.getByRole('status')).toHaveTextContent('Confirm on your device');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
    expect(WebAuthnAbortService.cancelCeremony).toHaveBeenCalledOnce();
    expect(screen.getByLabelText('Passkey name')).toHaveValue('Laptop');
    expect(screen.getByText('Add passkey')).toBeEnabled();
    await act(async () => device.resolve(credential as RegistrationResponseJSON));
    expect(mock.history.post.map((request) => request.url)).toEqual([path + '/register/options']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('expires a nonresponsive device even if it ignores abort, including time spent reviewing', async () => {
    const device = Promise.withResolvers<RegistrationResponseJSON>();
    vi.mocked(startRegistration).mockReturnValueOnce(device.promise);
    const create = await prepareKey();
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 115_000);
    fireEvent.click(create);
    expect(screen.getByRole('status')).toHaveTextContent('Confirm on your device');
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(WebAuthnAbortService.cancelCeremony).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert')).toHaveTextContent('confirmation expired');
    expect(screen.getByText('Add passkey')).toBeEnabled();
    await act(async () => device.reject(new Error('late device error')));
    expect(mock.history.post).toHaveLength(1);
  });

  it('does not open a stale prompt after the computer wakes up', async () => {
    const create = await prepareKey();
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 121_000);
    await act(async () => fireEvent.click(create));
    expect(screen.getByRole('alert')).toHaveTextContent('confirmation expired');
    expect(startRegistration).not.toHaveBeenCalled();
    expect(mock.history.post).toHaveLength(1);
  });

  it('does not offer to cancel a verification already submitted to the server', async () => {
    const saving = Promise.withResolvers<[number, { ok: boolean }]>();
    mock.onPost(path + '/register/verify').reply(() => saving.promise);
    fireEvent.click(await prepareKey());
    expect(await screen.findByText(/Verifying and saving/)).toBeVisible();
    expect(screen.queryByText('Cancel request')).toBeNull();
    expect(screen.queryByText('Create passkey')).toBeNull();
    await act(async () => saving.resolve([200, { ok: true }]));
    expect(await screen.findByText(/Passkey added/)).toBeVisible();
    expect(mock.history.post).toHaveLength(2);
  });

  it.each([
    ['NotAllowedError', 'Your device did not confirm'],
    ['NotSupportedError', 'Check your screen lock'],
    ['ConstraintError', 'Check your screen lock'],
    ['SecurityError', 'Open the secure site directly'],
  ])('recovers from %s without exposing device error details', async (name, copy) => {
    vi.mocked(startRegistration).mockRejectedValueOnce(new DOMException('private data', name));
    fireEvent.click(await prepareKey());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(copy);
    expect(alert).not.toHaveTextContent('private data');
    expect(screen.getByText('Add passkey')).toBeEnabled();
    expect(mock.history.post).toHaveLength(1);
  });

  it('requires a new sign-in when OTP verification is stale', async () => {
    mock.onGet(path).reply(200, { ...empty, canRegisterFirst: false });
    show();
    expect(await screen.findByText('Sign out to verify again')).toBeVisible();
    expect(screen.queryByText('Add passkey')).toBeNull();
  });

  it('does not offer registration without a secure, supported browser', async () => {
    vi.mocked(browserSupportsWebAuthn).mockReturnValue(false);
    mock.onGet(path).reply(200, empty);
    show();
    expect(await screen.findByText(/browser that supports passkeys/)).toBeVisible();
    expect(screen.queryByLabelText('Passkey name')).toBeNull();
  });

  it('discards a pending enrollment when the session changes', async () => {
    mock.onGet(path).reply(200, empty);
    mock.onPost(path + '/register/options').reply(200, issued);
    show();
    fireEvent.change(await screen.findByLabelText('Passkey name'), { target: { value: 'Tablet' } });
    fireEvent.click(screen.getByText('Add passkey'));
    const create = await screen.findByText('Create passkey');
    invalidateAuthRequests();
    fireEvent.click(create);
    expect(await screen.findByRole('alert')).toHaveTextContent('Verification stopped');
    expect(startRegistration).not.toHaveBeenCalled();
    expect(mock.history.post).toHaveLength(1);
  });
});

describe('single-use owner confirmation through the shared Axios client', () => {
  it.each([true, false])(
    'retries only the exact accepted request (custom validateStatus %s)',
    async (acceptErrors) => {
      render(<OwnerApprovalDialog />);
      const serialize = vi.fn(() => '{"value": "serialized once"}');
      let proof: unknown;
      mock.onPost(action).replyOnce(409, challenge);
      mock.onPost(path + '/verify').reply(200, { approval: 'one-use' });
      mock.onPost(action).reply((config) => {
        proof = config.headers?.['X-Owner-Approval'];
        return [201, { ok: true }];
      });
      const result = api.post(
        action,
        { value: 'original' },
        {
          transformRequest: serialize,
          headers: { 'Content-Type': 'application/json' },
          ...(acceptErrors ? { validateStatus: () => true } : {}),
        },
      );
      expect(await screen.findByRole('dialog')).toHaveTextContent('Invite an employee');
      expect(startAuthentication).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('Verify with passkey'));
      const response = await result;
      expect(response.status).toBe(201);
      expect(proof).toBe('one-use');
      expect(response.config.headers.has('X-Owner-Approval')).toBe(false);
      expect(startAuthentication).toHaveBeenCalledWith({
        optionsJSON: challenge.error.details.options,
      });
      expect(mock.history.post.map((c) => c.url)).toEqual([action, path + '/verify', action]);
      expect(JSON.parse(mock.history.post[1]!.data)).toEqual({
        challengeId: 'confirmation',
        response: credential,
      });
      expect(mock.history.post[2]!.data).toBe(mock.history.post[0]!.data);
      expect(serialize).toHaveBeenCalledTimes(1);
    },
  );

  it('points to setup and stops the blocked request without prompting for an assertion', async () => {
    render(<OwnerApprovalDialog />);
    mock.onPost(action).reply(403, { error: { code: 'OWNER_PASSKEY_SETUP_REQUIRED' } });
    const result = api.post(action, {}).catch((error) => error);
    expect(await screen.findByRole('link', { name: 'Set up passkey' })).toHaveAttribute(
      'href',
      '/admin/team#owner-passkeys',
    );
    fireEvent.click(screen.getByText('Cancel'));
    expect(await result).toBeInstanceOf(ApprovalCancelled);
    expect(mock.history.post).toHaveLength(1);
    expect(startAuthentication).not.toHaveBeenCalled();
  });

  it('does not queue a second approval or replay a cancelled one', async () => {
    render(<OwnerApprovalDialog />);
    mock.onPost(action).reply(409, challenge);
    const first = api.post(action, { id: 1 }).catch((error) => error);
    await screen.findByRole('dialog');
    await expect(api.post(action, { id: 2 })).rejects.toBeInstanceOf(ApprovalCancelled);
    fireEvent.click(screen.getByText('Cancel'));
    expect(await first).toBeInstanceOf(ApprovalCancelled);
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(mock.history.post).toHaveLength(2);
  });

  it('discards a proof if the session changed while waiting for verification', async () => {
    render(<OwnerApprovalDialog />);
    mock.onPost(action).reply(409, challenge);
    mock.onPost(path + '/verify').reply(() => {
      document.cookie = 'hsm_csrf=rotated; Path=/';
      return [200, { approval: 'discard' }];
    });
    const result = api.post(action, {}).catch((error) => error);
    fireEvent.click(await screen.findByText('Verify with passkey'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Verification stopped');
    fireEvent.click(screen.getByText('Close'));
    expect(await result).toBeInstanceOf(ApprovalCancelled);
    expect(mock.history.post).toHaveLength(2);
  });

  it.each([401, 409])('never repeats a spent approval after a %s response', async (status) => {
    render(<OwnerApprovalDialog />);
    mock.onPost(action).replyOnce(409, challenge);
    mock.onPost(path + '/verify').reply(200, { approval: 'once' });
    mock.onPost(action).reply(status, challenge);
    const result = api.post(action, {}).catch((error) => error);
    fireEvent.click(await screen.findByText('Verify with passkey'));
    expect((await result).response.status).toBe(status);
    expect(mock.history.post.map((c) => c.url)).toEqual([action, path + '/verify', action]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('uses the server template for a dynamic target and never displays the ID or query', async () => {
    render(<OwnerApprovalDialog />);
    const details = { ...challenge.error.details, action: 'POST /v1/admin/team/:id' };
    mock.onAny().reply(409, { error: { ...challenge.error, details } });
    const result = api
      .post('/v1/admin/team/private-target?param=private-value', {})
      .catch((error) => error);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Change an employee’s access');
    expect(dialog).not.toHaveTextContent('private');
    fireEvent.click(screen.getByText('Cancel'));
    expect(await result).toBeInstanceOf(ApprovalCancelled);
  });

  it('refuses mismatched action labels and challenges without user verification', async () => {
    render(<OwnerApprovalDialog />);
    mock.onPost(action).replyOnce(409, {
      error: {
        ...challenge.error,
        details: {
          ...challenge.error.details,
          action: 'POST /v1/admin/passkeys/register/options',
        },
      },
    });
    mock.onPost(action).replyOnce(409, {
      error: {
        ...challenge.error,
        details: {
          ...challenge.error.details,
          options: { challenge: 'authentication', userVerification: 'preferred' },
        },
      },
    });
    await expect(api.post(action, {})).rejects.toBeInstanceOf(ApprovalCancelled);
    await expect(api.post(action, {})).rejects.toBeInstanceOf(ApprovalCancelled);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not retry after a refused verification or expose the server message', async () => {
    render(<OwnerApprovalDialog />);
    mock.onPost(action).reply(409, challenge);
    mock
      .onPost(path + '/verify')
      .reply(403, { error: { code: 'OWNER_PASSKEY_INVALID', message: 'private' } });
    const result = api.post(action, {}).catch((error) => error);
    fireEvent.click(await screen.findByText('Verify with passkey'));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be verified');
    expect(screen.queryByText(/private/)).toBeNull();
    fireEvent.click(screen.getByText('Close'));
    expect(await result).toBeInstanceOf(ApprovalCancelled);
    expect(mock.history.post).toHaveLength(2);
  });

  it('ignores an untrusted destination, non-JSON data, reads, and errors outside a live owner session', async () => {
    mock.onAny().reply(409, challenge);
    const rejected = { response: { status: 409 } };
    await expect(api.post(action, {})).rejects.toMatchObject(rejected);
    render(<OwnerApprovalDialog />);
    await expect(api.post(action, {}, { baseURL: 'https://other.invalid' })).rejects.toMatchObject(
      rejected,
    );
    await expect(api.post('https://other.invalid' + action, {})).rejects.toMatchObject(rejected);
    await expect(api.post(action, {}, { withCredentials: false })).rejects.toMatchObject(rejected);
    await expect(api.get(action)).rejects.toMatchObject(rejected);
    await expect(api.post(action, 'untrusted=body')).rejects.toMatchObject(rejected);
    await expect(api.post(action, new FormData())).rejects.toMatchObject(rejected);
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
