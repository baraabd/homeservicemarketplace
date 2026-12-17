import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useParams } from 'react-router';

import { api } from '../../../../lib/api';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { VoiceCallContext } from '../../../features/voice/useVoiceCall';
import { MyBidsScreen } from './MyBidsScreen';

// R12 — the provider's Message action on an accepted booking opens the
// booking's conversation as the server resolves it for the provider side,
// under /provider/messages/:id. Pending offers resolve the same room from the request.

const bid = (id: string, status: 'PENDING' | 'ACCEPTED') => ({
  id,
  amount: 120,
  currency: 'USD',
  pricingType: 'FIXED',
  note: null,
  status,
  canMessage: true,
  responseTimeMinutes: 30,
  submittedAt: '2026-10-03T09:00:00.000Z',
  // The server links an accepted bid to its booking (E-18).
  booking: status === 'ACCEPTED' ? { id: 'bk-1', status: 'SCHEDULED' } : null,
  request: {
    id: `req-${id}`,
    category: { id: 'c', slug: 'plumbing', labelEn: 'Plumbing', labelAr: 'سباكة' },
    customServiceText: null,
    description: null,
    city: 'Aleppo',
    country: 'SY',
  },
});

function Thread() {
  const { threadId } = useParams();
  return <p data-testid="thread">{threadId}</p>;
}

let mock: MockAdapter;
beforeEach(() => {
  mock = new MockAdapter(api);
  mock.onGet('/v1/provider/bids').reply(200, {
    items: [bid('bid-1', 'ACCEPTED'), bid('bid-2', 'PENDING')],
    nextCursor: null,
  });
  mock.onGet('/v1/provider/bookings').reply(200, {
    items: [
      {
        id: 'bk-1',
        requestId: 'req-bid-1',
        bidId: 'bid-1',
        status: 'SCHEDULED',
        scheduledAt: null,
        priceAmount: 120,
        currency: 'USD',
        pricingType: 'FIXED',
        bidNote: null,
        createdAt: '2026-10-03T09:00:00.000Z',
        updatedAt: '2026-10-03T09:00:00.000Z',
        service: {
          categorySlug: 'plumbing',
          categoryLabelEn: 'Plumbing',
          categoryLabelAr: 'سباكة',
          customServiceText: null,
        },
        seeker: { firstName: 'Rami', city: 'Aleppo' },
      },
    ],
    nextCursor: null,
  });
});
afterEach(() => mock.restore());

function renderScreen(startCall = vi.fn()) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <VoiceCallContext.Provider
        value={{ available: true, supported: true, busy: false, startCall }}
      >
        <LanguageProvider>
          <MemoryRouter initialEntries={['/provider/bids']}>
            <Routes>
              <Route path="/provider/bids" element={<MyBidsScreen />} />
              <Route path="/provider/messages/:threadId" element={<Thread />} />
            </Routes>
          </MemoryRouter>
        </LanguageProvider>
      </VoiceCallContext.Provider>
    </QueryClientProvider>,
  );
}

