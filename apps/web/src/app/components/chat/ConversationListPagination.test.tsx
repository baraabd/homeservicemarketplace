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
  const base = role === 'customer' ? '/v1/me/conversations' : '/v1/provider/conversations';
  const inboxPath = role === 'customer' ? '/home/messages' : '/provider/messages';
  function renderInbox(path = inboxPath) {
    render(
      <AuthProvider client={client}>
        <LanguageProvider>
          <EcosystemProvider>
            <MemoryRouter initialEntries={[path]}>
              {role === 'customer' ? (
                <Routes>
                  <Route
                    path="/home/messages/:conversationId?"
                    element={<HomeScreen isOffline={false} onServiceSelect={() => {}} />}
                  />
                </Routes>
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
  }

  it('opens only the chosen room, restores focus on return and keeps requests and drafts separate', async () => {
    const rooms = [1, 2, 3].map((n) => ({
      ...conversation(n),
      requestId: `job-${n}`,
      serviceName: 'Plumbing',
      serviceNameAr: 'السباكة',
      otherParticipant: conversation(n === 3 ? 3 : 1).otherParticipant,
      unreadCount: n,
    }));
    mock.onGet(base).reply(200, { items: rooms, nextCursor: null });
    for (const room of rooms) {
      mock.onGet(`${base}/${room.id}/messages`).reply(200, {
        items: [
          { ...olderMessage, id: `m-${room.id}`, body: `Private reply to ${room.requestId}` },
        ],
        inquiry: {
          canReply: true,
          requestId: room.requestId,
          serviceName: room.serviceName,
          serviceNameAr: room.serviceNameAr,
          phase: 'BOOKING',
        },
        nextCursor: null,
      });
    }
    renderInbox();
    const row = await screen.findByRole('button', {
      name: /C\. Person1.*Plumbing.*#job-2.*2 unread/,
    });
    expect(mock.history.get.some(({ url }) => url?.endsWith('/messages'))).toBe(false);
    expect(mock.history.post).toHaveLength(0);
    fireEvent.click(row);
    await screen.findByText('Private reply to job-2');
    expect(screen.getByText('Booking')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Just for the second job' } });
    const back = screen.getByRole('button', { name: 'Back to conversations' });
    fireEvent.click(back);
    expect(row).toHaveFocus();
    expect(screen.queryByTestId('chat-message')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /C\. Person3.*#job-3/ }));
    await screen.findByText('Private reply to job-3');
    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(screen.queryByText('Private reply to job-2')).toBeNull();
    expect(mock.history.get.some(({ url }) => url?.endsWith('/conversation-1/messages'))).toBe(
      false,
    );
    expect(mock.history.post.some(({ url }) => url?.endsWith('/conversation-1/read'))).toBe(false);
  });

  it('supports direct links outside the first page with the current reply decision and Arabic service', async () => {
    mock.onGet(base).reply(200, { items: [conversation(1)], nextCursor: null });
    mock.onGet(`${base}/outside/messages`).reply(200, {
      items: [olderMessage],
      inquiry: {
        canReply: false,
        reason: role === 'provider' ? 'CUSTOMER_MESSAGE_REQUIRED' : 'UNAVAILABLE',
        phase: 'BID',
        requestId: 'job-42',
        otherParticipant: conversation(42).otherParticipant,
        serviceName: 'Cleaning',
        serviceNameAr: 'تنظيف',
      },
      nextCursor: null,
    });
    window.localStorage.setItem('hsm.lang', 'ar');
    try {
      renderInbox(`${inboxPath}/outside`);
      await screen.findByText(olderMessage.body);
      expect(screen.getByRole('heading', { name: 'C. Person42' })).toBeVisible();
      expect(screen.getByText('تنظيف')).toBeVisible();
      expect(screen.getByText('عرض السعر')).toBeVisible();
      expect(screen.getByText('#job-42')).toBeVisible();
      expect(
        screen.getByText(role === 'provider' ? /عندما يرسل لك العميل/ : /أُغلقت المحادثة/),
      ).toBeVisible();
      expect(screen.queryByText(/اشتراكًا مدفوعًا/)).toBeNull();
      expect(screen.queryByRole('textbox')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'العودة إلى المحادثات' }));
      expect(screen.getByTestId('chat-conversation-conversation-1')).toBeVisible();
    } finally {
      window.localStorage.removeItem('hsm.lang');
    }
  });

  it('retries page two, reaches the fifty-first conversation and opens its own persisted thread', async () => {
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
    renderInbox(role === 'customer' ? inboxPath : `${inboxPath}/conversation-0`);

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
    expect(screen.getAllByText('Service request')).toHaveLength(1);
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
