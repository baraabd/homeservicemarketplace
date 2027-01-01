/** Sensitive activity is never included in the administrative list projections. */
export type ActivityAccessReason = 'DISPUTE' | 'SUPPORT' | 'SAFETY';
export interface ActivityAccessOpen {
  reason: ActivityAccessReason;
  reference: string;
}
export interface ActivityChatPageRequest {
  grantId: string;
  cursor?: string;
  query?: string;
}
export interface ActivityAccessGrant {
  grantId: string;
  expiresAt: string;
}
export interface ActivityChatMessage {
  id: string;
  body: string;
  senderRole: 'SEEKER' | 'PROVIDER' | 'SYSTEM';
  createdAt: string;
  hasPhoto: boolean;
}
export interface ActivityChatRead extends ActivityAccessGrant {
  disputeId?: string;
  /** Oldest to newest in the current page. nextCursor retrieves older messages. */
  items: ActivityChatMessage[];
  nextCursor: string | null;
}
export interface ActivityDraftRead extends ActivityAccessGrant {
  description: string;
  specialty: string;
  workType: string;
}
export interface ActivityReviewNote {
  id: string;
  body: string;
  authorName: string;
  createdAt: string;
}
export interface ActivityReviewPin {
  messageId: string;
  conversationId: string;
  conversationCode?: string;
  authorName: string;
  createdAt: string;
}
export interface ActivityCaseReview {
  notes: ActivityReviewNote[];
  pins: ActivityReviewPin[];
  canWrite: boolean;
  notesAvailable: boolean;
}
export interface ActivityReviewPinInput {
  conversationId: string;
  messageId: string;
  grantId: string;
  pinned: boolean;
}
export interface ActivityAccessAuditItem {
  id: string;
  createdAt: string;
  actorName: string;
  action: 'OPEN' | 'READ' | 'CLOSE' | 'NOTE' | 'PIN' | 'UNPIN' | 'REVIEW';
  targetType: 'CHAT' | 'DRAFT' | 'DISPUTE';
  targetId: string;
  targetCode?: string;
  reason: ActivityAccessReason | null;
  reference: string | null;
  expiresAt: string | null;
}
export interface ActivityAccessAuditPage {
  items: ActivityAccessAuditItem[];
  nextCursor: string | null;
}
