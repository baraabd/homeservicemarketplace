import type {
  BookingStatus,
  ConversationSummary,
  MessageListResponse,
} from '@homeservicemarketplace/contracts';
import { formatPrivacyDisplayName } from '../privacy-name';
import { isTerminalQueryError } from '../realtime/use-realtime-interval';

export type ChatViewer = 'seeker' | 'provider';

export function isClosedBooking(status: BookingStatus | null | undefined) {
  return status === 'COMPLETED' || status === 'CANCELLED';
}

/** A cached page must never grant access after a terminal authorization error. */
export function chatAccess({
  data,
  error,
}: {
  data?: MessageListResponse & { canReply: boolean };
  error: unknown;
}) {
  const inquiry = data?.inquiry;
  const accessUnknown =
    !!data && (isTerminalQueryError(error) || typeof inquiry?.canReply !== 'boolean');
  const canReply = !accessUnknown && data?.canReply === true;
  return { inquiry, accessUnknown, canReply, canCall: canReply && inquiry?.canCall === true };
}

export function participantLabel(
  viewer: ChatViewer,
  participant: ConversationSummary['otherParticipant'] | undefined,
  lang: 'ar' | 'en',
) {
  const fallback =
    viewer === 'provider'
      ? lang === 'ar'
        ? 'العميل'
        : 'Customer'
      : lang === 'ar'
        ? 'المهني'
        : 'Provider';
  const displayName = participant?.displayName?.trim();
  // Providers already receive a privacy projection such as “Rami F.” or “سارة أ.”.
  if (viewer === 'provider' && displayName && /^[\p{L}\p{M}’'-]+ \p{L}\.$/u.test(displayName)) {
    return displayName;
  }
  const placeholder = displayName === (viewer === 'provider' ? 'Customer' : 'Provider');
  return formatPrivacyDisplayName(
    { displayName: placeholder ? undefined : displayName },
    { roleFallback: fallback },
  );
}
