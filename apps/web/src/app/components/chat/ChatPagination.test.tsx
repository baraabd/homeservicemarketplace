import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { ReactNode } from 'react';
import type { MessageSummary } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { ChatScreen } from './ChatScreen';
import { ProviderChatScreen } from '../provider/screens/ProviderChatScreen';
import { useMessages } from '../../hooks/seeker/useChat';
import { useProviderMessages } from '../../hooks/provider/useProviderChat';
import { seekerQueryKeys } from '../../../lib/seeker/query-keys';
import { providerQueryKeys } from '../../../lib/provider/query-keys';

const message = (n: number): MessageSummary => ({
  id: `m-${n}`,
  body: `Persisted message ${n}`,
  senderRole: 'SEEKER',
  sentByMe: true,
  createdAt: new Date(Date.UTC(2026, 10, 1, 10, n)).toISOString(),
});
const rows = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => message(from + i));

let mock: MockAdapter;
let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>
    <LanguageProvider>{children}</LanguageProvider>
  </QueryClientProvider>
);
beforeEach(() => {
  mock = new MockAdapter(api);
  qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  mock.onGet('/v1/provider/conversations').reply(200, { items: [], nextCursor: null });
  mock.onGet('/v1/me/conversations').reply(200, { items: [], nextCursor: null });
  mock.onPost(/\/conversations\/[^/]+\/read$/).reply(200, { lastReadAt: '2026-11-01T11:00:00Z' });
});
afterEach(() => {
  qc.clear();
  mock.restore();
});

