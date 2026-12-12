import { useEffect, useRef } from 'react';
import { useIdentityState } from '../../../lib/use-identity-state';
import { financialErrorStatus } from '../financial-operations/financial-operations.api';

type CommandState<Request, Response> = {
  status: 'idle' | 'pending' | 'succeeded' | 'failed';
  request: Request | null;
  response: Response | null;
  error: unknown;
};

/** A transport failure can follow a committed operation. The retry button must
 * resend this exact immutable request, including its original idempotency key.
 * Identity changes synchronously discard results and abort the old request. */
export function useReconciliationCommand<Request, Response>(
  identity: string,
  send: (request: Request, signal?: AbortSignal) => Promise<Response>,
  onConfirmed?: (response: Response) => void,
  onForbidden?: () => void,
) {
  const [state, setState] = useIdentityState<CommandState<Request, Response>>(identity, {
    status: 'idle',
    request: null,
    response: null,
    error: null,
  });
  const currentIdentity = useRef(identity);
  currentIdentity.current = identity;
  const flight = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      flight.current?.abort();
      flight.current = null;
    },
    [identity],
  );
  const status = financialErrorStatus(state.error);
  const ambiguous = state.status === 'failed' && (status === undefined || status >= 500);
  async function sendExact(request: Request) {
    if (flight.current) return;
    const controller = new AbortController();
    flight.current = controller;
    const snapshot = structuredClone(request);
    const current = () => !controller.signal.aborted && currentIdentity.current === identity;
    setState({ status: 'pending', request: snapshot, response: null, error: null });
    try {
      const response = await send(snapshot, controller.signal);
      if (current()) {
        setState({ status: 'succeeded', request: snapshot, response, error: null });
        onConfirmed?.(response);
      }
      return current() ? response : undefined;
    } catch (error) {
      if (current()) {
        setState({ status: 'failed', request: snapshot, response: null, error });
        if ([401, 403, 404].includes(financialErrorStatus(error) ?? 0)) onForbidden?.();
      }
      return undefined;
    } finally {
      if (flight.current === controller) flight.current = null;
    }
  }
  return {
    ...state,
    errorStatus: status,
    ambiguous,
    locked: state.status === 'pending' || ambiguous,
    submit: (request: Request) => (ambiguous ? Promise.resolve(undefined) : sendExact(request)),
    retry: () =>
      ambiguous && state.request ? sendExact(state.request) : Promise.resolve(undefined),
    clear: () => {
      if (!flight.current && !ambiguous)
        setState({ status: 'idle', request: null, response: null, error: null });
    },
  };
}
