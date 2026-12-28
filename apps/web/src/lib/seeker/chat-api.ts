import { messagePayload, type ChatDraft, type ChatSend } from '../chat/payload';
import type {
  ConversationListResponse,
  CreateConversationRequest,
  CreateConversationResponse,
  MarkConversationReadRequest,
  MarkConversationReadResponse,
  MessageListResponse,
  SendMessageResponse,
} from '@homeservicemarketplace/contracts';

import { api } from '../api';
import { assertChatPage } from '../chat/pages';

// Thin typed wrappers around the /v1/me/conversations endpoints. All
// requests carry credentials (api.ts sets `withCredentials: true`);
// mutations pick up the X-CSRF-Token header from the request
// interceptor; the 401-refresh interceptor handles transparent
// access-token refresh.

export async function listConversations(
  query: { limit?: number; cursor?: string } = {},
  signal?: AbortSignal,
): Promise<ConversationListResponse> {
  const { data } = await api.get<ConversationListResponse>('/v1/me/conversations', {
    params: query,
    signal,
  });
  assertChatPage(data, query.cursor, false);
  return data;
}

export async function getOrCreateConversation(
  input: CreateConversationRequest,
): Promise<CreateConversationResponse> {
  const { data } = await api.post<CreateConversationResponse>('/v1/me/conversations', input);
  return data;
}

/** The server resolves the bidder from the offer and verifies request ownership. */
export async function openBidConversation(
  bidId: string,
  requestId: string,
): Promise<CreateConversationResponse> {
  const { data } = await api.post<CreateConversationResponse>(
    `/v1/me/conversations/bids/${encodeURIComponent(bidId)}`,
    {},
  );
  if (!data?.conversation?.id || data.conversation.requestId !== requestId) {
    throw new Error('Invalid bid conversation response');
  }
  return data;
}

export async function listMessages(
  conversationId: string,
  query: { limit?: number; cursor?: string } = {},
  signal?: AbortSignal,
): Promise<MessageListResponse> {
  const { data } = await api.get<MessageListResponse>(
    `/v1/me/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      signal,
      params: {
        ...(query.limit ? { limit: query.limit } : {}),
        ...(query.cursor ? { cursor: query.cursor } : {}),
      },
    },
  );
  assertChatPage(data, query.cursor, true);
  return data;
}

export async function sendMessage(
  conversationId: string,
  input: ChatDraft,
  options?: ChatSend['options'],
): Promise<SendMessageResponse> {
  const { data } = await api.post<SendMessageResponse>(
    `/v1/me/conversations/${encodeURIComponent(conversationId)}/messages`,
    messagePayload(input),
    options,
  );
  return data;
}

// R17 — `upToMessageId` is the newest message the reader was shown; the
// server reads up to that message's stored time, never further.
export async function markConversationRead(
  conversationId: string,
  upToMessageId: string,
): Promise<MarkConversationReadResponse> {
  const body: MarkConversationReadRequest = { upToMessageId };
  const { data } = await api.post<MarkConversationReadResponse>(
    `/v1/me/conversations/${encodeURIComponent(conversationId)}/read`,
    body,
  );
  return data;
}
