import { useCallback, useId } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import type {
  BookingStatus,
  ConversationSummary,
  MyBidSummary,
} from '@homeservicemarketplace/contracts';
import { Loader2, LockKeyhole, MessageCircle, Phone, PhoneOff } from 'lucide-react';

import {
  useOpenConversation,
  type OpenConversationError,
} from '../../../hooks/shared/useOpenConversation';
import {
  getOrCreateProviderConversation,
  openRequestConversation,
} from '../../../../lib/provider/provider-chat-api';
import { isClosedBooking } from '../../../../lib/chat/contact';
import { ClosedContactNotice } from '../../chat/ClosedContactNotice';
import { useConversationCall } from '../../../hooks/shared/useConversationCall';
import { providerQueryKeys } from '../../../../lib/provider/query-keys';
import { CUSTOMER_MESSAGE_REQUIRED, PAID_PLAN_REQUIRED } from '../../chat/chat-guidance';

const openProviderBookingConversation = (bookingId: string) =>
  getOrCreateProviderConversation({ bookingId });

const MESSAGE_COPY = {
  en: {
    message: 'Message customer',
    opening: 'Opening…',
    errors: {
      CALL_UNAVAILABLE: 'You can no longer call about this job.',
      PAID_PLAN_REQUIRED: PAID_PLAN_REQUIRED.en,
      CUSTOMER_MESSAGE_REQUIRED: CUSTOMER_MESSAGE_REQUIRED.en,
      NETWORK: 'Couldn’t open the conversation. Check your connection and try again.',
      SESSION: 'You can’t message this customer right now.',
      NOT_FOUND: 'This conversation is no longer available.',
      UNKNOWN: 'Couldn’t open the conversation. Try again.',
    } satisfies Record<OpenConversationError, string>,
  },
  ar: {
    message: 'مراسلة العميل',
    opening: 'جارٍ الفتح…',
    errors: {
      CALL_UNAVAILABLE: 'لم يعد الاتصال متاحًا لهذا الطلب.',
      PAID_PLAN_REQUIRED: PAID_PLAN_REQUIRED.ar,
      CUSTOMER_MESSAGE_REQUIRED: CUSTOMER_MESSAGE_REQUIRED.ar,
      NETWORK: 'تعذّر فتح المحادثة. تحقق من اتصالك وحاول مرة أخرى.',
      SESSION: 'لا يمكنك مراسلة هذا العميل الآن.',
      NOT_FOUND: 'لم تعد هذه المحادثة متاحة.',
      UNKNOWN: 'تعذّر فتح المحادثة. حاول مرة أخرى.',
    } satisfies Record<OpenConversationError, string>,
  },
} as const;

type Props = {
  lang: 'en' | 'ar';
  bookingStatus?: BookingStatus;
  canMessage?: boolean;
  messageUnavailableReason?: MyBidSummary['messageUnavailableReason'];
} & ({ bookingId: string; requestId?: never } | { requestId: string; bookingId?: never });

/** A pending quote and its subsequent booking resolve to the same room. */
export function ProviderMessageButton({
  bookingId,
  requestId,
  bookingStatus,
  canMessage,
  messageUnavailableReason,
  lang,
}: Props) {
  const id = bookingId ?? requestId;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const onOpened = useCallback(
    (conversation: ConversationSummary) => {
      void qc.invalidateQueries({ queryKey: providerQueryKeys.chat.conversations() });
      navigate(`/provider/messages/${encodeURIComponent(conversation.id)}`);
    },
    [navigate, qc],
  );
  const closed = isClosedBooking(bookingStatus);
  const voice = useConversationCall('provider');
  const callNoteId = useId();
  const { state, open } = useOpenConversation(
    !closed && canMessage ? id : null,
    bookingId ? openProviderBookingConversation : openRequestConversation,
    onOpened,
  );
  const copy = MESSAGE_COPY[lang];
  if (closed) return <ClosedContactNotice />;
  if (canMessage !== true) {
    return (
      <p className="flex items-start gap-2 rounded-2xl bg-pv-surface-sunken p-3 text-start text-sm leading-relaxed text-pv-text">
        <LockKeyhole className="mt-0.5 shrink-0 text-pv-muted" size={16} aria-hidden />
        {messageUnavailableReason === 'CUSTOMER_MESSAGE_REQUIRED'
          ? copy.errors.CUSTOMER_MESSAGE_REQUIRED
          : copy.errors.SESSION}
      </p>
    );
  }
  const opening = state.kind === 'opening';
  const calling = opening && state.calling;
  const CallIcon = calling ? Loader2 : voice.reason ? PhoneOff : Phone;
  return (
    <div className="mt-2">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-stretch gap-2">
        <button
          type="button"
          onClick={() => void open()}
          disabled={opening}
          aria-busy={opening && !calling}
          data-testid={
            bookingId
              ? `provider-booking-message-${bookingId}`
              : `provider-request-message-${requestId}`
          }
          className="w-full min-h-[44px] py-2.5 rounded-2xl border border-pv-border-strong text-pv-text focus-visible:outline-2 focus-visible:outline-pv-accent flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-60"
          style={{ fontSize: '13px', fontWeight: 700 }}
        >
          {opening && !calling ? (
            <Loader2 size={14} className="motion-safe:animate-spin" aria-hidden="true" />
          ) : (
            <MessageCircle size={14} aria-hidden="true" />
          )}
          {opening && !calling ? copy.opening : copy.message}
        </button>
        <button
          type="button"
          onClick={() => void open(id, voice.callRoom)}
          disabled={opening || !!voice.reason}
          aria-busy={calling}
          aria-describedby={voice.reason ? callNoteId : undefined}
          title={voice.note}
          data-testid={
            bookingId ? `provider-booking-call-${bookingId}` : `provider-request-call-${requestId}`
          }
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-pv-border-strong px-3 text-sm font-bold text-pv-accent focus-visible:outline-2 focus-visible:outline-pv-accent disabled:cursor-not-allowed disabled:text-pv-muted"
        >
          <CallIcon
            size={16}
            className={calling ? 'motion-safe:animate-spin' : undefined}
            aria-hidden
          />
          {calling ? copy.opening : voice.label}
        </button>
      </div>
      {voice.reason && (
        <p id={callNoteId} className="mt-1 text-center text-xs leading-relaxed text-pv-muted">
          {voice.reason}
        </p>
      )}
      {state.kind === 'failed' && (
        <p
          role="alert"
          className="text-red-600 text-center mt-1"
          style={{ fontSize: '12px' }}
          data-testid={
            bookingId
              ? `provider-booking-message-error-${bookingId}`
              : `provider-request-message-error-${requestId}`
          }
          data-error={state.error}
        >
          {copy.errors[state.error]}
        </p>
      )}
    </div>
  );
}
