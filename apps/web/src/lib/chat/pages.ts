import type { InfiniteData } from '@tanstack/react-query';
import type {
  ConversationListResponse,
  MessageListResponse,
  MessageSummary,
} from '@homeservicemarketplace/contracts';

/** Pages arrive newest first; each message page is already chronological. */
export function messagesFromPages(
  data: InfiniteData<MessageListResponse>,
): MessageListResponse & { paginationError: boolean; canReply: boolean } {
  const seen = new Set<string>();
  const items = data.pages
    .slice()
    .reverse()
    .flatMap((page) => page.items)
    .filter((message) => {
      if (seen.has(message.id)) return false;
      seen.add(message.id);
      return true;
    });
  // Page zero is the current conversation. Loading older history must never
  // restore an earlier permission to reply.
  const inquiry = data.pages[0]?.inquiry;
  return {
    ...(inquiry && { inquiry }),
    // A missing or malformed access decision cannot authorize a new message.
    canReply: inquiry?.canReply === true,
    items,
    nextCursor: data.pages.at(-1)?.nextCursor ?? null,
    paginationError: hasCursorCycle(data),
  };
}

export function conversationsFromPages(
  data: InfiniteData<ConversationListResponse>,
): ConversationListResponse & { paginationError: boolean } {
  const seen = new Set<string>();
  const items = data.pages
    .flatMap((page) => page.items)
    .filter((conversation) => {
      if (seen.has(conversation.id)) return false;
      seen.add(conversation.id);
      return true;
    });
  return {
    items,
    nextCursor: data.pages.at(-1)?.nextCursor ?? null,
    paginationError: hasCursorCycle(data),
  };
}

function hasCursorCycle(data: InfiniteData<{ nextCursor: string | null }>): boolean {
  return data.pages.some(
    (page, index) =>
      page.nextCursor !== null && data.pageParams.slice(0, index + 1).includes(page.nextCursor),
  );
}

/** A missing/non-advancing cursor must never look like a complete history. */
export function assertChatPage(
  data: { items: { id: string }[]; nextCursor: string | null },
  cursor: string | undefined,
  messages: boolean,
): void {
  if (
    !data ||
    !Array.isArray(data.items) ||
    data.items.some((row) => !row || typeof row.id !== 'string' || !row.id.trim()) ||
    (data.nextCursor !== null &&
      (typeof data.nextCursor !== 'string' ||
        !data.nextCursor.trim() ||
        data.nextCursor === cursor ||
        data.nextCursor !== (messages ? data.items[0]?.id : data.items.at(-1)?.id)))
  ) {
    throw new Error('Invalid chat history response');
  }
}

/** Keep the server-acknowledged send visible without dropping loaded history. */
export function appendAcknowledgedMessage(
  data: InfiniteData<MessageListResponse> | undefined,
  message: MessageSummary,
): InfiniteData<MessageListResponse> | undefined {
  if (
    !data?.pages.length ||
    data.pages.some((page) => page.items.some((m) => m.id === message.id))
  ) {
    return data;
  }
  return {
    ...data,
    pages: data.pages.map((page, index) =>
      index === 0 ? { ...page, items: [...page.items, message] } : page,
    ),
  };
}
