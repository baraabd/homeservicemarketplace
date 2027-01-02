import { Fragment, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DEFAULT_AUTH_OTP_CHANNEL, isAuthChannelAllowed } from '@homeservicemarketplace/contracts';
import { getAuthConfiguration, type OtpChannel } from '../../../lib/auth-channel';
import type { AuthConfigurationState } from './AuthChannelNotice';
import { AUTH_CONFIG_QUERY_KEY } from '../../../lib/auth-policy-query';

interface GateProps {
  initialChoice?: OtpChannel;
  children: (
    channel: OtpChannel,
    whatsappAvailable: boolean,
    configuration: AuthConfigurationState,
  ) => ReactNode;
}

/** A server refusal invalidates both the old proof and any cached permission.
 * Require a new successful policy read, including when a background read fails. */
export function AuthConfigurationGate(props: GateProps) {
  const [attempt, setAttempt] = useState(0);
  return (
    <ConfirmedPolicy
      key={attempt}
      {...props}
      changed={attempt > 0}
      onChannelChanged={() => setAttempt((n) => n + 1)}
    />
  );
}

function ConfirmedPolicy({
  children,
  initialChoice,
  changed,
  onChannelChanged,
}: GateProps & { changed: boolean; onChannelChanged: () => void }) {
  const query = useQuery({
    queryKey: AUTH_CONFIG_QUERY_KEY,
    queryFn: getAuthConfiguration,
    staleTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });
  const [selection, setSelection] = useState<{
    channel?: OtpChannel;
    bound?: OtpChannel;
    revision: number;
  }>({
    revision: 0,
  });
  // Never present a cached method on a new visit. Once confirmed, keep the
  // form and OTP draft through ordinary refetches while its method is allowed.
  const confirmed =
    selection.channel || (query.isFetchedAfterMount && query.isSuccess) ? query.data : undefined;
  const retry = () => void query.refetch({ cancelRefetch: false });
  if (!confirmed) {
    return (
      <Fragment key={selection.revision}>
        {children(DEFAULT_AUTH_OTP_CHANNEL, false, {
          status: query.isPending || query.isFetching ? 'pending' : 'error',
          retry,
        })}
      </Fragment>
    );
  }

  const canSwitch = confirmed.loginMode === 'both' && confirmed.whatsappAvailable;
  const choice = selection.channel ?? initialChoice;
  // A transport outage blocks new messages. An already delivered code still
  // belongs to its original method unless the administrator disabled it.
  const allowedProof =
    selection.bound && isAuthChannelAllowed(confirmed.loginMode, selection.bound)
      ? selection.bound
      : undefined;
  const channel =
    allowedProof ??
    (canSwitch && (choice === 'whatsapp' || choice === 'email') ? choice : confirmed.otpChannel);
  if (selection.channel !== channel || (selection.bound && !allowedProof)) {
    // A forced switch invalidates all challenge state, including in-flight
    // callbacks and progressive sign-up proof. Voluntary switches keep drafts.
    setSelection({ channel, revision: selection.revision + (selection.channel ? 1 : 0) });
  }
  return (
    <Fragment key={selection.revision}>
      {children(channel, confirmed.whatsappAvailable, {
        status: 'ready',
        loginMode: confirmed.loginMode,
        choice: channel,
        bindChallenge: (bound) =>
          setSelection((current) =>
            current.revision === selection.revision
              ? { ...current, channel: bound ?? current.channel, bound }
              : current,
          ),
        choose: canSwitch
          ? (next) => setSelection({ channel: next, revision: selection.revision })
          : undefined,
        changed: changed || selection.revision > 0,
        onChannelChanged,
        ...(query.isRefetchError && {
          connectionError: { retry, retrying: query.isFetching },
        }),
      })}
    </Fragment>
  );
}
