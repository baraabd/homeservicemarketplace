import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import type { ConversationSummary, MyBidSummary } from '@homeservicemarketplace/contracts';
import { Loader2, LockKeyhole, MessageCircle } from 'lucide-react';

import {
  useOpenConversation,
  type OpenConversationError,
} from '../../../hooks/shared/useOpenConversation';
import {
  getOrCreateProviderConversation,
  openRequestConversation,
} from '../../../../lib/provider/provider-chat-api';
import { providerQueryKeys } from '../../../../lib/provider/query-keys';
import { CUSTOMER_MESSAGE_REQUIRED, PAID_PLAN_REQUIRED } from '../../chat/chat-guidance';

const openProviderBookingConversation = (bookingId: string) =>
  getOrCreateProviderConversation({ bookingId });

const MESSAGE_COPY = {
  en: {
    message: 'Message customer',
    opening: 'Opening…',
    errors: {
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
  canMessage?: boolean;
  messageUnavailableReason?: MyBidSummary['messageUnavailableReason'];
} & ({ bookingId: string; requestId?: never } | { requestId: string; bookingId?: never });

/** A pending quote and its subsequent booking resolve to the same room. */
export function ProviderMessageButton({
  bookingId,
  requestId,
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
  const { state, open } = useOpenConversation(
    id,
    bookingId ? openProviderBookingConversation : openRequestConversation,
    onOpened,
  );
  const copy = MESSAGE_COPY[lang];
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
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => void open()}
        disabled={opening}
        aria-busy={opening}
        data-testid={
          bookingId
            ? `provider-booking-message-${bookingId}`
            : `provider-request-message-${requestId}`
        }
        className="w-full min-h-[44px] py-2.5 rounded-2xl border border-pv-border-strong text-pv-text focus-visible:outline-2 focus-visible:outline-pv-accent flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-60"
        style={{ fontSize: '13px', fontWeight: 700 }}
      >
        {opening ? (
          <Loader2 size={14} className="motion-safe:animate-spin" aria-hidden="true" />
        ) : (
          <MessageCircle size={14} aria-hidden="true" />
        )}
        {opening ? copy.opening : copy.message}
      </button>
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
