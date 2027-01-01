import type { ConversationOtherParticipant } from './conversation-summary';
import type { MessageSummary } from './message-summary';

// Standard envelope. Slice 3.3 returns the most recent N messages in
// chronological (oldest-first) order so the renderer can append new
// messages at the bottom without re-sorting. The `nextCursor` carries
// the id of the OLDEST message in the page; passing it back loads
// older messages. The caller prepends those pages in chronological order.
export interface MessageListResponse {
  /** Current server decision for the request, including any bid or booking. */
  inquiry?: {
    canReply: boolean;
    canCall?: boolean;
    requestId?: string;
    requestCode?: string;
    phase?: 'REQUEST' | 'BID' | 'BOOKING';
    reason?: 'PAID_PLAN_REQUIRED' | 'CUSTOMER_MESSAGE_REQUIRED' | 'UNAVAILABLE';
    otherParticipant?: ConversationOtherParticipant;
    serviceName: string;
    serviceNameAr: string;
  };
  items: MessageSummary[];
  nextCursor: string | null;
}
