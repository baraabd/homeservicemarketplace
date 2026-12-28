import { messagePayload, type ChatDraft, type ChatSend } from '../chat/payload';
import type {
  ConversationListResponse,
  CreateConversationRequest,
  CreateConversationResponse,
  MarkConversationReadResponse,
  MessageListResponse,
  SendMessageResponse,
} from '@homeservicemarketplace/contracts';

import { api } from '../api';
import { assertChatPage } from '../chat/pages';

// Sprint 5.5 — provider-side wrappers around the canonical
// /v1/provider/conversations chat endpoints. The server-side
// participant gate scopes every call to conversations the calling
// provider is in; foreign ids surface as 404.

export async function listProviderConversations(
  query: { limit?: number; cursor?: string } = {},
  signal?: AbortSignal,
): Promise<ConversationListResponse> {
  const { data } = await api.get<ConversationListResponse>('/v1/provider/conversations', {
    params: query,
    signal,
  });
  assertChatPage(data, query.cursor, false);
  return data;
}

export async function getOrCreateProviderConversation(
  input: CreateConversationRequest,
): Promise<CreateConversationResponse> {
  const { data } = await api.post<CreateConversationResponse>('/v1/provider/conversations', input);
  return data;
}

export async function openRequestConversation(
  requestId: string,
): Promise<CreateConversationResponse> {
  const { data } = await api.post<CreateConversationResponse>(
    `/v1/provider/conversations/requests/${encodeURIComponent(requestId)}`,
    {},
  );
  const thread = data?.conversation;
  if (!thread?.id || thread.requestId !== requestId) {
    throw new Error('Invalid request inquiry response');
  }
  return data;
}

export async function listProviderMessages(
  conversationId: string,
  query: { limit?: number; cursor?: string } = {},
  signal?: AbortSignal,
): Promise<MessageListResponse> {
  const { data } = await api.get<MessageListResponse>(
    `/v1/provider/conversations/${encodeURIComponent(conversationId)}/messages`,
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

export async function sendProviderMessage(
  conversationId: string,
  input: ChatDraft,
  options?: ChatSend['options'],
): Promise<SendMessageResponse> {
  const { data } = await api.post<SendMessageResponse>(
    `/v1/provider/conversations/${encodeURIComponent(conversationId)}/messages`,
    messagePayload(input),
    options,
  );
  return data;
}

export async function markProviderConversationRead(
  conversationId: string,
  upToMessageId: string,
): Promise<MarkConversationReadResponse> {
  const { data } = await api.post<MarkConversationReadResponse>(
    `/v1/provider/conversations/${encodeURIComponent(conversationId)}/read`,
    { upToMessageId },
  );
  return data;
}
