import type { DeleteAccountRequest } from '@homeservicemarketplace/contracts';
import { deleteDraft } from '../app/features/guest-request/draft';
import { api, DELETE_ACCOUNT_PATH } from './api';
import { authRequestScope, recordSessionEnded } from './auth-session-boundary';
import { withAuthCookieLock } from './auth-cookie-lock';

export async function deleteAccount(input: DeleteAccountRequest): Promise<void> {
  await withAuthCookieLock(authRequestScope(), async () => {
    // A destructive command cannot be replayed after refresh or while offline.
    await api.delete(DELETE_ACCOUNT_PATH, {
      data: input,
      timeout: 15_000,
      validateStatus: (status) => status === 204,
    });
    recordSessionEnded();
    window.dispatchEvent(new Event('auth:credentials-reset'));
    void deleteDraft().catch(() => undefined);
  });
}
