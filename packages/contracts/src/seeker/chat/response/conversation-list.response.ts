import type { ConversationSummary } from './conversation-summary';

// Standard envelope. `nextCursor` is non-null when more rows exist
// beyond the current page. Passing it back continues the participant's
// own conversation list in newest-activity-first order.
export interface ConversationListResponse {
  items: ConversationSummary[];
  nextCursor: string | null;
}
