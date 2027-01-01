import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DEFAULT_AUTH_OTP_CHANNEL } from '@homeservicemarketplace/contracts';
import { getAuthConfiguration, type OtpChannel } from '../../../lib/auth-channel';
import type { AuthConfigurationState } from './AuthChannelNotice';
import { AUTH_CONFIG_QUERY_KEY } from '../../../lib/auth-policy-query';

/** Show the default form immediately; only confirmed policy enables new requests. */
export function AuthConfigurationGate({
  children,
  initialChoice,
}: {
  initialChoice?: OtpChannel;
  children: (
    channel: OtpChannel,
    whatsappAvailable: boolean,
    configuration: AuthConfigurationState,
  ) => ReactNode;
}) {
  const [choice, setChoice] = useState<OtpChannel>();
  const query = useQuery({
    queryKey: AUTH_CONFIG_QUERY_KEY,
    queryFn: getAuthConfiguration,
    staleTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });
  const [confirmedAfterMount, setConfirmedAfterMount] = useState(false);
  // A cached policy may predate an admin change. Confirm it once per visit,
  // then retain the mounted form and its draft through background refetches.
  if (!confirmedAfterMount && query.isFetchedAfterMount && query.isSuccess) {
    // A previous form can pass an explicit preference, never delivery authority.
    // Re-check availability before honoring it, even after history restoration.
    if (
      initialChoice === 'email' ||
      (initialChoice === 'whatsapp' && query.data.whatsappAvailable)
    ) {
      setChoice(initialChoice);
    }
    setConfirmedAfterMount(true);
  }
  const confirmed = confirmedAfterMount ? query.data : undefined;
  const retry = () => void query.refetch({ cancelRefetch: false });
  const configuration: AuthConfigurationState = confirmed
    ? {
        status: 'ready',
        choice,
        choose: setChoice,
        ...(query.isRefetchError && {
          connectionError: { retry, retrying: query.isFetching },
        }),
      }
    : {
        status: query.isPending || query.isFetching ? 'pending' : 'error',
        retry,
      };
  return children(
    choice ?? confirmed?.otpChannel ?? DEFAULT_AUTH_OTP_CHANNEL,
    confirmed?.whatsappAvailable ?? false,
    configuration,
  );
}
