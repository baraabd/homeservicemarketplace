import { toast } from 'sonner';
import type { QueryClient } from '@tanstack/react-query';
import { invalidateAuthRequests } from './auth-session-boundary';
import { isAuthConfigurationQuery } from './auth-policy-query';
import { closeRealtimeSocket } from './realtime/socket-session';

/** Discard private state without cancelling the session read that verified a new owner. */
export function clearPreviousAccountData(client: QueryClient): void {
  invalidateAuthRequests();
  // Drop the authenticated transport before any pending cache cleanup can yield.
  closeRealtimeSocket();
  toast.dismiss();
  // Removing a query also cancels its pending read. Keep the public policy
  // and mounted identity observer, including its current verification request.
  client.removeQueries({
    predicate: ({ queryKey }) =>
      !isAuthConfigurationQuery(queryKey) &&
      !(queryKey.length === 2 && queryKey[0] === 'auth' && queryKey[1] === 'me'),
  });
  // Clearing mutation data cannot undo a server write. The API scope above
  // prevents late responses from being accepted under the next identity.
  client.getMutationCache().clear();
}

/** Cancel before clearing: an earlier /me response must not restore a session. */
export async function clearAuthSession(client: QueryClient): Promise<void> {
  const identity = ['auth', 'me'] as const;
  const cancelled = client.cancelQueries({ queryKey: identity, exact: true });
  clearPreviousAccountData(client);
  client.setQueryData(identity, null);
  await cancelled;
}
