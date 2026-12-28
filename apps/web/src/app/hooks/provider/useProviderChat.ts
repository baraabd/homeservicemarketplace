import type { ChatSend } from '../../../lib/chat/payload';
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { useMessageInterval, useDomainInterval } from '../../../lib/realtime/use-realtime-interval';
import type {
  ConversationListResponse,
  MessageListResponse,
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

export function useProviderConversations() {
  return useInfiniteQuery({
    queryKey: providerQueryKeys.chat.conversations(),
    queryFn: ({ pageParam, signal }) => listProviderConversations({ cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: ConversationListResponse, _pages, _lastParam, params) =>
      last.nextCursor && !params.includes(last.nextCursor) ? last.nextCursor : undefined,
    select: conversationsFromPages,
    ...useDomainInterval('chat'),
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
    ...useMessageInterval(Boolean(conversationId)),
    staleTime: 1_000,
  });
}

export function useSendProviderMessage() {
  const qc = useQueryClient();
  return useMutation({
    // Explicit sends wait in this session's mutation cache with their original key.
    networkMode: 'online',
    mutationFn: ({ conversationId, draft, options }: ChatSend) =>
      sendProviderMessage(conversationId, draft, options),
    onSuccess: (data, { conversationId }) => {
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