describe('MyBidsScreen — Message (R12)', () => {
  it.each(['COMPLETED', 'CANCELLED'])(
    'closes the %s booking and keeps a separate new offer available',
    async (status) => {
      mock.onGet('/v1/provider/bids').reply(200, {
        items: [
          { ...bid('bid-1', 'ACCEPTED'), booking: { id: 'bk-1', status } },
          bid('bid-2', 'PENDING'),
        ],
        nextCursor: null,
      });
      renderScreen();
      expect(await screen.findByTestId('booking-contact-closed')).toHaveTextContent(/new offer/);
      expect(screen.queryByTestId('provider-booking-message-bk-1')).toBeNull();
      expect(screen.queryByTestId('provider-booking-call-bk-1')).toBeNull();
      expect(screen.getByTestId('provider-request-message-req-bid-2')).toBeEnabled();
      expect(screen.getByTestId('provider-request-call-req-bid-2')).toBeInTheDocument();
    },
  );

  it.each([
    ['provider-booking-call-bk-1', '/v1/provider/conversations'],
    ['provider-request-call-req-bid-2', '/v1/provider/conversations/requests/req-bid-2'],
  ])(
    'uses the room and projected customer name from the server for %s',
    async (action, endpoint) => {
      mock.onPost(endpoint).reply(200, {
        conversation: {
          id: 'server-room',
          bookingId: action.includes('booking') ? 'bk-1' : null,
          requestId: action.includes('booking') ? 'req-bid-1' : 'req-bid-2',
          canReply: true,
          canCall: true,
          otherParticipant: { displayName: 'Rami F.', initials: 'RF', avatarUrl: null },
        },
      });
      const startCall = vi.fn();
      renderScreen(startCall);
      fireEvent.click(await screen.findByTestId(action));
      await waitFor(() =>
        expect(startCall).toHaveBeenCalledWith({
          conversationId: 'server-room',
          participantName: 'Rami F.',
        }),
      );
      expect(screen.queryByTestId('thread')).toBeNull();
      expect(mock.history.post).toHaveLength(1);
    },
  );

  it('opens the server-resolved conversation of the accepted booking', async () => {
    mock.onPost('/v1/provider/conversations').reply(200, {
      conversation: {
        id: 'conv-77',
        bookingId: 'bk-1',
        requestId: 'req-bid-1',
        otherParticipant: { displayName: 'Rami F.', initials: 'RF', avatarUrl: null },
        lastMessageBody: null,
        lastMessageAt: null,
        unreadCount: 0,
        createdAt: '2026-10-03T10:00:00.000Z',
        updatedAt: '2026-10-03T10:00:00.000Z',
      },
    });
    renderScreen();
    fireEvent.click(await screen.findByTestId('provider-booking-message-bk-1'));
    expect(await screen.findByTestId('thread')).toHaveTextContent('conv-77');
    const posts = mock.history.post.filter((r) => r.url === '/v1/provider/conversations');
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0].data as string)).toEqual({ bookingId: 'bk-1' });
  });

  it('shows a refusal instead of opening anything', async () => {
    mock.onPost('/v1/provider/conversations').reply(403, { error: { code: 'FORBIDDEN' } });
    renderScreen();
    fireEvent.click(await screen.findByTestId('provider-booking-message-bk-1'));
    expect(await screen.findByTestId('provider-booking-message-error-bk-1')).toHaveAttribute(
      'data-error',
      'SESSION',
    );
    expect(screen.queryByTestId('thread')).toBeNull();
  });

  it('opens the paid provider’s pending offer via its request before booking', async () => {
    mock.onPost('/v1/provider/conversations/requests/req-bid-2').reply(200, {
      conversation: { id: 'conv-2', requestId: 'req-bid-2', bookingId: null },
    });
    renderScreen();
    fireEvent.click(await screen.findByTestId('provider-request-message-req-bid-2'));
    expect(await screen.findByTestId('thread')).toHaveTextContent('conv-2');
    expect(mock.history.post).toHaveLength(1);
  });

  it('explains that free providers can reply after the customer writes without blocking withdrawal', async () => {
    mock.onGet('/v1/provider/bids').reply(200, {
      items: [bid('bid-1', 'ACCEPTED'), bid('bid-2', 'PENDING')].map((item) => ({
        ...item,
        canMessage: false,
        messageUnavailableReason: 'CUSTOMER_MESSAGE_REQUIRED',
      })),
      nextCursor: null,
    });
    renderScreen();
    expect(await screen.findAllByText(/reply once the customer sends you a message/i)).toHaveLength(
      2,
    );
    expect(screen.queryByRole('button', { name: /Message customer/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Call' })).toBeNull();
    expect(screen.getByTestId('provider-bid-withdraw-bid-2')).toBeEnabled();
    expect(mock.history.post).toHaveLength(0);
  });

  it('does not infer subscription status when a quote is unavailable', async () => {
    mock.onGet('/v1/provider/bids').reply(200, {
      items: [{ ...bid('bid-2', 'PENDING'), canMessage: false }],
      nextCursor: null,
    });
    renderScreen();
    await waitFor(() => expect(screen.getByText(/can’t message this customer/i)).toBeVisible());
    expect(screen.queryByText(/free plan|paid plan/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /Message customer/ })).toBeNull();
  });

  it('uses the latest server decision when a reply is no longer permitted', async () => {
    mock.onPost('/v1/provider/conversations').reply(403, {
      error: { code: 'FORBIDDEN', details: { reason: 'CUSTOMER_MESSAGE_REQUIRED' } },
    });
    renderScreen();
    fireEvent.click(await screen.findByTestId('provider-booking-message-bk-1'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/once the customer sends/);
    expect(screen.queryByTestId('thread')).toBeNull();
  });

  it('does not open a stale conversation when membership expires', async () => {
    mock.onPost('/v1/provider/conversations').reply(403, {
      error: { code: 'FORBIDDEN', details: { reason: 'PAID_PLAN_REQUIRED' } },
    });
    renderScreen();
    fireEvent.click(await screen.findByTestId('provider-booking-message-bk-1'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/active paid plan/i);
    expect(screen.queryByTestId('thread')).toBeNull();
  });

  it('uses the booking route only for an accepted offer', async () => {
    renderScreen();
    await screen.findByTestId('provider-booking-message-bk-1');
    await waitFor(() =>
      expect(screen.queryAllByTestId(/^provider-booking-message-/)).toHaveLength(1),
    );
  });
});
