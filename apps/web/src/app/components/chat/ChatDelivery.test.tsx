import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AxiosProgressEvent } from 'axios';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { invalidateAuthRequests } from '../../../lib/auth-session-boundary';
import { startConnectivity } from '../../../runtime/connectivity';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { ProviderChatThread } from '../provider/screens/ProviderChatThread';
import { ChatScreen } from './ChatScreen';

let client: QueryClient;
let mock: MockAdapter;
let stop: () => void;

function connect(online: boolean) {
  act(() => {
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
  });
}

beforeEach(() => {
  stop = startConnectivity();
  mock = new MockAdapter(api);
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false, networkMode: 'always' },
    },
  });
});

afterEach(() => {
  cleanup();
  client.clear();
  connect(true);
  stop();
  mock.restore();
  window.localStorage.removeItem('hsm.lang');
});

for (const role of ['me', 'provider'] as const) {
  describe(role + ' chat delivery', () => {
    const route = '/v1/' + role + '/conversations/c/messages';
    const sent = () => mock.history.post.filter((req) => req.url === route);
    const draft = 'Leaking pipe';
    const message = {
      id: 'm',
      body: draft,
      sentByMe: true,
      senderRole: role === 'me' ? 'SEEKER' : 'PROVIDER',
      createdAt: '2026-11-01T10:00:00Z',
    };

    async function openThread() {
      mock.onGet(route).reply(200, {
        items: [],
        nextCursor: null,
        inquiry: { serviceName: 'Plumbing', serviceNameAr: 'السباكة', canReply: true },
      });
      mock.onPost(/\/conversations\/c\/read$/).reply(200, { lastReadAt: message.createdAt });
      const { container } = render(
        <QueryClientProvider client={client}>
          <LanguageProvider>
            {role === 'me' ? (
              <ChatScreen conversationId="c" isVisible onBack={() => {}} />
            ) : (
              <ProviderChatThread conversationId="c" />
            )}
          </LanguageProvider>
        </QueryClientProvider>,
      );
      const field = await screen.findByRole('textbox');
      fireEvent.change(field, { target: { value: draft } });
      const send = screen.getByRole('button', { name: /^(Send|إرسال)$/ });
      const attach = () => {
        const input = container.querySelector<HTMLInputElement>('input[type=file]:not([capture])')!;
        fireEvent.change(input, {
          target: { files: [new File(['test'], 'private.png', { type: 'image/png' })] },
        });
      };
      return { field, send, attach };
    }

    it('holds a message until reconnect, then sends it exactly once to the original thread', async () => {
      mock.onPost(route).reply(201, { message });
      const { send } = await openThread();
      connect(false);
      fireEvent.click(send);
      expect(await screen.findByText('Waiting for connection…')).toHaveAttribute('role', 'status');
      expect(send).toBeDisabled();
      expect(sent()).toHaveLength(0);
      connect(true);
      await waitFor(() => expect(client.isMutating()).toBe(0));
      expect(sent()).toHaveLength(1);
      expect(JSON.parse(sent()[0].data)).toEqual({
        body: draft,
        idempotencyKey: expect.any(String),
      });
      expect(screen.queryByText('Waiting for connection…')).toBeNull();
    });

    it('does not send a queued photo or restore its caption into a different session', async () => {
      window.localStorage.setItem('hsm.lang', 'ar');
      const { field, send, attach } = await openThread();
      attach();
      connect(false);
      fireEvent.click(send);
      expect(await screen.findByText('بانتظار عودة الاتصال…')).toHaveAttribute('role', 'status');
      invalidateAuthRequests();
      connect(true);
      await waitFor(() => expect(client.isMutating()).toBe(0));
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'إزالة الصورة' })).toBeNull(),
      );
      expect(onlineManager.isOnline()).toBe(true);
      expect(sent()).toHaveLength(0);
      expect(field).toHaveValue('');
    });

    it('announces upload progress, preserves a rejected photo and caption and reuses the retry key', async () => {
      let rejectPhoto!: () => void;
      mock.onPost(route).replyOnce((config) => {
        config.onUploadProgress?.({ progress: 0.42 } as AxiosProgressEvent);
        return new Promise((resolve) => {
          rejectPhoto = () => resolve([400, { error: { code: 'VALIDATION_ERROR' } }]);
        });
      });
      mock.onPost(route).reply(201, { message: { ...message, hasPhoto: true } });
      const { field, send, attach } = await openThread();
      attach();
      fireEvent.click(send);
      expect(await screen.findByText('Uploading photo 42%')).toHaveAttribute('role', 'status');
      expect(sent()[0].timeout).toBe(60_000);
      expect(screen.getByRole('button', { name: 'Remove photo' })).toBeDisabled();
      await act(async () => rejectPhoto());
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not read this photo');
      expect(field).toHaveValue(draft);
      expect(screen.getByRole('button', { name: 'Remove photo' })).toBeEnabled();
      fireEvent.click(send);
      await waitFor(() => expect(sent()).toHaveLength(2));
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Remove photo' })).toBeNull(),
      );
      const [first, retry] = sent().map((req) => req.data as FormData);
      expect(first.get('photo')).toBeInstanceOf(File);
      expect(first.get('body')).toBe(draft);
      expect(first.get('idempotencyKey')).toEqual(expect.any(String));
      expect(retry.get('idempotencyKey')).toBe(first.get('idempotencyKey'));
    });
  });
}
