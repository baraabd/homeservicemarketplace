import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ProviderActivitySection } from '@homeservicemarketplace/contracts';
import { api } from '../../../../lib/api';
import ProviderActivity from '../components/ProviderActivity';
import { reviewFixture } from './fixtures';

const path = '/v1/admin/providers/provider-1/activity/';
const empty = { items: [], nextCursor: null };
let mock: MockAdapter;
function setup(sections: ProviderActivitySection[]) {
  const review = reviewFixture();
  review.permissions.activity = sections;
  const client = new QueryClient();
  render(
    <MemoryRouter
      initialEntries={['/admin/providers/provider-1?tab=activity&returnTo=%2Fadmin%2Freviews']}
    >
      <QueryClientProvider client={client}>
        <ProviderActivity review={review} lang="en" />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return client;
}
beforeEach(() => {
  mock = new MockAdapter(api);
  mock.onGet(path + 'bookings').reply(200, empty);
});
afterEach(() => {
  mock.restore();
});

describe('Provider activity', () => {
  it('opens decision history without querying activity if no sections were granted', async () => {
    const history = '/v1/admin/providers/provider-1/review/history';
    mock.onGet(history).reply(200, empty);
    setup([]);
    expect(screen.getByRole('button', { name: 'Decision history' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await waitFor(() => expect(mock.history.get.map((r) => r.url)).toEqual([history]));
    expect(screen.queryByRole('button', { name: 'Bookings' })).not.toBeInTheDocument();
  });

  it('only requests the selected section and routes portfolio to the original dossier', async () => {
    setup(['bookings', 'bids']);
    expect(await screen.findByText('No records in this section.')).toBeInTheDocument();
    expect(mock.history.get).toHaveLength(1);
    expect(screen.queryByText('Conversations')).not.toBeInTheDocument();
    expect(screen.queryByText('Payment intents')).not.toBeInTheDocument();
    const href = screen.getByRole('link', { name: 'Portfolio' }).getAttribute('href');
    expect(href).toContain('reviewTab=PORTFOLIO');
    expect(href).toContain('returnTo=%2Fadmin%2Freviews');
    expect(href).not.toContain('tab=activity');
  });

  it('loads one conversation on explicit selection and removes its content on denial', async () => {
    const createdAt = '2026-01-01T12:00:00Z';
    mock.onGet(path + 'conversations').reply(200, {
      ...empty,
      items: [{ id: 'room', kind: 'conversations', messageCount: 1, createdAt }],
    });
    const room = path + 'conversations/room/messages';
    mock.onGet(room).replyOnce(200, {
      ...empty,
      items: [
        {
          id: 'message',
          kind: 'messages',
          body: 'Private message',
          senderRole: 'PROVIDER',
          createdAt,
        },
      ],
    });
    mock.onGet(room).reply(403);
    const client = setup(['bookings', 'conversations']);
    fireEvent.click(screen.getByRole('button', { name: 'Conversations' }));
    const open = await screen.findByRole('button', { name: /View messages/ });
    expect(mock.history.get.some((r) => r.url === room)).toBe(false);
    fireEvent.click(open);
    expect(await screen.findByText('Private message')).toBeInTheDocument();
    await client.invalidateQueries();
    await waitFor(() => expect(screen.queryByText('Private message')).not.toBeInTheDocument());
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
