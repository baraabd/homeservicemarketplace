export type SupportTicketStatus = 'OPEN' | 'IN_PROGRESS' | 'PENDING' | 'CLOSED';
export type SupportMessageAuthorRole = 'REQUESTER' | 'SUPPORT';
/** K06 — the app a ticket was opened from. Only steers the requester's notification link. */
export type SupportTicketExperience = 'seeker' | 'provider';

export interface SupportStaffView {
  id: string;
  displayName: string;
}

export interface SupportRatingView {
  score: number;
  comment: string | null;
  createdAt: string;
}

export interface SupportResolutionView {
  id: string;
  resolvedAt: string;
  resolvedBy: SupportStaffView | null;
  summary: string | null;
  rating: SupportRatingView | null;
}

export interface SupportQueueView {
  /** One-based FIFO position, only for an OPEN ticket. */
  position: number | null;
  /** Null when no currently available operator can provide an estimate. */
  estimatedWaitMinutes: number | null;
  serviceMinutes: number;
  estimated: true;
  availableAgents: number;
  calculatedAt: string;
}

export interface SupportTicketActions {
  canReply: boolean;
  canClaim: boolean;
  canRelease: boolean;
  canSetPending: boolean;
  canResume: boolean;
  canClose: boolean;
  canReopen: boolean;
  canRate: boolean;
  canInviteDispute?: boolean;
}

export interface SupportTicketCounts {
  open: number;
  inProgress: number;
  pending: number;
  resolved: number;
  /** All nonclosed tickets, independent of filters and pagination. */
  unclosed: number;
}

export interface SupportAgentAvailabilityView {
  available: boolean;
  effectiveAvailable: boolean;
  lastSeenAt: string | null;
  activeTicketId: string | null;
}

export interface AdminSupportSummaryResponse {
  counts: SupportTicketCounts;
  canRespond: boolean;
  byAssignee: Array<{
    user: SupportStaffView | null;
    open: number;
    inProgress: number;
    pending: number;
    /** Number of closure decisions by this operator, including earlier cycles. */
    resolved: number;
  }>;
  myAvailability: SupportAgentAvailabilityView;
  estimatedServiceMinutes: number;
}

export interface SupportMessageView {
  id: string;
  authorRole: SupportMessageAuthorRole;
  body: string;
  createdAt: string;
}

export interface SupportTicketSummaryView {
  publicCode?: string;
  id: string;
  ticketNumber: number;
  revision: number;
  subject: string;
  status: SupportTicketStatus;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  lastMessageAt: string | null;
  assignedTo: SupportStaffView | null;
  queue: SupportQueueView;
  currentResolution: SupportResolutionView | null;
}

export interface SupportTicketDetailView extends SupportTicketSummaryView {
  escalation?: { status: 'INVITED' | 'LINKED'; disputeId?: string };
  messages: SupportMessageView[];
  resolutions: SupportResolutionView[];
  actions: SupportTicketActions;
}

export interface AdminSupportTicketSummaryView extends SupportTicketSummaryView {
  requester: {
    id: string;
    email: string | null;
    firstName: string;
    lastName: string;
  };
}

export interface AdminSupportTicketDetailView extends SupportTicketDetailView {
  requester: AdminSupportTicketSummaryView['requester'];
}

export interface CreateSupportTicketRequest {
  subject: string;
  message: string;
  idempotencyKey: string;
  /** Optional; omitted by older clients. Grants no authority. */
  experience?: SupportTicketExperience;
}

export interface CreateSupportTicketResponse {
  ticket: SupportTicketDetailView;
  replayed: boolean;
}

export interface SendSupportMessageRequest {
  body: string;
  idempotencyKey: string;
}

export interface SendSupportMessageResponse {
  message: SupportMessageView;
  replayed: boolean;
}

export interface ListSupportTicketsResponse {
  items: SupportTicketSummaryView[];
  nextCursor: string | null;
  counts: SupportTicketCounts;
}

export interface ListAdminSupportTicketsResponse {
  items: AdminSupportTicketSummaryView[];
  nextCursor: string | null;
  counts: SupportTicketCounts;
}

/** Older clients may omit the revision; new action forms always send it. */
export interface SupportTicketActionRequest {
  expectedRevision?: number;
  /** Required when requeuing another operator's assigned ticket. */
  reason?: string;
}

export interface CloseSupportTicketRequest extends SupportTicketActionRequest {
  resolutionSummary?: string;
}

export interface RateSupportTicketRequest {
  resolutionId: string;
  score: number;
  /** Up to 2000 Unicode code points. */
  comment?: string;
}

export interface SetSupportAvailabilityRequest {
  available: boolean;
}