for (const role of ['seeker', 'provider'] as const) {
  const base = role === 'seeker' ? '/v1/me/conversations' : '/v1/provider/conversations';
  const useThread = role === 'seeker' ? useMessages : useProviderMessages;
  const key =
    role === 'seeker' ? seekerQueryKeys.conversations.messages : providerQueryKeys.chat.messages;

  describe(`${role} conversation pagination`, () => {
    it('rejects a non-advancing older page without losing the current messages', async () => {
      mock
        .onGet(`${base}/c-1/messages`)
        .reply((config) =>
          config.params?.cursor
            ? [200, { items: [message(2)], nextCursor: 'm-2' }]
            : [200, { items: [message(2), message(3)], nextCursor: 'm-2' }],
        );
      const { result } = renderHook(() => useThread('c-1'), { wrapper });
      await waitFor(() => expect(result.current.data?.items).toHaveLength(2));
      await act(async () => {
        const fetched = await result.current.fetchNextPage();
        expect({ status: fetched.status, error: fetched.error?.message }).toEqual({
          status: 'error',
          error: 'Invalid chat history response',
        });
        expect(fetched.isFetchNextPageError).toBe(true);
      });
      expect(result.current.data?.items.map((m) => m.id)).toEqual(['m-2', 'm-3']);
    });

    it('stops a multi-page cursor cycle and marks history incomplete', async () => {
      mock.onGet(`${base}/c-1/messages`).reply((config) => {
        const cursor = config.params?.cursor;
        return [
          200,
          {
            items: [message(cursor === 'm-3' ? 2 : 3)],
            nextCursor: cursor === 'm-3' ? 'm-2' : 'm-3',
          },
        ];
      });
      const { result } = renderHook(() => useThread('c-1'), { wrapper });
      await waitFor(() => expect(result.current.data?.items).toHaveLength(1));
      await act(async () => {
        await result.current.fetchNextPage();
      });
      await waitFor(() => expect(result.current.data?.items).toHaveLength(2));
      await act(async () => {
        await result.current.fetchNextPage();
      });
      await waitFor(() => expect(result.current.data?.paginationError).toBe(true));
      expect(result.current.hasNextPage).toBe(false);
      expect(mock.history.get).toHaveLength(3);
    });

    it('loads messages beyond fifty, preserves the latest page on failure and retries in chronological order', async () => {
      let olderFailed = true;
      mock.onGet(`${base}/c-1/messages`).reply((config) => {
        if (!config.params?.cursor) return [200, { items: rows(6, 50), nextCursor: 'm-6' }];
        expect(config.params.cursor).toBe('m-6');
        return olderFailed ? [503, {}] : [200, { items: rows(1, 5), nextCursor: null }];
      });
      render(
        role === 'seeker' ? (
          <ChatScreen
            conversationId="c-1"
            isVisible
            onBack={() => {}}
            contact={{ name: 'Provider', initials: 'P', bg: '', textColor: '' }}
          />
        ) : (
          <MemoryRouter initialEntries={['/provider/messages/c-1']}>
            <Routes>
              <Route path="/provider/messages/:threadId" element={<ProviderChatScreen />} />
            </Routes>
          </MemoryRouter>
        ),
        { wrapper },
      );

      await screen.findByText('Persisted message 55');
      expect(screen.getAllByTestId('chat-message')).toHaveLength(50);
      expect(screen.queryByText('Persisted message 1')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Load older messages' }));
      await screen.findByText('Could not load more. Please retry.');
      expect(screen.getAllByTestId('chat-message')).toHaveLength(50);
      olderFailed = false;
      fireEvent.click(screen.getByRole('button', { name: 'Load older messages' }));
      await screen.findByText('Persisted message 1');
      expect(screen.getAllByTestId('chat-message').map((node) => node.dataset.messageId)).toEqual(
        rows(1, 55).map((m) => m.id),
      );
      expect(screen.queryByRole('button', { name: 'Load older messages' })).toBeNull();
      const reads = mock.history.post.filter((r) => r.url === `${base}/c-1/read`);
      expect(reads.map((r) => JSON.parse(r.data as string).upToMessageId)).toEqual(['m-55']);
    });

    it('rewalks loaded history from the fresh boundary when a new message arrives', async () => {
      let updated = false;
      mock.onGet(`${base}/c-1/messages`).reply((config) => {
        const cursor = config.params?.cursor;
        if (!updated)
          return cursor
            ? [200, { items: rows(1, 2), nextCursor: null }]
            : [200, { items: rows(3, 2), nextCursor: 'm-3' }];
        return cursor === 'm-4'
          ? [200, { items: rows(1, 3), nextCursor: null }]
          : [200, { items: rows(4, 2), nextCursor: 'm-4' }];
      });
      const { result } = renderHook(() => useThread('c-1'), { wrapper });
      await waitFor(() => expect(result.current.data?.items).toHaveLength(2));
      await act(async () => {
        await result.current.fetchNextPage();
      });
      await waitFor(() =>
        expect(result.current.data?.items.map((m) => m.id)).toEqual(['m-1', 'm-2', 'm-3', 'm-4']),
      );
      updated = true;
      await act(async () => {
        await qc.invalidateQueries({ queryKey: key('c-1') });
      });
      await waitFor(() =>
        expect(result.current.data?.items.map((m) => m.id)).toEqual([
          'm-1',
          'm-2',
          'm-3',
          'm-4',
          'm-5',
        ]),
      );
      expect(mock.history.get.slice(-2).map((r) => r.params?.cursor)).toEqual([undefined, 'm-4']);
    });

    it('cancels an older-page response when switching conversations', async () => {
      let finishOlder!: (value: [number, unknown]) => void;
      const older = new Promise<[number, unknown]>((resolve) => {
        finishOlder = resolve;
      });
      mock
        .onGet(`${base}/c-1/messages`)
        .reply((config) =>
          config.params?.cursor ? older : [200, { items: [message(2)], nextCursor: 'm-2' }],
        );
      mock.onGet(`${base}/c-2/messages`).reply(200, { items: [message(99)], nextCursor: null });
      const { result, rerender } = renderHook(({ id }) => useThread(id), {
        wrapper,
        initialProps: { id: 'c-1' },
      });
      await waitFor(() => expect(result.current.data?.items).toHaveLength(1));
      act(() => {
        void result.current.fetchNextPage();
      });
      await waitFor(() =>
        expect(mock.history.get.some((r) => r.params?.cursor === 'm-2')).toBe(true),
      );
      rerender({ id: 'c-2' });
      await waitFor(() => expect(result.current.data?.items[0].id).toBe('m-99'));
      await act(async () => {
        finishOlder([200, { items: [message(1)], nextCursor: null }]);
      });
      expect(result.current.data?.items.map((m) => m.id)).toEqual(['m-99']);
      expect(
        qc.getQueryData<{ pages: { items: MessageSummary[] }[] }>(key('c-1'))?.pages,
      ).toHaveLength(1);
    });
  });
}
