import type {
  AuthOtpChannel,
  MeResponse,
  OtpChallengeResponse,
} from '@homeservicemarketplace/contracts';
import type { QueryClient } from '@tanstack/react-query';
import { checkedChallenge } from './otp-challenge';
import { api } from './api';

const CONTACT_PATHS = { email: '/v1/auth/email', whatsapp: '/v1/auth/phone' } as const;

export async function requestContactVerification(channel: AuthOtpChannel, contact: string) {
  const { data } = await api.post<OtpChallengeResponse>(`${CONTACT_PATHS[channel]}/challenge`, {
    ...(channel === 'email' ? { email: contact } : { phoneNumber: contact }),
  });
  return checkedChallenge(data, channel);
}

export async function verifyContact(
  channel: AuthOtpChannel,
  challengeId: string,
  code: string,
): Promise<void> {
  await api.post(`${CONTACT_PATHS[channel]}/verify`, { challengeId, code });
}

/** Confirm fresh ownership before presenting a newly linked sign-in method as ready. */
export async function refreshVerifiedContact(
  client: QueryClient,
  accountId: string,
  channel: AuthOtpChannel,
  pendingContact?: string,
): Promise<void> {
  await client.invalidateQueries({ queryKey: ['auth', 'me'], exact: true }, { throwOnError: true });
  const account = client.getQueryData<MeResponse | null>(['auth', 'me']);
  const verified =
    channel === 'whatsapp'
      ? account?.phoneNumber && account.phoneVerifiedAt
      : account?.email && account.emailVerifiedAt;
  const current = channel === 'email' ? account?.email : account?.phoneNumber;
  if (
    !account ||
    account.id !== accountId ||
    !verified ||
    (pendingContact && current?.toLowerCase() !== pendingContact.toLowerCase())
  ) {
    throw new Error('Verified account contact could not be confirmed');
  }
}
