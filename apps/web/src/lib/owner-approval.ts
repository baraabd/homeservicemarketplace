import { AxiosHeaders, CanceledError } from 'axios';
import type { AxiosInstance, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { authRequestScope, isLocallySignedOut } from './auth-session-boundary';

export const OWNER_KEYS_PATH = '/v1/admin/passkeys';
export const APPROVAL_HEADER = 'X-Owner-Approval';
const verifyPath = OWNER_KEYS_PATH + '/verify';

export interface OwnerRequest extends InternalAxiosRequestConfig {
  _authScope?: string;
  _csrfAtDispatch?: string;
  _ownerApproved?: boolean;
}

export type ApprovalPrompt =
  | { kind: 'setup' }
  | {
      kind: 'confirm';
      action: string;
      options: PublicKeyCredentialRequestOptionsJSON;
      verify: (response: AuthenticationResponseJSON) => Promise<string>;
    };

type Presenter = (prompt: ApprovalPrompt, signal?: OwnerRequest['signal']) => Promise<string>;
let present: Presenter | undefined;

// Only a live, verified owner session mounts the prompt. No proof or challenge
// is written to the query cache, URL, history, localStorage or an event bus.
export function connectOwnerPrompt(handler: Presenter) {
  present = handler;
  return () => {
    if (present === handler) present = undefined;
  };
}

export class ApprovalCancelled extends CanceledError<unknown> {
  constructor() {
    super('Owner confirmation was not completed');
  }
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length < 2048;
}

// Permit static Nest route templates only. Keep actual IDs and query values
// off screen and never label a request as a different operation.
function matchesAction(action: unknown, request: OwnerRequest, path: string): action is string {
  if (!nonempty(action) || !action.startsWith(request.method?.toUpperCase() + ' /v1/'))
    return false;
  const route = action.slice(action.indexOf('/') + 1).split('/');
  const parts = path.slice(1).replace(/\/$/u, '').split('/');
  return (
    route.length === parts.length &&
    route.every((segment, i) =>
      /^:[a-zA-Z]\w*$/u.test(segment)
        ? !!parts[i]
        : /^[a-zA-Z0-9._-]+$/u.test(segment) && segment === parts[i],
    )
  );
}

export function handleOwnerApproval(
  api: AxiosInstance,
  base: string,
  csrf: () => string | undefined,
  response: AxiosResponse,
): Promise<AxiosResponse> | undefined {
  const request = response.config as OwnerRequest;
  const error = response.data?.error;
  const setup = response.status === 403 && error?.code === 'OWNER_PASSKEY_SETUP_REQUIRED';
  if (!setup && !(response.status === 409 && error?.code === 'OWNER_PASSKEY_REQUIRED')) return;
  if (
    !present ||
    request._ownerApproved ||
    request.withCredentials !== true ||
    request.baseURL !== base ||
    !request.url?.startsWith('/v1/') ||
    !['post', 'patch', 'put', 'delete'].includes(request.method ?? '') ||
    (request.data != null &&
      (typeof request.data !== 'string' ||
        !/^application\/json(?:;|$)/iu.test(String(request.headers.getContentType()))))
  )
    return;
  const target = new URL(request.url, base);
  const finalURL = response.request?.responseURL;
  if (
    target.origin !== new URL(base).origin ||
    !target.pathname.startsWith('/v1/') ||
    target.pathname === verifyPath ||
    target.pathname === OWNER_KEYS_PATH + '/register/verify' ||
    (finalURL && new URL(finalURL, base).origin !== target.origin)
  )
    return;

  const prompt = present;
  const location = window.location.href;
  function checkSession() {
    if (
      present !== prompt ||
      request.signal?.aborted ||
      location !== window.location.href ||
      isLocallySignedOut() ||
      request._authScope !== authRequestScope() ||
      !request._csrfAtDispatch ||
      request._csrfAtDispatch !== csrf()
    )
      throw new ApprovalCancelled();
  }
  checkSession();
  if (setup) {
    return prompt({ kind: 'setup' }, request.signal).then(() => {
      throw new ApprovalCancelled();
    });
  }

  const { challengeId, options, action } = error.details ?? {};
  if (
    !nonempty(challengeId) ||
    !nonempty(options?.challenge) ||
    options.userVerification !== 'required' ||
    !matchesAction(action, request, target.pathname)
  )
    throw new ApprovalCancelled();

  return prompt(
    {
      kind: 'confirm',
      options,
      action,
      async verify(assertion) {
        checkSession();
        const { data } = await api.post<{ approval: string }>(
          verifyPath,
          { challengeId, response: assertion },
          { timeout: 15_000, signal: request.signal },
        );
        checkSession();
        if (!nonempty(data?.approval)) throw new ApprovalCancelled();
        return data.approval;
      },
    },
    request.signal,
  ).then((approval) => {
    checkSession();
    if (!nonempty(approval)) throw new ApprovalCancelled();
    const headers = new AxiosHeaders(request.headers);
    headers.set(APPROVAL_HEADER, approval);
    // Keep the already serialized JSON bytes. Never rerun a caller's transformer,
    // start a second ceremony or refresh / replay a request with a spent proof.
    const approved: OwnerRequest = {
      ...request,
      headers,
      _ownerApproved: true,
      transformRequest: (data) => data,
    };
    return api(approved);
  });
}
