import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import type {
  ConversationListResponse,
  MessageListResponse,
  SendMessageRequest,
} from '@homeservicemarketplace/contracts';

import { providerQueryKeys } from '../../../lib/provider/query-keys';
import {
  listProviderConversations,
  listProviderMessages,
  markProviderConversationRead,
  sendProviderMessage,
} from '../../../lib/provider/provider-chat-api';
import {
  appendAcknowledgedMessage,
  conversationsFromPages,
  messagesFromPages,
} from '../../../lib/chat/pages';

// Sprint 5.5 — provider chat hooks.
//
// Cadences per the sprint spec:
//   conversations list: 20 s
//   open conversation messages: 4 s (the spec asks for 3–5 s)
//
// Send-message mutation invalidates the messages(id) slot AND the
// conversations list so the latest-message preview line updates
// in one round-trip.

const CONVERSATIONS_REFETCH_MS = 20_000;
const MESSAGES_REFETCH_MS = 4_000;

export function useProviderConversations() {
  return useInfiniteQuery({
    queryKey: providerQueryKeys.chat.conversations(),
    queryFn: ({ pageParam, signal }) => listProviderConversations({ cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: ConversationListResponse, _pages, _lastParam, params) =>
      last.nextCursor && !params.includes(last.nextCursor) ? last.nextCursor : undefined,
    select: conversationsFromPages,
    refetchInterval: CONVERSATIONS_REFETCH_MS,
    refetchOnWindowFocus: true,
    staleTime: 5_000,
  });
}

export function useProviderMessages(conversationId: string | null | undefined) {
  return useInfiniteQuery({
    queryKey: providerQueryKeys.chat.messages(conversationId ?? ''),
    queryFn: ({ pageParam, signal }) =>
      listProviderMessages(conversationId!, { cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: MessageListResponse, _pages, _lastParam, params) =>
      last.nextCursor && !params.includes(last.nextCursor) ? last.nextCursor : undefined,
    select: messagesFromPages,
    enabled: Boolean(conversationId),
    refetchInterval: (query) => (query.state.status !== 'error' ? MESSAGES_REFETCH_MS : false),
    refetchOnWindowFocus: true,
    staleTime: 1_000,
  });
}

export function useSendProviderMessage(conversationId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SendMessageRequest) => sendProviderMessage(conversationId!, input),
    onSuccess: (data) => {
      if (!conversationId) return;
      qc.setQueryData<InfiniteData<MessageListResponse>>(
        providerQueryKeys.chat.messages(conversationId),
        (current) => appendAcknowledgedMessage(current, data.message),
      );
      qc.invalidateQueries({ queryKey: providerQueryKeys.chat.messages(conversationId) });
      qc.invalidateQueries({ queryKey: providerQueryKeys.chat.conversations() });
    },
  });
}

export function useMarkProviderConversationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { conversationId: string; upToMessageId: string }) =>
      markProviderConversationRead(input.conversationId, input.upToMessageId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: providerQueryKeys.chat.conversations() });
    },
  });
}
