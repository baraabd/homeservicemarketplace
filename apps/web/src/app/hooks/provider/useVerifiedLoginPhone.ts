import { useCallback, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { MeResponse } from '@homeservicemarketplace/contracts';

/** Observe the account already authenticated by AuthProvider, without issuing
 * another /me request or deriving identity from an editable provider contact. */
export function useVerifiedLoginPhone(): string | null {
  const client = useQueryClient();
  const subscribe = useCallback(
    (onChange: () => void) => client.getQueryCache().subscribe(onChange),
    [client],
  );
  const getSnapshot = useCallback(() => {
    const user = client.getQueryData<MeResponse | null>(['auth', 'me']);
    return user?.phoneNumber && user.phoneVerifiedAt ? user.phoneNumber : null;
  }, [client]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
