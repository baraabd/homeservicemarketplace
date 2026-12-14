import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import type { QueryClient } from '@tanstack/react-query';
import type { ConversationSummary, MessageSummary } from '@homeservicemarketplace/contracts';

import { api } from '../../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../../lib/auth-provider';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { EcosystemProvider } from '../../context/EcosystemContext';
import { HomeScreen } from '../home/HomeScreen';
import { ProviderChatScreen } from '../provider/screens/ProviderChatScreen';

const conversation = (index: number): ConversationSummary => ({
  id: `conversation-${index}`,
  bookingId: `booking-${index}`,
  requestId: null,
  otherParticipant: { displayName: `Contact Person${index}`, initials: 'CP', avatarUrl: null },
  lastMessageBody: `Preview for conversation ${index}`,
  lastMessageAt: '2026-11-29T12:00:00.000Z',
  unreadCount: 0,
  createdAt: '2026-11-29T11:00:00.000Z',
  updatedAt: '2026-11-29T12:00:00.000Z',
});
const olderMessage: MessageSummary = {
  id: 'message-from-conversation-50',
  body: 'This persisted message belongs to the fifty-first conversation.',
  senderRole: 'SEEKER',
  sentByMe: false,
  createdAt: '2026-11-29T12:00:00.000Z',
};

let mock: MockAdapter;
let client: QueryClient;
beforeEach(() => {
  mock = new MockAdapter(api);
  client = createAuthQueryClient();
  mock.onGet('/v1/auth/session').reply(200, {
    id: 'pagination-user',
    email: 'pagination@example.test',
    firstName: 'Pagination',
    lastName: 'Tester',
    status: 'ACTIVE',
    emailVerifiedAt: '2026-11-01T12:00:00.000Z',
    mfaEnabled: false,
    roles: ['customer', 'provider'],
  });
  for (const path of ['/v1/me/requests', '/v1/me/bookings', '/v1/me/notifications']) {
    mock.onGet(path).reply(200, { items: [], nextCursor: null });
  }
  mock.onGet('/v1/me/notifications/unread-count').reply(200, { count: 0 });
  mock.onGet('/v1/services').reply(200, { items: [] });
  mock.onPost(/\/conversations\/[^/]+\/read$/).reply(200, {
    lastReadAt: olderMessage.createdAt,
  });
});
afterEach(() => {
  client.clear();
  mock.restore();
});

describe.each(['customer', 'provider'] as const)('%s conversation list journey', (role) => {
  it('retries page two, reaches the fifty-first conversation and opens its own persisted thread', async () => {
    const base = role === 'customer' ? '/v1/me/conversations' : '/v1/provider/conversations';
    const firstPage = Array.from({ length: 50 }, (_, i) => conversation(i));
    let pageAttempts = 0;
    mock.onGet(base).reply(({ params }) => {
      if (!params.cursor) return [200, { items: firstPage, nextCursor: 'conversation-49' }];
      expect(params.cursor).toBe('conversation-49');
      pageAttempts += 1;
      return pageAttempts === 1
        ? [503, {}]
        : [
            200,
            {
              items: [{ ...conversation(50), bookingId: null, requestId: 'request-50' }],
              nextCursor: null,
            },
          ];
    });
    mock.onGet(`${base}/conversation-0/messages`).reply(200, { items: [], nextCursor: null });
    mock.onGet(`${base}/conversation-50/messages`).reply(200, {
      items: [olderMessage],
      inquiry: { canReply: true, serviceName: 'Plumbing', serviceNameAr: 'السباكة' },
      nextCursor: null,
    });
    render(
      <AuthProvider client={client}>
        <LanguageProvider>
          <EcosystemProvider>
            <MemoryRouter
              initialEntries={[
                role === 'customer' ? '/home/messages' : '/provider/messages/conversation-0',
              ]}
            >
              {role === 'customer' ? (
                <HomeScreen isOffline={false} onServiceSelect={() => {}} />
              ) : (
                <Routes>
                  <Route path="/provider/messages/:threadId?" element={<ProviderChatScreen />} />
                </Routes>
              )}
            </MemoryRouter>
          </EcosystemProvider>
        </LanguageProvider>
      </AuthProvider>,
    );

    await waitFor(() =>
      expect(screen.getAllByText(/^Preview for conversation \d+$/)).toHaveLength(50),
    );
    if (role === 'provider') {
      fireEvent.click(screen.getByRole('button', { name: 'Back to conversations' }));
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Back to conversations' })).toBeNull(),
      );
    }
    expect(screen.queryByText('Preview for conversation 50', { exact: true })).toBeNull();
    fireEvent.click(screen.getByTestId('chat-load-conversations'));
    await screen.findByText('Could not load more. Please retry.');
    expect(screen.getAllByText(/^Preview for conversation \d+$/)).toHaveLength(50);
    fireEvent.click(screen.getByTestId('chat-load-conversations'));
    await screen.findByText('Preview for conversation 50', { exact: true });
    expect(screen.getAllByText(/^Preview for conversation \d+$/)).toHaveLength(51);
    expect(screen.queryByTestId('chat-load-conversations')).toBeNull();
    expect(screen.getAllByText('Pre-bid inquiry')).toHaveLength(1);
    const loadedCursors = mock.history.get
      .filter((request) => request.url === base)
      .map((request) => request.params.cursor);
    expect(loadedCursors).toEqual([undefined, 'conversation-49', 'conversation-49']);

    fireEvent.click(screen.getByRole('button', { name: /Preview for conversation 50(?:\s|$)/ }));
    await screen.findByText(olderMessage.body, { exact: true });
    expect(screen.getByText('Plumbing')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toBeEnabled();
    expect(screen.getAllByTestId('chat-message')).toHaveLength(1);
    expect(screen.getByTestId('chat-message')).toHaveAttribute('data-message-id', olderMessage.id);
    await waitFor(() =>
      expect(
        mock.history.post.some((request) => request.url === `${base}/conversation-50/read`),
      ).toBe(true),
    );
    const read = mock.history.post.find(
      (request) => request.url === `${base}/conversation-50/read`,
    )!;
    expect(JSON.parse(read.data as string)).toEqual({ upToMessageId: olderMessage.id });
  });
});
